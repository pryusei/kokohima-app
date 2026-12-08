import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { cookieHeader, createHarness } from "../../test/identity-harness";
import type { Bindings } from "../env";
import { routeRequest } from "../worker";

// サインアップの流入元を、ログインの開始 → ログインの開始の記録 → コールバック → 利用者の行へ引き継ぐ
// （docs/specs/T-92-signup-src-first-friend.md「テスト計画」。Issue #346 の C1 の受け入れ基準）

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

/** 来た元の Cookie を付けてログインを始め、コールバックまで通す */
async function loginWithSrc(provider: "google" | "line" | "apple", sub: string, srcCookie: string | null) {
  const res = await h.request(`/api/v1/auth/${provider}/start`, srcCookie === null ? {} : { headers: { Cookie: `__Host-kh_src=${srcCookie}` } });
  expect(res.status).toBe(302);
  const location = new URL(res.headers.get("Location") ?? "");
  const state = location.searchParams.get("state") ?? "";
  const nonce = location.searchParams.get("nonce") ?? "";
  const binding = /__Host-kh_oauth=([^;]*)/.exec(cookieHeader(res, "__Host-kh_oauth") ?? "")?.[1] ?? "";
  const stored = await env.DB.prepare("SELECT signup_src AS s FROM oauth_transactions ORDER BY expires_at DESC LIMIT 1").first<{ s: string | null }>();
  h.respondWithIdToken((p) => h.signIdToken(p, { sub, nonce }));
  const cb = await h.callback(provider, { code: "auth-code", state }, binding);
  return { stored: stored?.s ?? null, cb };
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
    const binding = /__Host-kh_oauth=([^;]*)/.exec(cookieHeader(res, "__Host-kh_oauth") ?? "")?.[1] ?? "";
    h.clock.now += 10 * 60 * 1000 + 1;
    h.respondWithIdToken((p) => h.signIdToken(p, { sub, nonce: location.searchParams.get("nonce") ?? "" }));
    const cb = await h.callback("google", { code: "auth-code", state: location.searchParams.get("state") ?? "" }, binding);
    expect(cb.headers.get("Location")).toBe("/login?error=login_failed");
    expect(await signupSrcOf(sub)).toBeUndefined();
  });

  it("同時の初回ログイン：先に作られた行の来た元を残し、あとから上書きしない", async () => {
    const sub = uniq();
    const a = await h.request("/api/v1/auth/google/start", { headers: { Cookie: "__Host-kh_src=threads" } });
    const b = await h.request("/api/v1/auth/google/start", { headers: { Cookie: "__Host-kh_src=facebook" } });
    const parse = (res: Response) => {
      const l = new URL(res.headers.get("Location") ?? "");
      return { state: l.searchParams.get("state") ?? "", nonce: l.searchParams.get("nonce") ?? "", binding: /__Host-kh_oauth=([^;]*)/.exec(cookieHeader(res, "__Host-kh_oauth") ?? "")?.[1] ?? "" };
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
