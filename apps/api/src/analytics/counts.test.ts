import { env } from "cloudflare:workers";
import { RETENTION } from "@kokohima/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { completeCodeFrom, createHarness } from "../../test/identity-harness";
import { cleanupExpired } from "../jobs/dispatch";
import { db as identityDb, findOrCreateUser } from "../identity/infra/repository";
import { LOG_EVENTS } from "../shared/log/events";
import { countPageView, countSignup } from "./application/counts";

// 開いた数・登録した数・掃除（docs/specs/T-83-landing-source-count.md「テスト計画」）

const SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
/** 2026-12-01 09:00（日本時間） */
const NOW = Date.parse("2026-12-01T00:00:00Z");
/** 回数の上限の中（既定） */
const allow = async () => true;

let logs: string[];

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM landing_daily_counts"),
    env.DB.prepare("DELETE FROM signup_daily_counts"),
    env.DB.prepare("DELETE FROM login_funnel_daily_counts"),
  ]);
  logs = [];
  for (const level of ["log", "warn"] as const) {
    vi.spyOn(console, level).mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
  }
});

afterEach(() => {
  vi.restoreAllMocks();
});

const events = (name: string) =>
  logs.flatMap((l) => {
    try {
      const o = JSON.parse(l) as { event?: string };
      return o.event === name ? [o as Record<string, unknown>] : [];
    } catch {
      return [];
    }
  });

/** waitUntil に渡った処理を集め、あとで待つ */
function waitCtx() {
  const pending: Promise<unknown>[] = [];
  return { waitUntil: (p: Promise<unknown>) => void pending.push(p), pending, settle: () => Promise.all(pending) };
}

const landingRows = async () =>
  (
    await env.DB.prepare("SELECT day, page, source, host, views FROM landing_daily_counts ORDER BY day, page, source, host").all<{
      day: string;
      page: string;
      source: string;
      host: string;
      views: number;
    }>()
  ).results;

const signupRows = async () =>
  (await env.DB.prepare("SELECT day, route, signups FROM signup_daily_counts ORDER BY day, route").all<{ day: string; route: string; signups: number }>())
    .results;

const req = (path: string, headers: Record<string, string> = {}, method = "GET") =>
  new Request(`https://kokohima.app${path}`, { method, headers: { "User-Agent": SAFARI, ...headers } });

/** prepare の SQL が needle を含むときだけ失敗する D1（ほかはそのまま本物に渡す） */
function failingDb(needle: string): D1Database {
  const real = env.DB;
  return new Proxy(real, {
    get(target, prop) {
      if (prop === "prepare") {
        return (sql: string) => {
          if (!sql.includes(needle)) return target.prepare(sql);
          const fail = async () => {
            throw new TypeError("D1 down: 203.0.113.7 secret-token");
          };
          const stmt = { bind: () => stmt, run: fail, first: fail, all: fail };
          return stmt;
        };
      }
      const v = Reflect.get(target, prop) as unknown;
      return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  });
}

describe("countPageView", () => {
  it("page='gacha' でも数え、ログインの Cookie があっても数える", async () => {
    const ctx = waitCtx();
    countPageView("gacha", req("/gacha", { Cookie: "__Host-kh_rt=x", Referer: "https://vm.tiktok.com/a" }), { db: env.DB, now: () => NOW, rateLimit: allow }, ctx);
    countPageView("gacha", req("/gacha/r/3?src=friend"), { db: env.DB, now: () => NOW, rateLimit: allow }, ctx);
    countPageView("landing", req("/", { Referer: "https://vm.tiktok.com/a" }), { db: env.DB, now: () => NOW, rateLimit: allow }, ctx);
    await ctx.settle();
    expect(await landingRows()).toEqual([
      { day: "2026-12-01", page: "gacha", source: "friend", host: "", views: 1 },
      { day: "2026-12-01", page: "gacha", source: "tiktok", host: "", views: 1 },
      { day: "2026-12-01", page: "landing", source: "tiktok", host: "", views: 1 },
    ]);
  });

  it("同じ日・同じページ・同じ来た元は1行で数が増える。other はドメインごとに分かれる", async () => {
    const ctx = waitCtx();
    const deps = { db: env.DB, now: () => NOW, rateLimit: allow };
    for (let i = 0; i < 3; i++) countPageView("landing", req("/?src=producthunt"), deps, ctx);
    countPageView("landing", req("/", { Referer: "https://www.example.com/a?b=c" }), deps, ctx);
    countPageView("landing", req("/", { Referer: "https://example.com/other" }), deps, ctx);
    countPageView("landing", req("/", { Referer: "https://another.jp/" }), deps, ctx);
    countPageView("landing", req("/"), deps, ctx);
    await ctx.settle();
    expect(await landingRows()).toEqual([
      { day: "2026-12-01", page: "landing", source: "none", host: "", views: 1 },
      { day: "2026-12-01", page: "landing", source: "other", host: "another.jp", views: 1 },
      { day: "2026-12-01", page: "landing", source: "other", host: "example.com", views: 2 },
      { day: "2026-12-01", page: "landing", source: "producthunt", host: "", views: 3 },
    ]);
  });

  it("other のドメインの行は日・ページごとに100まで。101個めの新しいドメインは host='' に寄せ、ある行はそのまま増える", async () => {
    const ctx = waitCtx();
    const deps = { db: env.DB, now: () => NOW, rateLimit: allow };
    for (let i = 0; i < 100; i++) countPageView("landing", req("/", { Referer: `https://site${i}.jp/` }), deps, ctx);
    await ctx.settle();
    countPageView("landing", req("/", { Referer: "https://site100.jp/" }), deps, ctx);
    countPageView("landing", req("/", { Referer: "https://site101.jp/" }), deps, ctx);
    countPageView("landing", req("/", { Referer: "https://site5.jp/" }), deps, ctx);
    // 別のページ・別の日は別に数える
    countPageView("gacha", req("/gacha", { Referer: "https://site100.jp/" }), deps, ctx);
    countPageView("landing", req("/", { Referer: "https://site100.jp/" }), { ...deps, now: () => NOW + 24 * 60 * 60 * 1000 }, ctx);
    await ctx.settle();
    const rows = await landingRows();
    const today = rows.filter((r) => r.day === "2026-12-01" && r.page === "landing");
    expect(today.filter((r) => r.host !== "")).toHaveLength(100);
    expect(today.find((r) => r.host === "")).toEqual({ day: "2026-12-01", page: "landing", source: "other", host: "", views: 2 });
    expect(today.find((r) => r.host === "site5.jp")?.views).toBe(2);
    expect(today.some((r) => r.host === "site100.jp" || r.host === "site101.jp")).toBe(false);
    expect(rows.filter((r) => r.host === "site100.jp").map((r) => [r.day, r.page])).toEqual([
      ["2026-12-01", "gacha"],
      ["2026-12-02", "landing"],
    ]);
  });

  it("足す前に、同じ IP の数え過ぎを page_views:<IP> の上限で抑える。超えたら足さず、返事もログも変えない。IP は残さない", async () => {
    const keys: string[] = [];
    let remaining = 2;
    const limited = async (key: string) => {
      keys.push(key);
      return remaining-- > 0;
    };
    const ctx = waitCtx();
    const deps = { db: env.DB, now: () => NOW, rateLimit: limited };
    for (let i = 0; i < 4; i++) countPageView("landing", req("/?src=x", { "CF-Connecting-IP": "203.0.113.9" }), deps, ctx);
    countPageView("landing", req("/?src=x", { "CF-Connecting-IP": "2001:db8:1:2:3:4:5:6" }), deps, ctx);
    // IP が読めないときは上限をかけない（http/rateLimit.ts と同じ）
    countPageView("landing", req("/?src=x"), deps, ctx);
    countPageView("landing", req("/?src=x", { "CF-Connecting-IP": "not-an-ip" }), deps, ctx);
    await ctx.settle();
    expect(keys).toEqual([...Array<string>(4).fill("page_views:ip4:203.0.113.9"), "page_views:ip6:2001:db8:1:2"]);
    expect(await landingRows()).toEqual([{ day: "2026-12-01", page: "landing", source: "x", host: "", views: 4 }]);
    expect(logs).toEqual([]);
    const dump = JSON.stringify((await env.DB.prepare("SELECT * FROM landing_daily_counts").all()).results);
    expect(dump).not.toContain("203.0.113");
  });

  it("上限の判定が失敗したら、足さずに landing_count_failed", async () => {
    const ctx = waitCtx();
    const broken = async () => {
      throw new TypeError("limiter down");
    };
    countPageView("landing", req("/", { "CF-Connecting-IP": "203.0.113.9" }), { db: env.DB, now: () => NOW, rateLimit: broken }, ctx);
    await ctx.settle();
    expect(events("landing_count_failed")).toEqual([{ event: "landing_count_failed", name: "TypeError" }]);
    expect(await landingRows()).toEqual([]);
  });

  it("日本時間の0時の前後で、別の日の行になる", async () => {
    const ctx = waitCtx();
    countPageView("landing", req("/"), { db: env.DB, now: () => Date.parse("2026-11-30T14:59:59Z"), rateLimit: allow }, ctx);
    countPageView("landing", req("/"), { db: env.DB, now: () => Date.parse("2026-11-30T15:00:00Z"), rateLimit: allow }, ctx);
    await ctx.settle();
    expect((await landingRows()).map((r) => [r.day, r.views])).toEqual([
      ["2026-11-30", 1],
      ["2026-12-01", 1],
    ]);
  });

  it("HEAD・ボット・User-Agent のない要求は数えず、waitUntil も呼ばない", async () => {
    const ctx = waitCtx();
    const deps = { db: env.DB, now: () => NOW, rateLimit: allow };
    countPageView("landing", req("/", {}, "HEAD"), deps, ctx);
    countPageView("landing", req("/", { "User-Agent": "Twitterbot/1.0" }), deps, ctx);
    countPageView("landing", req("/", { "User-Agent": "facebookexternalhit/1.1" }), deps, ctx);
    countPageView("landing", new Request("https://kokohima.app/"), deps, ctx);
    expect(ctx.pending).toHaveLength(0);
    expect(await landingRows()).toEqual([]);
  });

  it("D1 が失敗しても投げず、landing_count_failed（name だけ）を出す", async () => {
    const ctx = waitCtx();
    expect(() => countPageView("landing", req("/"), { db: failingDb("landing_daily_counts"), now: () => NOW, rateLimit: allow }, ctx)).not.toThrow();
    await ctx.settle();
    expect(events("landing_count_failed")).toEqual([{ event: "landing_count_failed", name: "TypeError" }]);
    expect(logs.join("\n")).not.toContain("203.0.113.7");
    expect(logs.join("\n")).not.toContain("secret-token");
  });
});

describe("登録した数", () => {
  type H = Awaited<ReturnType<typeof createHarness>>;

  /** Google のログインのコールバックまでを、Cookie を足して通す。成功したか */
  async function signIn(h: H, sub: string, extraCookie = "") {
    const s = await h.start("google");
    h.respondWithIdToken((p) => h.signIdToken(p, { sub, nonce: s.nonce }));
    const params = new URLSearchParams({ code: "auth-code", state: s.state });
    const res = await h.request(`/api/v1/auth/google/callback?${params}`, {
      headers: { Cookie: `__Host-kh_oauth=${s.binding}${extraCookie}` },
    });
    return completeCodeFrom(res) !== null;
  }

  it("新しい利用者を作ると、招待・輪・誘いのリンクの Cookie があれば handoff、なければ other が1つ増える（日本時間の日付）", async () => {
    const h = await createHarness();
    h.clock.now = NOW;
    expect(await signIn(h, `sub-${crypto.randomUUID()}`)).toBe(true);
    expect(await signIn(h, `sub-${crypto.randomUUID()}`, "; __Host-kh_invite=invite-token")).toBe(true);
    expect(await signIn(h, `sub-${crypto.randomUUID()}`, "; __Host-kh_ring=ring-token")).toBe(true);
    // 誘いのリンク（T-37）も友達からの手渡し
    expect(await signIn(h, `sub-${crypto.randomUUID()}`, "; __Host-kh_link_invite=link-token")).toBe(true);
    // 値が空の Cookie・接頭辞のない Cookie は、ないのと同じ
    expect(await signIn(h, `sub-${crypto.randomUUID()}`, "; __Host-kh_invite=")).toBe(true);
    expect(await signIn(h, `sub-${crypto.randomUUID()}`, "; kh_ring=x")).toBe(true);
    expect(await signIn(h, `sub-${crypto.randomUUID()}`, "; __Host-kh_link_invite=; kh_link_invite=x")).toBe(true);
    expect(await signupRows()).toEqual([
      { day: "2026-12-01", route: "handoff", signups: 3 },
      { day: "2026-12-01", route: "other", signups: 4 },
    ]);
    // Cookie の値は残さない
    const dump = JSON.stringify(await env.DB.prepare("SELECT * FROM signup_daily_counts").all());
    expect(dump).not.toContain("invite-token");
    expect(dump).not.toContain("ring-token");
    expect(dump).not.toContain("link-token");
  });

  it("既存の利用者のログインでは増えない", async () => {
    const h = await createHarness();
    h.clock.now = NOW;
    const sub = `sub-${crypto.randomUUID()}`;
    expect(await signIn(h, sub)).toBe(true);
    expect(await signIn(h, sub, "; __Host-kh_invite=x")).toBe(true);
    expect(await signIn(h, sub)).toBe(true);
    expect(await signupRows()).toEqual([{ day: "2026-12-01", route: "other", signups: 1 }]);
  });

  it("D1 が失敗してもログインは通り、signup_count_failed（name だけ）を出す", async () => {
    const h = await createHarness();
    h.clock.now = NOW;
    const real = h.bindings.DB;
    h.bindings.DB = failingDb("signup_daily_counts");
    try {
      const sub = `sub-${crypto.randomUUID()}`;
      expect(await signIn(h, sub, "; __Host-kh_invite=x")).toBe(true);
      expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM user_identities WHERE subject = ?").bind(sub).first("n")).toBe(1);
    } finally {
      h.bindings.DB = real;
    }
    expect(events("signup_count_failed")).toEqual([{ event: "signup_count_failed", name: "TypeError" }]);
    expect(logs.join("\n")).not.toContain("secret-token");
    expect(await signupRows()).toEqual([]);
  });

  it("findOrCreateUser：同じ (provider, sub) で2回呼んでも1つだけ数える", async () => {
    const sub = `sub-${crypto.randomUUID()}`;
    const a = await findOrCreateUser(identityDb(env.DB), "e2e", sub, null, NOW, "handoff");
    const b = await findOrCreateUser(identityDb(env.DB), "e2e", sub, null, NOW, "handoff");
    expect(a.userId).toBe(b.userId);
    // 作ったかどうか（T-85 の callback_ok の new／existing）
    expect([a.created, b.created]).toEqual([true, false]);
    expect(await signupRows()).toEqual([{ day: "2026-12-01", route: "handoff", signups: 1 }]);
  });

  it("countSignup：投げずに数え、失敗はログだけ", async () => {
    await countSignup(env.DB, "other", NOW);
    await countSignup(env.DB, "other", NOW);
    await expect(countSignup(failingDb("signup_daily_counts"), "other", NOW)).resolves.toBeUndefined();
    expect(await signupRows()).toEqual([{ day: "2026-12-01", route: "other", signups: 2 }]);
    expect(events("signup_count_failed")).toHaveLength(1);
  });
});

describe("掃除", () => {
  it("3つの表（T-85 の login_funnel_daily_counts を含む）の、日本時間で400日より前の日の行だけを消す", async () => {
    const h = await createHarness();
    h.clock.now = NOW;
    // NOW の400日前の日付は 2025-10-27（日本時間）
    expect(RETENTION.landingCountsDays).toBe(400);
    const days = ["2025-10-25", "2025-10-26", "2025-10-27", "2025-10-28", "2026-12-01"];
    await env.DB.batch(
      days.flatMap((day) => [
        env.DB.prepare("INSERT INTO landing_daily_counts (day, page, source, host, views) VALUES (?1, 'landing', 'none', '', 5)").bind(day),
        env.DB.prepare("INSERT INTO signup_daily_counts (day, route, signups) VALUES (?1, 'other', 2)").bind(day),
        env.DB.prepare(
          "INSERT INTO login_funnel_daily_counts (day, step, provider, detail, browser, count) VALUES (?1, 'login_view', '', 'lp_hero', 'normal', 3)",
        ).bind(day),
      ]),
    );
    await cleanupExpired(h.ctx);
    expect((await landingRows()).map((r) => r.day)).toEqual(["2025-10-27", "2025-10-28", "2026-12-01"]);
    expect((await signupRows()).map((r) => r.day)).toEqual(["2025-10-27", "2025-10-28", "2026-12-01"]);
    const funnelDays = (await env.DB.prepare("SELECT day FROM login_funnel_daily_counts ORDER BY day").all<{ day: string }>()).results;
    expect(funnelDays.map((r) => r.day)).toEqual(["2025-10-27", "2025-10-28", "2026-12-01"]);
    expect(events("cron_step_failed")).toEqual([]);
  });

  it("消すのに失敗したら cron_step_failed（step は cleanup_landing_counts）", async () => {
    const h = await createHarness();
    h.clock.now = NOW;
    const real = h.bindings.DB;
    h.bindings.DB = failingDb("landing_daily_counts");
    try {
      await cleanupExpired(h.ctx);
    } finally {
      h.bindings.DB = real;
    }
    expect(events("cron_step_failed").filter((e) => e.step === "cleanup_landing_counts")).toHaveLength(1);
  });
});

describe("ログ", () => {
  it("landing_count_failed・signup_count_failed は許可リストにあり、項目は name（errorName）だけ", () => {
    expect(LOG_EVENTS.landing_count_failed).toEqual({ level: "log", fields: { name: { type: "errorName" } } });
    expect(LOG_EVENTS.signup_count_failed).toEqual({ level: "log", fields: { name: { type: "errorName" } } });
  });
});
