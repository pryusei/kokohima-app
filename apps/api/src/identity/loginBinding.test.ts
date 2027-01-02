import { beforeEach, describe, expect, it } from "vitest";
import { bindingCookieOf, bindingSetCookie, completeCodeFrom, createHarness } from "../../test/identity-harness";

// ログインの結びつけ Cookie を試行ごとにし、失敗から戻れるようにする（docs/specs/T-124-login-binding.md）

type Harness = Awaited<ReturnType<typeof createHarness>>;
let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});

const uniq = () => `sub-${crypto.randomUUID()}`;
const INSTAGRAM_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 300.0.0.0";
const LINE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Line/13.0.0";
const SAFARI_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

/** start → callback → complete を通し、complete の応答を返す */
async function finish(
  provider: "google" | "line",
  s: { state: string; nonce: string; bindingCookie: string },
  sub: string,
) {
  h.respondWithIdToken((p) => h.signIdToken(p, { sub, nonce: s.nonce }));
  const cb = await h.callback(provider, { code: "auth-code", state: s.state }, s.bindingCookie);
  const code = completeCodeFrom(cb);
  expect(code, cb.headers.get("Location") ?? "").toBeTruthy();
  return h.complete(code ?? "", bindingCookieOf(cb) ?? s.bindingCookie);
}

describe("結びつけ Cookie は試行ごと（決めたこと1）", () => {
  it("同じプロバイダで2つ同時に始めても、どちらも完了できる（二重タップ・複数タブ）", async () => {
    const a = await h.start("line");
    const b = await h.start("line");
    expect(a.bindingCookie.split("=")[0]).not.toBe(b.bindingCookie.split("=")[0]);
    expect((await finish("line", a, uniq())).status).toBe(200);
    expect((await finish("line", b, uniq())).status).toBe(200);
  });

  it("2つの試行の Cookie を同時に送り、両方のコールバックのあとで完了しても、完了用の Cookie が上書きされない", async () => {
    const a = await h.start("line");
    const b = await h.start("line");
    const both = `${a.bindingCookie}; ${b.bindingCookie}`;
    h.respondWithIdToken((p) => h.signIdToken(p, { sub: uniq(), nonce: a.nonce }));
    const cbA = await h.callback("line", { code: "auth-code", state: a.state }, both);
    h.respondWithIdToken((p) => h.signIdToken(p, { sub: uniq(), nonce: b.nonce }));
    const cbB = await h.callback("line", { code: "auth-code", state: b.state }, both);
    const completeA = bindingCookieOf(cbA) ?? "";
    const completeB = bindingCookieOf(cbB) ?? "";
    expect(completeA.split("=")[0]).not.toBe(completeB.split("=")[0]);
    const jar = `${completeA}; ${completeB}`;
    expect((await h.complete(completeCodeFrom(cbA) ?? "", jar)).status).toBe(200);
    expect((await h.complete(completeCodeFrom(cbB) ?? "", jar)).status).toBe(200);
  });

  it("違うプロバイダで同時に始めても、互いを壊さない", async () => {
    const line = await h.start("line");
    const google = await h.start("google");
    expect((await finish("google", google, uniq())).status).toBe(200);
    expect((await finish("line", line, uniq())).status).toBe(200);
  });

  it("開始の Cookie の属性：__Host-・HttpOnly・Secure・SameSite=Lax・Max-Age=600", async () => {
    const s = await h.start("line");
    const cookie = bindingSetCookie(s.res) ?? "";
    expect(cookie).toMatch(/^__Host-kh_oauth_[^=;]+=[^;]+/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Secure/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).toMatch(/Path=\//);
    expect(cookie).toMatch(/Max-Age=600/);
    // 旧名は発行しない
    expect(s.res.headers.getSetCookie().some((c) => c.startsWith("__Host-kh_oauth="))).toBe(false);
  });
});

describe("照合を通ってから消費する（決めたこと4）", () => {
  it("結びつけ Cookie が違う・ないコールバックは失敗し、正しい Cookie で同じ state を続けられる", async () => {
    const s = await h.start("line", "/friends");
    const other = await h.start("line");
    h.respondWithIdToken((p) => h.signIdToken(p, { sub: uniq(), nonce: s.nonce }));
    const wrong = await h.callback("line", { code: "auth-code", state: s.state }, other.bindingCookie);
    expect(wrong.status).toBe(303);
    expect(wrong.headers.get("Location")).toBe(
      "/login?error=login_failed&provider=line&returnTo=%2Ffriends&retry=1",
    );
    const missing = await h.callback("line", { code: "auth-code", state: s.state });
    expect(missing.headers.get("Location")).toContain("error=login_failed");
    // 消費されていないので、正しいブラウザで開き直せば通る
    expect((await finish("line", s, uniq())).status).toBe(200);
  });

  it("同じ名前で値だけが違う Cookie のコールバックは失敗し、正しい値で同じ state を続けられる", async () => {
    const s = await h.start("line");
    const name = s.bindingCookie.split("=")[0];
    h.respondWithIdToken((p) => h.signIdToken(p, { sub: uniq(), nonce: s.nonce }));
    const wrong = await h.callback("line", { code: "auth-code", state: s.state }, `${name}=not-the-binding`);
    expect(wrong.headers.get("Location")).toContain("error=login_failed");
    expect((await finish("line", s, uniq())).status).toBe(200);
  });

  it("結びつけ Cookie が違う完了は401で、正しい Cookie で同じ完了コードを続けられる", async () => {
    const s = await h.start("google");
    h.respondWithIdToken((p) => h.signIdToken(p, { sub: uniq(), nonce: s.nonce }));
    const cb = await h.callback("google", { code: "auth-code", state: s.state }, s.bindingCookie);
    const code = completeCodeFrom(cb) ?? "";
    const completeCookie = bindingCookieOf(cb) ?? "";
    expect(completeCookie).toBeTruthy();
    // 完了用の Cookie は開始時と別の名前で、Max-Age=300（決めたこと2）
    expect(completeCookie.split("=")[0]).not.toBe(s.bindingCookie.split("=")[0]);
    expect(bindingSetCookie(cb)).toMatch(/Max-Age=300/);
    // 開始時の Cookie は消える
    const cleared = cb.headers.getSetCookie().find((c) => c.startsWith(`${s.bindingCookie.split("=")[0]}=`));
    expect(cleared).toMatch(/Max-Age=0/i);

    // 同じ名前で値だけ違う（不一致）と、旧名で別の値（不一致）と、なし（欠落）
    expect((await h.complete(code, `${completeCookie.split("=")[0]}=other-binding-value`)).status).toBe(401);
    expect((await h.complete(code, "other-binding-value")).status).toBe(401);
    expect((await h.complete(code)).status).toBe(401);
    expect((await h.complete(code, completeCookie)).status).toBe(200);
  });

  it("プロバイダの取消（error）でも、照合が通らなければ消費しない", async () => {
    const s = await h.start("line");
    const cancelled = await h.callback("line", { error: "access_denied", state: s.state });
    expect(cancelled.headers.get("Location")).toContain("error=login_failed");
    expect((await finish("line", s, uniq())).status).toBe(200);
  });
});

describe("旧名の Cookie（決めたこと3）", () => {
  it("旧名 __Host-kh_oauth でもコールバックと完了が通り、応答で旧名が消える", async () => {
    const s = await h.start("google");
    h.respondWithIdToken((p) => h.signIdToken(p, { sub: uniq(), nonce: s.nonce }));
    const cb = await h.callback("google", { code: "auth-code", state: s.state }, s.binding);
    const code = completeCodeFrom(cb);
    expect(code).toBeTruthy();
    expect(cb.headers.getSetCookie().some((c) => /^__Host-kh_oauth=;/.test(c))).toBe(true);
    const res = await h.complete(code ?? "", s.binding);
    expect(res.status).toBe(200);
    expect(res.headers.getSetCookie().some((c) => /^__Host-kh_oauth=;/.test(c))).toBe(true);
  });
});

describe("LINE の自動ログインを止める条件（決めたこと5）", () => {
  it("アプリ内ブラウザ（Instagram）からの開始は disable_auto_login=true", async () => {
    const s = await h.start("line", undefined, { headers: { "User-Agent": INSTAGRAM_UA } });
    expect(s.location.searchParams.get("disable_auto_login")).toBe("true");
  });

  it("LINE の中と通常のブラウザでは付けない", async () => {
    for (const ua of [LINE_UA, SAFARI_UA]) {
      const s = await h.start("line", undefined, { headers: { "User-Agent": ua } });
      expect(s.location.searchParams.get("disable_auto_login"), ua).toBeNull();
    }
  });

  it("失敗後の再試行（retry=1）では通常のブラウザでも付ける。知らない値は無視する", async () => {
    const retry = await h.start("line", undefined, {
      headers: { "User-Agent": SAFARI_UA },
      query: "retry=1",
    });
    expect(retry.location.searchParams.get("disable_auto_login")).toBe("true");
    const other = await h.start("line", undefined, {
      headers: { "User-Agent": SAFARI_UA },
      query: "retry=yes",
    });
    expect(other.location.searchParams.get("disable_auto_login")).toBeNull();
  });

  it("Apple には付けない", async () => {
    h.bindings.APPLE_LOGIN_ENABLED = "1";
    const s = await h.start("apple", undefined, {
      headers: { "User-Agent": INSTAGRAM_UA },
      query: "retry=1",
    });
    expect(s.res.status).toBe(302);
    expect(s.location.searchParams.get("disable_auto_login")).toBeNull();
  });

  it("Google には付けない", async () => {
    const s = await h.start("google", undefined, {
      headers: { "User-Agent": INSTAGRAM_UA },
      query: "retry=1",
    });
    expect(s.location.searchParams.get("disable_auto_login")).toBeNull();
  });
});

describe("失敗の戻り先（決めたこと6）", () => {
  it("state が読めない失敗でも provider と retry が付く（LINE の自動ログイン失敗の形）", async () => {
    const res = await h.callback("line", { code: "invalid-code", state: "unknown-state" });
    expect(res.headers.get("Location")).toBe("/login?error=login_failed&provider=line&retry=1");
  });

  it("Google の失敗には returnTo が付き、retry は付かない", async () => {
    const s = await h.start("google", "/invite/abc");
    const res = await h.callback("google", { error: "access_denied", state: s.state }, s.bindingCookie);
    expect(res.headers.get("Location")).toBe("/login?error=login_failed&provider=google&returnTo=%2Finvite%2Fabc");
  });

  it("開始失敗（止めた方法）では、検証を通らない returnTo を付けない", async () => {
    h.bindings.APPLE_LOGIN_ENABLED = "0";
    for (const bad of ["//example.org", "/api/foo", "https://example.org/", "/a b"]) {
      const res = await h.request(`/api/v1/auth/apple/start?returnTo=${encodeURIComponent(bad)}`);
      expect(res.status, bad).toBe(303);
      expect(res.headers.get("Location"), bad).toBe("/login?error=login_failed&provider=apple");
    }
  });

  it("知らない retry の値でも、正しい returnTo は失われない", async () => {
    const s = await h.start("google", "/invite/abc", { query: "retry=123456789" });
    expect(s.res.status).toBe(302);
    const res = await h.callback("google", { error: "access_denied", state: s.state }, s.bindingCookie);
    expect(res.headers.get("Location")).toBe("/login?error=login_failed&provider=google&returnTo=%2Finvite%2Fabc");
  });

  it("returnTo が長すぎても、retry=1 は効く", async () => {
    const s = await h.start("line", `/${"a".repeat(3000)}`, {
      headers: { "User-Agent": SAFARI_UA },
      query: "retry=1",
    });
    expect(s.res.status).toBe(302);
    expect(s.location.searchParams.get("disable_auto_login")).toBe("true");
  });
});
