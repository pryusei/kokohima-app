import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { completeCodeFrom, createHarness } from "../../test/identity-harness";
import { LOG_EVENTS } from "../shared/log/events";

// ログインの開始と戻りの結果を数える（docs/specs/T-85-signup-funnel.md「振る舞い 2.」「3.」「テスト計画」）

const SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const INSTAGRAM_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 309.0.0.0 (iPhone14,5; iOS 17_0; ja_JP)";
const LINE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/13.16.0";
/** 2026-12-01 09:00（日本時間） */
const NOW = Date.parse("2026-12-01T00:00:00Z");

type H = Awaited<ReturnType<typeof createHarness>>;
type Provider = "google" | "apple" | "line";
let h: H;
let logs: string[];

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM login_funnel_daily_counts").run();
  h = await createHarness();
  h.clock.now = NOW;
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

const rows = async () =>
  (
    await env.DB.prepare(
      "SELECT day, step, provider, detail, browser, count FROM login_funnel_daily_counts ORDER BY step, provider, detail, browser",
    ).all<{ day: string; step: string; provider: string; detail: string; browser: string; count: number }>()
  ).results;

const row = (step: string, provider: string, detail: string, count = 1, browser = "normal") => ({
  day: "2026-12-01",
  step,
  provider,
  detail,
  browser,
  count,
});

/** /start を User-Agent つきで呼ぶ */
async function start(provider: Provider, headers: Record<string, string> = {}) {
  const res = await h.request(`/api/v1/auth/${provider}/start`, { headers: { "User-Agent": SAFARI, ...headers } });
  const location = new URL(res.headers.get("Location") ?? "", "https://kokohima.app");
  const binding = res.headers.getSetCookie().find((c) => /^__Host-kh_oauth_[^=;]+=[^;]/.test(c))?.split(";")[0] ?? "";
  return { res, state: location.searchParams.get("state") ?? "", nonce: location.searchParams.get("nonce") ?? "", binding };
}

/** callback を User-Agent つきで呼ぶ（Google・LINE は GET、Apple は POST の form） */
async function callback(provider: Provider, params: Record<string, string>, binding: string | null, ua = SAFARI) {
  const headers: Record<string, string> = { "User-Agent": ua, ...(binding ? { Cookie: binding.includes("=") ? binding : `__Host-kh_oauth=${binding}` } : {}) };
  if (provider !== "apple") return h.request(`/api/v1/auth/${provider}/callback?${new URLSearchParams(params)}`, { headers });
  return h.request("/api/v1/auth/apple/callback", {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  });
}

/** start から callback までを通す */
async function signIn(provider: Provider, sub: string, ua = SAFARI) {
  const s = await start(provider, { "User-Agent": ua });
  h.respondWithIdToken((p) => h.signIdToken(p, { sub, nonce: s.nonce }));
  return callback(provider, { code: "auth-code", state: s.state }, s.binding, ua);
}

describe("ログインの開始（auth_start）", () => {
  it("回数の上限を通ったら provider ごと・アプリ内ブラウザの種類ごとに1つ増える。返事は今までどおり認可画面へ", async () => {
    for (const provider of ["google", "apple", "line", "google"] as const) {
      const s = await start(provider);
      expect(s.res.status, provider).toBe(302);
    }
    expect((await start("google", { "User-Agent": INSTAGRAM_UA })).res.status).toBe(302);
    await h.settle();
    expect(await rows()).toEqual([
      row("auth_start", "apple", ""),
      row("auth_start", "google", "", 1, "instagram"),
      row("auth_start", "google", "", 2),
      row("auth_start", "line", ""),
    ]);
  });

  it("止めたログインの方法（Apple・LINE）では増えない。返事は今までどおり login_failed", async () => {
    h.bindings.APPLE_LOGIN_ENABLED = "0";
    h.bindings.LINE_CHANNEL_SECRET = undefined;
    for (const provider of ["apple", "line"] as const) {
      const { res } = await start(provider);
      expect(res.status).toBe(303);
      expect(res.headers.get("Location")).toBe(
        provider === "line" ? "/login?error=login_failed&provider=line&retry=1" : "/login?error=login_failed&provider=apple",
      );
    }
    await h.settle();
    expect(await rows()).toEqual([]);
  });

  it("回数の上限（auth_start）を超えたら増えない", async () => {
    h.limiter.allow = (_name, key) => !key.startsWith("auth_start:");
    const { res } = await start("google", { "CF-Connecting-IP": "203.0.113.5" });
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/login?error=login_failed&provider=google");
    await h.settle();
    expect(await rows()).toEqual([]);
  });

  it("page_views:<IP> の上限を超えていても認証開始は数える（T-127 決めたこと4）", async () => {
    h.limiter.allow = (_name, key) => !key.startsWith("page_views:");
    const { res } = await start("google", { "CF-Connecting-IP": "203.0.113.5" });
    expect(res.status).toBe(302);
    await h.settle();
    expect(h.limiter.calls).toEqual([{ limiter: "RL_PUBLIC", key: "auth_start:ip4:203.0.113.5" }]);
    expect(await rows()).toEqual([row("auth_start", "google", "")]);
  });

  it("page_views の上限を判定できない（unavailable）ときは、ほかの経路と同じく数える（T-18）", async () => {
    h.limiter.allow = (_name, key) => (key.startsWith("page_views:") ? "unavailable" : true);
    const { res } = await start("google", { "CF-Connecting-IP": "203.0.113.6" });
    expect(res.status).toBe(302);
    await h.settle();
    expect((await rows()).length).toBe(1);
  });

  it("ボット・User-Agent のない要求は数えない", async () => {
    await start("google", { "User-Agent": "Googlebot/2.1" });
    await h.request("/api/v1/auth/google/start");
    await h.settle();
    expect(await rows()).toEqual([]);
  });
});

describe("戻ってきた結果（callback_ok・callback_fail）", () => {
  it("成功：利用者を新しく作ったら new、既存なら existing（provider・アプリ内ブラウザの種類ごと）", async () => {
    const sub = `sub-${crypto.randomUUID()}`;
    expect(completeCodeFrom(await signIn("google", sub))).not.toBeNull();
    expect(completeCodeFrom(await signIn("google", sub))).not.toBeNull();
    expect(completeCodeFrom(await signIn("google", sub, LINE_UA))).not.toBeNull();
    expect(completeCodeFrom(await signIn("apple", `apple-${crypto.randomUUID()}`))).not.toBeNull();
    await h.settle();
    const callbacks = (await rows()).filter((r) => r.step.startsWith("callback"));
    expect(callbacks).toEqual([
      row("callback_ok", "apple", "new"),
      row("callback_ok", "google", "existing", 1, "line"),
      row("callback_ok", "google", "existing"),
      row("callback_ok", "google", "new"),
    ]);
  });

  it("失敗：login_failed と同じ理由で callback_fail が増える。返事は今までどおり login_failed への303", async () => {
    const s = await start("google");
    const failures = [
      await callback("google", { error: "access_denied" }, s.binding),
      await callback("google", { state: s.state }, s.binding),
      await callback("google", { code: "c", state: "unknown-state" }, s.binding),
      await callback("google", { code: "c", state: s.state }, "other-binding"),
    ];
    for (const res of failures) {
      expect(res.status).toBe(303);
      expect(res.headers.get("Location")).toBe("/login?error=login_failed&provider=google");
    }
    await h.settle();
    const fails = (await rows()).filter((r) => r.step === "callback_fail");
    expect(fails).toEqual([
      row("callback_fail", "google", "binding_mismatch"),
      row("callback_fail", "google", "missing_params"),
      row("callback_fail", "google", "provider_error"),
      row("callback_fail", "google", "state_invalid"),
    ]);
    // 数えた理由とログの理由が同じ
    expect(events("login_failed").map((e) => e.reason).sort()).toEqual(fails.map((r) => r.detail));
  });

  it("止めたログインの方法の callback は数えない（login_failed のログも出ない）", async () => {
    h.bindings.LINE_CHANNEL_SECRET = undefined;
    const res = await callback("line", { code: "c", state: "s" }, "b");
    expect(res.headers.get("Location")).toBe("/login?error=login_failed&provider=line&retry=1");
    await h.settle();
    expect(await rows()).toEqual([]);
    expect(events("login_failed")).toEqual([]);
  });

  it("D1 に数えるのが失敗しても、ログインの流れ（完了コードへの303・Cookie）は同じで、funnel_count_failed（name だけ）が出る", async () => {
    const real = h.bindings.DB;
    h.bindings.DB = failingDb("login_funnel_daily_counts");
    let res: Response;
    try {
      res = await signIn("google", `sub-${crypto.randomUUID()}`);
      await h.settle();
    } finally {
      h.bindings.DB = real;
    }
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toMatch(/^\/auth\/complete#code=/);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const code = completeCodeFrom(res);
    expect(code).not.toBeNull();
    // start と callback の2回とも失敗をログに出す（理由や値は出さない）
    expect(events("funnel_count_failed")).toEqual([
      { event: "funnel_count_failed", name: "TypeError" },
      { event: "funnel_count_failed", name: "TypeError" },
    ]);
    expect(logs.join("\n")).not.toContain("secret-token");
    expect(await rows()).toEqual([]);
  });

  it("表に利用者・Cookie・User-Agent・IP に結び付く値を残さない", async () => {
    const sub = `sub-${crypto.randomUUID()}`;
    await signIn("google", sub, LINE_UA);
    await h.settle();
    const dump = JSON.stringify(await rows());
    const userId = await env.DB.prepare("SELECT user_id FROM user_identities WHERE subject = ?").bind(sub).first<string>("user_id");
    for (const s of [sub, String(userId), "Line/13", "Mozilla", "kh_oauth"]) expect(dump).not.toContain(s);
  });
});

describe("ログ", () => {
  it("funnel_count_failed は許可リストにあり、項目は name（errorName）だけ", () => {
    expect(LOG_EVENTS.funnel_count_failed).toEqual({ level: "log", fields: { name: { type: "errorName" } } });
  });
});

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
