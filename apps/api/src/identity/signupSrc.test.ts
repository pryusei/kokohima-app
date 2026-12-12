import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { bindingCookieOf, cookieHeader, createHarness } from "../../test/identity-harness";
import type { Bindings } from "../env";
import { routeRequest } from "../worker";

// サインアップの流入元を、ログインの開始 → ログインの開始の記録 → コールバック → 利用者の行へ引き継ぐ
// （docs/specs/T-92-signup-src-first-friend.md「テスト計画」。Issue #346 の C1 の受け入れ基準）。
// ガチャの入口・ログインの画面の src・招待のリンクからの friend・掲載サイトの値は docs/specs/T-125-signup-src-fix.md（Issue #430）

type Harness = Awaited<ReturnType<typeof createHarness>>;
let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});

const uniq = () => `sub-${crypto.randomUUID()}`;
const signupSrcOf = async (sub: string) =>
  (
    await env.DB.prepare("SELECT u.signup_src AS s FROM users u JOIN user_identities i ON i.user_id = u.id WHERE i.subject = ?")
      .bind(sub)
      .first<{ s: string | null }>()
  )?.s;

/**
 * 来た元の Cookie を付けてログインを始め、コールバックまで通す。
 * query はログインの開始の URL のクエリ（`src` など。T-125 決めたこと5）、cookies はほかの Cookie（招待のリンクの Cookie など。決めたこと4）
 */
async function loginWithSrc(
  provider: "google" | "line" | "apple",
  sub: string,
  srcCookie: string | null,
  { query = "", cookies = [] }: { query?: string; cookies?: string[] } = {},
) {
  const all = [...(srcCookie === null ? [] : [`__Host-kh_src=${srcCookie}`]), ...cookies];
  const res = await h.request(`/api/v1/auth/${provider}/start${query}`, all.length === 0 ? {} : { headers: { Cookie: all.join("; ") } });
  expect(res.status).toBe(302);
  const location = new URL(res.headers.get("Location") ?? "");
  const state = location.searchParams.get("state") ?? "";
  const nonce = location.searchParams.get("nonce") ?? "";
  const binding = bindingCookieOf(res) ?? "";
  const stored = await env.DB.prepare("SELECT signup_src AS s, return_to AS r FROM oauth_transactions ORDER BY expires_at DESC LIMIT 1").first<{
    s: string | null;
    r: string;
  }>();
  h.respondWithIdToken((p) => h.signIdToken(p, { sub, nonce }));
  const cb = await h.callback(provider, { code: "auth-code", state }, binding);
  return { stored: stored?.s ?? null, returnTo: stored?.r ?? null, cb };
}

describe("流入元の引き継ぎ（C1）", () => {
  it.each(["google", "line", "apple"] as const)("%s：決めた種類の Cookie は、ログインの開始の記録に写り、新しい利用者の signup_src に1回だけ入る", async (provider) => {
    const sub = uniq();
    const { stored, cb } = await loginWithSrc(provider, sub, "instagram");
    expect(stored).toBe("instagram");
    expect(cb.status).toBe(303);
    expect(cb.headers.get("Location")).toMatch(/^\/auth\/complete#code=/);
    expect(await signupSrcOf(sub)).toBe("instagram");
    // 使い終わった Cookie は消す
    expect(cookieHeader(cb, "__Host-kh_src")).toMatch(/Max-Age=0/);
  });

  it("アプリ内ブラウザから外のブラウザで開き直した流れ：/login?src= で置かれた Cookie で登録すると、signup_src に入る（Issue #409）", async () => {
    // 外のブラウザには紹介のページで置いた Cookie がない。開き直した URL（ログインの画面）の src から、Worker が Cookie を置き直す
    const spa = { fetch: async () => new Response("<!doctype html><div id=root></div>", { headers: { "Content-Type": "text/html" } }) } as unknown as Fetcher;
    const page = await routeRequest(
      h.app,
      new Request("https://kokohima.app/login?from=lp_hero&src=youtube&openExternalBrowser=1", { headers: { "User-Agent": "Mozilla/5.0 Safari" } }),
      { ...h.bindings, ASSETS: spa } as Bindings,
      { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext,
      { now: () => h.clock.now, rateLimit: async () => true },
    );
    const placed = page.headers.getSetCookie().find((c) => c.startsWith("__Host-kh_src="));
    expect(placed).toMatch(/^__Host-kh_src=youtube;/);
    const value = /^__Host-kh_src=([^;]*)/.exec(placed ?? "")?.[1] ?? null;
    const sub = uniq();
    const { stored } = await loginWithSrc("google", sub, value);
    expect(stored).toBe("youtube");
    expect(await signupSrcOf(sub)).toBe("youtube");
  });

  it("未指定・知らない値・空は NULL（集計では未分類）", async () => {
    for (const value of [null, "evil", "", "Instagram", "<script>"]) {
      const sub = uniq();
      const { stored } = await loginWithSrc("google", sub, value);
      expect(stored, String(value)).toBeNull();
      expect(await signupSrcOf(sub), String(value)).toBeNull();
    }
  });

  it("既存の利用者には上書きしない（ファーストタッチ）", async () => {
    const sub = uniq();
    await loginWithSrc("google", sub, "tiktok");
    await loginWithSrc("google", sub, "x");
    expect(await signupSrcOf(sub)).toBe("tiktok");
    const none = uniq();
    await loginWithSrc("google", none, null);
    await loginWithSrc("google", none, "line");
    expect(await signupSrcOf(none)).toBeNull();
  });

  it("期限切れのログインの開始の記録（10分）は失敗し、利用者も来た元も作らない", async () => {
    const sub = uniq();
    const res = await h.request("/api/v1/auth/google/start", { headers: { Cookie: "__Host-kh_src=youtube" } });
    const location = new URL(res.headers.get("Location") ?? "");
    const binding = bindingCookieOf(res) ?? "";
    h.clock.now += 10 * 60 * 1000 + 1;
    h.respondWithIdToken((p) => h.signIdToken(p, { sub, nonce: location.searchParams.get("nonce") ?? "" }));
    const cb = await h.callback("google", { code: "auth-code", state: location.searchParams.get("state") ?? "" }, binding);
    expect(cb.headers.get("Location")).toBe("/login?error=login_failed&provider=google");
    expect(await signupSrcOf(sub)).toBeUndefined();
  });

  it("同時の初回ログイン：先に作られた行の来た元を残し、あとから上書きしない", async () => {
    const sub = uniq();
    const a = await h.request("/api/v1/auth/google/start", { headers: { Cookie: "__Host-kh_src=threads" } });
    const b = await h.request("/api/v1/auth/google/start", { headers: { Cookie: "__Host-kh_src=facebook" } });
    const parse = (res: Response) => {
      const l = new URL(res.headers.get("Location") ?? "");
      return { state: l.searchParams.get("state") ?? "", nonce: l.searchParams.get("nonce") ?? "", binding: bindingCookieOf(res) ?? "" };
    };
    const pa = parse(a);
    const pb = parse(b);
    h.respondWithIdToken((p) => h.signIdToken(p, { sub, nonce: pa.nonce }));
    const ca = h.callback("google", { code: "auth-code", state: pa.state }, pa.binding);
    const cb = (async () => {
      h.respondWithIdToken((p) => h.signIdToken(p, { sub, nonce: pb.nonce }));
      return h.callback("google", { code: "auth-code", state: pb.state }, pb.binding);
    })();
    await Promise.all([ca, cb]);
    const rows = (await env.DB.prepare("SELECT u.signup_src AS s FROM users u JOIN user_identities i ON i.user_id = u.id WHERE i.subject = ?").bind(sub).all<{ s: string }>()).results;
    expect(rows).toHaveLength(1);
    expect(["threads", "facebook"]).toContain(rows[0]?.s);
  });
});

describe("切れ目を塞ぐ（T-125。Issue #430）", () => {
  const spaCtx = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
  const page = (url: string) =>
    routeRequest(
      h.app,
      new Request(url, { headers: { "User-Agent": "Mozilla/5.0 Safari" } }),
      { ...h.bindings, ASSETS: { fetch: async () => new Response("<!doctype html><div id=root></div>", { headers: { "Content-Type": "text/html" } }) } as unknown as Fetcher } as Bindings,
      spaCtx,
      { now: () => h.clock.now, rateLimit: async () => true },
    );
  const placedSrc = (res: Response) => /^__Host-kh_src=([^;]*)/.exec(res.headers.getSetCookie().find((c) => c.startsWith("__Host-kh_src=")) ?? "")?.[1] ?? null;

  it("掲載サイトの値（tsukutta・neoapp・tamago・listing）の Cookie で登録すると、signup_src に入る（決めたこと1）", async () => {
    for (const value of ["tsukutta", "neoapp", "tamago", "listing"]) {
      const sub = uniq();
      const { stored } = await loginWithSrc("google", sub, value);
      expect(stored, value).toBe(value);
      expect(await signupSrcOf(sub), value).toBe(value);
    }
  });

  it("ガチャの入口：/gacha?src=youtube で置かれた Cookie で登録すると youtube（決めたこと3）", async () => {
    const value = placedSrc(await page("https://kokohima.app/gacha?src=youtube"));
    expect(value).toBe("youtube");
    const sub = uniq();
    await loginWithSrc("line", sub, value);
    expect(await signupSrcOf(sub)).toBe("youtube");
  });

  it.each(["google", "line", "apple"] as const)("%s：ログインの画面の src を開始の URL に載せると、Cookie がなくても入る（決めたこと5）", async (provider) => {
    const sub = uniq();
    const { stored, cb } = await loginWithSrc(provider, sub, null, { query: "?returnTo=%2Ffriends&src=tsukutta" });
    expect(stored).toBe("tsukutta");
    expect(cb.status).toBe(303);
    expect(await signupSrcOf(sub)).toBe("tsukutta");
  });

  it("開始の src が知らない値・形が合わない値なら捨て、ログインは続ける（returnTo は残す）", async () => {
    for (const query of ["?src=evil&returnTo=%2Ffriends", `?src=${"a".repeat(33)}&returnTo=%2Ffriends`, "?src=Tsukutta&returnTo=%2Ffriends", "?src=&returnTo=%2Ffriends"]) {
      const sub = uniq();
      const { stored, returnTo, cb } = await loginWithSrc("google", sub, null, { query });
      expect(stored, query).toBeNull();
      expect(returnTo, query).toBe("/friends");
      expect(cb.status, query).toBe(303);
      expect(await signupSrcOf(sub), query).toBeNull();
    }
  });

  it.each(["google", "line", "apple"] as const)("%s：招待・グループ・誘いのリンクの Cookie だけで登録すると friend（決めたこと4）", async (provider) => {
    for (const cookie of ["__Host-kh_invite=tok", "__Host-kh_ring=tok", "__Host-kh_link_invite=tok"]) {
      const sub = uniq();
      const { stored } = await loginWithSrc(provider, sub, null, { cookies: [cookie] });
      expect(stored, cookie).toBe("friend");
      expect(await signupSrcOf(sub), cookie).toBe("friend");
    }
  });

  it("順はファーストタッチ：来た元の Cookie → 開始の src → リンクの Cookie の friend（決めたこと6）", async () => {
    const a = uniq();
    await loginWithSrc("google", a, "x", { query: "?src=tamago", cookies: ["__Host-kh_invite=tok"] });
    expect(await signupSrcOf(a)).toBe("x");
    const b = uniq();
    await loginWithSrc("google", b, null, { query: "?src=tamago", cookies: ["__Host-kh_invite=tok"] });
    expect(await signupSrcOf(b)).toBe("tamago");
    // 壊れた来た元の Cookie は捨て、次の候補へ
    const c = uniq();
    await loginWithSrc("google", c, "evil", { cookies: ["__Host-kh_ring=tok"] });
    expect(await signupSrcOf(c)).toBe("friend");
    // どれもなければ NULL（空のリンクの Cookie は、ないのと同じ）
    const d = uniq();
    await loginWithSrc("google", d, null, { cookies: ["__Host-kh_invite="] });
    expect(await signupSrcOf(d)).toBeNull();
  });

  it("既存の利用者は、あとから招待のリンク・開始の src で来ても上書きしない", async () => {
    const sub = uniq();
    await loginWithSrc("google", sub, null);
    await loginWithSrc("google", sub, null, { query: "?src=neoapp", cookies: ["__Host-kh_invite=tok"] });
    expect(await signupSrcOf(sub)).toBeNull();
  });

  it("長すぎる returnTo（2049文字）でも、有効な src は残る（項目ごとに捨てる。T-124 の .catch(undefined)）", async () => {
    const sub = uniq();
    const { stored, returnTo, cb } = await loginWithSrc("google", sub, null, { query: `?returnTo=${encodeURIComponent(`/${"a".repeat(2048)}`)}&src=neoapp` });
    expect(stored).toBe("neoapp");
    expect(returnTo).toBe("/");
    expect(cb.status).toBe(303);
    expect(await signupSrcOf(sub)).toBe("neoapp");
  });

  it("LINE の再試行（retry=1。T-124 決めたこと5）と src を併用できる", async () => {
    const res = await h.request("/api/v1/auth/line/start?returnTo=%2Ffriends&retry=1&src=neoapp");
    expect(res.status).toBe(302);
    expect(new URL(res.headers.get("Location") ?? "").searchParams.get("disable_auto_login")).toBe("true");
    const stored = await env.DB.prepare("SELECT signup_src AS s, return_to AS r FROM oauth_transactions ORDER BY expires_at DESC LIMIT 1").first<{ s: string | null; r: string }>();
    expect(stored).toEqual({ s: "neoapp", r: "/friends" });
    const sub = uniq();
    const flow = await loginWithSrc("line", sub, null, { query: "?retry=1&src=neoapp" });
    expect(flow.stored).toBe("neoapp");
    expect(await signupSrcOf(sub)).toBe("neoapp");
  });

  it("他人の利用者 ID をクエリに混ぜて登録しても、その人の来た元は応答に出ず、変わらない", async () => {
    const other = uniq();
    await loginWithSrc("google", other, "tamago");
    const otherId = (
      await env.DB.prepare("SELECT u.id AS id FROM users u JOIN user_identities i ON i.user_id = u.id WHERE i.subject = ?").bind(other).first<{ id: string }>()
    )?.id;
    expect(otherId).toBeTruthy();
    const id = encodeURIComponent(otherId ?? "");
    const me = uniq();
    const { stored, cb } = await loginWithSrc("google", me, null, { query: `?userId=${id}&user_id=${id}&src=${id}&returnTo=%2F` });
    // 他人の ID は来た元の形に合わないので捨てられ、自分の行は未分類のまま
    expect(stored).toBeNull();
    expect(await signupSrcOf(me)).toBeNull();
    expect(cb.headers.get("Location") ?? "").not.toContain("tamago");
    expect(await cb.text()).not.toContain("tamago");
    // 他人の行は変わらない
    expect(await signupSrcOf(other)).toBe("tamago");
  });
});
