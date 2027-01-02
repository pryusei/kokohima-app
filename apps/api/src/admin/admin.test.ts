import { env } from "cloudflare:workers";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app";
import type { Bindings } from "../env";
import { routeRequest } from "../worker";
import { loadDashboard } from "./application/dashboard";

// 管理画面（docs/specs/T-118-admin-dashboard.md「テスト計画」）。
// Access の JWT（手元で作った鍵で署名）と、見てよいメールアドレスが通ったときだけ見え、ほかは「ないページ」と同じ 404 になる

const TEAM = "kokohima.cloudflareaccess.com";
const ISSUER = `https://${TEAM}`;
const AUD = "0123456789abcdef".repeat(4);
const OWNER = "owner@example.com";
const NOW = Date.parse("2026-12-10T15:15:00Z"); // 日本時間 2026-12-11 00:15
const H = 60 * 60 * 1000;
const D = 24 * H;

const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;

let keys: { privateKey: CryptoKey; jwk: JWK };
let otherKey: CryptoKey;
beforeAll(async () => {
  const pair = await generateKeyPair("RS256", { extractable: true });
  keys = { privateKey: pair.privateKey, jwk: { ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "RS256" } };
  otherKey = (await generateKeyPair("RS256")).privateKey;
});

async function token(claims: { email?: string; aud?: string; iss?: string; exp?: number } = {}, key = keys.privateKey) {
  return new SignJWT(claims.email === undefined ? {} : { email: claims.email })
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setIssuer(claims.iss ?? ISSUER)
    .setAudience(claims.aud ?? AUD)
    .setIssuedAt(Math.floor(NOW / 1000) - 60)
    .setExpirationTime(claims.exp ?? Math.floor(NOW / 1000) + 3600)
    .sign(key);
}

/** 404 のページを返す静的アセットの偽物（本番の not_found_handling: none と同じ） */
const assets = {
  fetch: async (input: RequestInfo) => {
    const path = new URL(new Request(input).url).pathname;
    if (path === "/notfound") return new Response("<!doctype html><h1>ページが見つかりません</h1>", { headers: { "Content-Type": "text/html; charset=utf-8" } });
    return new Response(null, { status: 404 });
  },
} as unknown as Fetcher;

const configured = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, ADMIN_EMAILS: `${OWNER},second@example.com` };

function call(path: string, opts: { jwt?: string; method?: string; bindings?: Partial<Bindings>; withAssets?: boolean } = {}) {
  const headers: Record<string, string> = { "User-Agent": "Mozilla/5.0 Safari" };
  if (opts.jwt) headers["Cf-Access-Jwt-Assertion"] = opts.jwt;
  const bindings = { ...env, ...configured, ...(opts.withAssets === false ? {} : { ASSETS: assets }), ...opts.bindings } as Bindings;
  return routeRequest(createApp(), new Request(`https://kokohima.app${path}`, { method: opts.method ?? "GET", headers }), bindings, ctx, {
    now: () => NOW,
    rateLimit: async () => "allowed",
    accessJwks: () => createLocalJWKSet({ keys: [keys.jwk] }),
  });
}

async function seed() {
  const stmts: D1PreparedStatement[] = [];
  const user = (id: string, createdAt: number, o: { name?: string | null; src?: string | null; withdrawn?: boolean; firstFriendAt?: number | null } = {}) =>
    stmts.push(
      env.DB.prepare(
        "INSERT INTO users (id, display_name, created_at, updated_at, signup_src, first_friend_at, withdrawn_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).bind(id, o.name === undefined ? id : o.name, createdAt, createdAt, o.src ?? null, o.firstFriendAt ?? null, o.withdrawn ? createdAt + H : null),
    );
  // 6人：直近24時間に1人、7日以内に2人（うち1人退会）、30日以内に1人、もっと前に2人
  user("u-recent", NOW - 2 * H, { name: "<script>alert(1)</script>", src: "x" });
  user("u-week", NOW - 3 * D, { firstFriendAt: NOW - 2 * D });
  user("u-gone", NOW - 4 * D, { withdrawn: true, name: null });
  user("u-month", NOW - 20 * D, { src: "youtube", firstFriendAt: NOW - 19 * D });
  user("u-old1", NOW - 60 * D, { firstFriendAt: NOW - 50 * D });
  user("u-old2", NOW - 61 * D);
  const friend = (a: string, b: string) => {
    stmts.push(env.DB.prepare("INSERT INTO friendships (user_id, friend_id, created_at) VALUES (?, ?, ?)").bind(a, b, NOW - D));
    stmts.push(env.DB.prepare("INSERT INTO friendships (user_id, friend_id, created_at) VALUES (?, ?, ?)").bind(b, a, NOW - D));
  };
  friend("u-week", "u-month");
  // 退会した人との友達は数えない
  friend("u-old1", "u-gone");
  const landing = (day: string, page: string, source: string, host: string, views: number) =>
    stmts.push(env.DB.prepare("INSERT INTO landing_daily_counts (day, page, source, host, views) VALUES (?, ?, ?, ?, ?)").bind(day, page, source, host, views));
  landing("2026-12-11", "landing", "none", "", 200);
  landing("2026-12-10", "landing", "youtube", "", 30);
  landing("2026-12-10", "landing", "other", "blog.example.jp", 7);
  landing("2026-12-10", "gacha", "none", "", 9);
  landing("2026-12-04", "landing", "none", "", 500); // 7日の期間の外（12/05〜12/11）
  const funnel = (day: string, step: string, provider: string, detail: string, browser: string, count: number) =>
    stmts.push(
      env.DB.prepare("INSERT INTO login_funnel_daily_counts (day, step, provider, detail, browser, count) VALUES (?, ?, ?, ?, ?, ?)").bind(
        day,
        step,
        provider,
        detail,
        browser,
        count,
      ),
    );
  funnel("2026-12-10", "login_view", "", "lp_hero", "normal", 12);
  funnel("2026-12-10", "auth_start", "line", "", "line", 6);
  funnel("2026-12-10", "auth_start", "google", "", "normal", 3);
  funnel("2026-12-10", "callback_ok", "line", "new", "line", 3);
  funnel("2026-12-11", "callback_ok", "google", "existing", "normal", 1);
  funnel("2026-12-10", "callback_fail", "line", "binding_mismatch", "line", 2);
  funnel("2026-12-11", "callback_fail", "google", "state_mismatch", "normal", 1);
  // 招待の段（T-128）は管理画面では読まない（ログインの方法の表・日ごとの数に入らない。T-128 決めたこと4）
  funnel("2026-12-10", "invite_view", "", "friend", "line", 40);
  funnel("2026-12-10", "invite_created", "", "group", "normal", 9);
  stmts.push(env.DB.prepare("INSERT INTO signup_daily_counts (day, route, signups) VALUES (?, ?, ?)").bind("2026-12-11", "other", 1));
  stmts.push(env.DB.prepare("INSERT INTO signup_daily_counts (day, route, signups) VALUES (?, ?, ?)").bind("2026-12-08", "handoff", 1));
  await env.DB.batch(stmts);
}

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM friendships"),
    env.DB.prepare("DELETE FROM users"),
    env.DB.prepare("DELETE FROM landing_daily_counts"),
    env.DB.prepare("DELETE FROM login_funnel_daily_counts"),
    env.DB.prepare("DELETE FROM signup_daily_counts"),
  ]);
  await seed();
});

describe("入口：Access の JWT とメールアドレス（決めたこと2〜4）", () => {
  it("オーナーの JWT なら 200 の HTML。保存させず、検索に載せず、スクリプトを許さない", async () => {
    const res = await call("/admin", { jwt: await token({ email: OWNER }) });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    const csp = res.headers.get("Content-Security-Policy") ?? "";
    expect(csp).toMatch(/^default-src 'none'; style-src 'nonce-[0-9a-f]{32}';/);
    expect(csp).not.toContain("script-src");
    const html = await res.text();
    const nonce = /'nonce-([0-9a-f]+)'/.exec(csp)?.[1];
    expect(html).toContain(`<style nonce="${nonce}">`);
    expect(html).not.toContain("<script");
    expect(html).toContain("<h1>ダッシュボード</h1>");
    expect(html).toContain("読み取り専用");
    // 書き込みの操作はない（フォームはなく、期間はリンクの GET で選ぶ。docs/specs/T-121-admin-redesign.md 決めたこと2）
    expect(html).not.toContain("<form");
  });

  it("メールアドレスは大文字小文字を区別しない。/admin/ も同じ", async () => {
    expect((await call("/admin/", { jwt: await token({ email: "Second@Example.com" }) })).status).toBe(200);
  });

  /** ないパス（/admin-nothing）と同じ応答か */
  async function expectNotFound(res: Response, withAssets = true) {
    const same = await call("/admin-nothing", { withAssets });
    expect(res.status).toBe(404);
    expect(res.headers.get("Content-Type")).toBe(same.headers.get("Content-Type"));
    // API の 404 は要求ごとの番号（requestId）だけが違う
    const body = async (r: Response) => (await r.text()).replace(/"(requestId|instance)":"[^"]*"/g, '"$1":""');
    expect(await body(res)).toBe(await body(same));
  }

  it.each([
    ["JWT がない", async () => undefined],
    ["許可していないメールアドレス", async () => token({ email: "someone@example.com" })],
    ["メールアドレスがない（サービストークン）", async () => token({})],
    ["宛先（AUD）が違う", async () => token({ email: OWNER, aud: "f".repeat(64) })],
    ["発行者が違う", async () => token({ email: OWNER, iss: "https://other.cloudflareaccess.com" })],
    ["期限切れ", async () => token({ email: OWNER, exp: Math.floor(NOW / 1000) - 1 })],
    ["別の鍵で署名", async () => token({ email: OWNER }, otherKey)],
    ["形の壊れた JWT", async () => "not.a.jwt"],
  ])("%s なら、ないページと同じ 404（数を出さない）", async (_, make) => {
    const log = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const res = await call("/admin", { jwt: await make() });
    await expectNotFound(res);
    expect(log.mock.calls.flat().join(" ")).not.toContain(OWNER);
    log.mockRestore();
  });

  it.each([["ACCESS_TEAM_DOMAIN"], ["ACCESS_AUD"], ["ADMIN_EMAILS"]])("設定の %s がなければ、オーナーの JWT でも 404", async (name) => {
    const res = await call("/admin", { jwt: await token({ email: OWNER }), bindings: { [name]: undefined } });
    await expectNotFound(res);
  });

  it("画面のアセットがない環境（ローカル・E2E）でも、通らなければ、ないパスと同じ応答", async () => {
    const res = await call("/admin", { withAssets: false });
    await expectNotFound(res, false);
  });

  it("GET・HEAD のほかは管理画面にしない（書き込みはない）", async () => {
    const res = await call("/admin", { jwt: await token({ email: OWNER }), method: "POST" });
    expect(res.status).toBe(405);
    const head = await call("/admin", { jwt: await token({ email: OWNER }), method: "HEAD" });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
  });

  it("/admin の下のほかのパスは管理画面にしない", async () => {
    const res = await call("/admin/users", { jwt: await token({ email: OWNER }) });
    expect(res.status).toBe(404);
  });
});

describe("数（本番の D1 の行をそのまま数える。決めたこと6）", () => {
  it("利用者・新規の窓・日別・流入元・ログインファネル・signup_src・直近の登録", async () => {
    const d = await loadDashboard(env.DB, NOW, 7);
    expect(d.days).toEqual(["2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11"]);
    expect(d.totals).toEqual({ total: 6, active: 5, withdrawn: 1, withFriends: 2, everFriend: 3 });
    expect(d.windows.map((w) => w.n)).toEqual([1, 3, 4]);
    const day = (s: string) => d.daily.find((r) => r.day === s);
    expect(day("2026-12-10")).toMatchObject({ landing: 37, gacha: 9, loginView: 12, authStart: 9, okNew: 3, fail: 2 });
    expect(day("2026-12-11")).toMatchObject({ landing: 200, okExisting: 1, fail: 1, signupOther: 1, signups: 1, conversion: 0.5 });
    expect(day("2026-12-08")).toMatchObject({ signupHandoff: 1, signups: 1 });
    expect(d.dailyTotal).toMatchObject({ landing: 237, gacha: 9, authStart: 9, okNew: 3, okExisting: 1, fail: 3, signups: 2 });
    // 利用者の表の新規（日本時間の日付）：u-recent は 12/10 22:15 JST、u-week は 12/08、u-gone は 12/07
    expect(d.daily.filter((r) => r.usersCreated > 0).map((r) => [r.day, r.usersCreated])).toEqual([
      ["2026-12-07", 1],
      ["2026-12-08", 1],
      ["2026-12-10", 1],
    ]);
    expect(d.sources).toEqual([
      { key: "none", n: 200, share: 84.4 },
      { key: "youtube", n: 30, share: 12.7 },
      { key: "other", n: 7, share: 3 },
    ]);
    expect(d.hosts).toEqual([{ host: "blog.example.jp", views: 7 }]);
    expect(d.providers.map((p) => [p.provider, p.authStart, p.okNew, p.okExisting, p.fail, p.failRate])).toEqual([
      ["google", 3, 0, 1, 1, 50],
      ["line", 6, 3, 0, 2, 40],
    ]);
    expect(d.failDetails).toEqual([
      { provider: "line", detail: "binding_mismatch", n: 2 },
      { provider: "google", detail: "state_mismatch", n: 1 },
    ]);
    expect(d.srcInPeriod).toEqual([
      { key: "unknown", n: 2, share: 66.7 },
      { key: "x", n: 1, share: 33.3 },
    ]);
    expect(d.srcAllTime.map((s) => [s.key, s.n])).toEqual([
      ["unknown", 4],
      ["x", 1],
      ["youtube", 1],
    ]);
    expect(d.recent.map((u) => [u.createdAt, u.displayName, u.friends, u.signupSrc, u.withdrawn])).toEqual([
      ["2026-12-10 22:15", "<script>alert(1)</script>", 0, "x", false],
      ["2026-12-08 00:15", "u-week", 1, null, false],
      ["2026-12-07 00:15", null, 1, null, true],
      ["2026-11-21 00:15", "u-month", 1, "youtube", false],
      ["2026-10-12 00:15", "u-old1", 0, null, false],
      ["2026-10-11 00:15", "u-old2", 0, null, false],
    ]);
  });

  it("表示名はエスケープする（利用者が入れた文字でスクリプトを動かさない）", async () => {
    const html = await (await call("/admin", { jwt: await token({ email: OWNER }) })).text();
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>alert(1)</script>");
    // 退会した人の名前は出さない
    expect(html).toContain("（退会）");
  });

  it("期間は ?days= で選ぶ（決めた値のほかは7日）", async () => {
    const html30 = await (await call("/admin?days=30", { jwt: await token({ email: OWNER }) })).text();
    expect(html30).toContain('<a href="/admin?days=30" aria-current="page">30日</a>');
    expect(html30).toContain("2026/11/12 〜 12/11（日本時間）");
    const bad = await (await call("/admin?days=1000", { jwt: await token({ email: OWNER }) })).text();
    expect(bad).toContain('<a href="/admin?days=7" aria-current="page">7日</a>');
  });

  it("自動更新：既定は60秒ごと。?auto=0 で止める（docs/specs/T-121-admin-redesign.md 決めたこと10）", async () => {
    const on = await (await call("/admin", { jwt: await token({ email: OWNER }) })).text();
    expect(on).toContain('<meta http-equiv="refresh" content="60">');
    expect(on).toContain("<span>00:15:00 更新・60秒ごと</span>");
    const off = await (await call("/admin?days=14&auto=0", { jwt: await token({ email: OWNER }) })).text();
    expect(off).not.toContain('http-equiv="refresh"');
    expect(off).toContain('<a href="/admin?days=14">自動更新を始める</a>');
  });
});
