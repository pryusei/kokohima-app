import {
  authCompleteRequestSchema,
  authStartQuerySchema,
  PROBLEM_CONTENT_TYPE,
  updateMeRequestSchema,
  withdrawRequestSchema,
} from "@kokohima/shared";
import { Hono, type Context } from "hono";
import type { AppEnv } from "../env";
import { countFunnelStep, type CountDeps } from "../analytics/application/counts";
import { signupRoute } from "../analytics/domain/landingSource";
import { callbackOkDetail, type FunnelRow } from "../analytics/domain/loginFunnel";
import { SIGNUP_SRC_COOKIE, signupSrcAtStart } from "../analytics/domain/signupSrc";
import { deleteCookie, getCookie } from "hono/cookie";
import { clearLinkCookies, hasLinkCookie } from "../http/inviteCookie";
import { revokeAllLinkInvites } from "../invitation/application/linkInvites";
import { problem, problemFrom } from "../http/problem";
import { rateLimit } from "../http/rateLimit";
import { validationFailed } from "../http/validation";
import * as social from "../social/application/social";
import * as rings from "../social/application/rings";
import * as auth from "./application/auth";
import { withdraw } from "./application/withdrawal";
import {
  clearBindingCookie,
  clearRefreshCookie,
  getBindingCookie,
  getRefreshCookie,
  setBindingCookie,
  setRefreshCookie,
} from "./cookies";
import type { OidcProviderName } from "./infra/oidc";
import { requireActiveSession, requireAuth, requireSameOrigin } from "./middleware";

// 認証のAPI（docs/specs/T-01-auth.md「API」）

const ctx = (c: Context<AppEnv>) => ({ env: c.env, deps: c.var.deps });
// Cookieの削除を応答に残すため、c 経由で返す
const unauthenticated = (c: Context<AppEnv>) => problemFrom(c, 401, "unauthenticated", "Unauthorized");
const loginFailed = (c: Context<AppEnv>) => {
  clearBindingCookie(c);
  return c.redirect("/login?error=login_failed", 303);
};

// ログインの開始の回数の上限（T-10）。超えたらログイン画面の失敗へ（T-01 と同じ。JSON は返さない）
const authStartLimit = rateLimit({
  group: "auth_start",
  limiter: "RL_PUBLIC",
  by: "ip",
  onLimited: (c) => {
    c.header("Cache-Control", "no-store");
    return c.redirect("/login?error=login_failed", 303);
  },
});

/**
 * 登録までの間の段を、返事のあとで1つ数える（docs/specs/T-85-signup-funnel.md「振る舞い 2.」「3.」）。
 * 返事の形は変えない。ExecutionContext がない呼び出し（単体テストの一部）では数えない
 */
function countStep(c: Context<AppEnv>, row: FunnelRow) {
  let executionCtx: Pick<ExecutionContext, "waitUntil">;
  try {
    executionCtx = c.executionCtx;
  } catch {
    return;
  }
  const deps: CountDeps = {
    db: c.env.DB,
    now: c.var.deps.now,
    rateLimit: (key) => c.var.deps.rateLimit(c.env, "RL_PUBLIC", key),
  };
  countFunnelStep(row, c.req.raw, deps, executionCtx);
}

export function identityRoutes() {
  const app = new Hono<AppEnv>();

  for (const provider of ["google", "apple", "line"] as const satisfies OidcProviderName[]) {
    app.get(`/auth/${provider}/start`, authStartLimit, async (c) => {
      // 止めたログインの方法（T-12）：何も書かず、新しい結びつけ Cookie も発行しない。応答は T-01 の失敗と同じ
      if (!auth.providerEnabled(c.env, provider)) {
        c.header("Cache-Control", "no-store");
        return loginFailed(c);
      }
      countStep(c, { step: "auth_start", provider, detail: "" });
      const parsed = authStartQuerySchema.safeParse(c.req.query());
      const returnTo = parsed.success ? parsed.data.returnTo : undefined;
      // 来た元を、ログインの開始の記録に写す（決めた種類だけ。docs/specs/T-92-signup-src-first-friend.md 決めたこと2）。
      // 順は 来た元の Cookie → ログインの画面の src → リンクの Cookie があれば friend（docs/specs/T-125-signup-src-fix.md 決めたこと4〜6）
      const signupSrc = signupSrcAtStart({
        cookie: getCookie(c, SIGNUP_SRC_COOKIE, "host"),
        query: parsed.success ? parsed.data.src : undefined,
        hasLinkCookie: hasLinkCookie(c),
      });
      const started = await auth.startLogin(ctx(c), provider, returnTo, signupSrc);
      if (!started) {
        c.header("Cache-Control", "no-store");
        return loginFailed(c);
      }
      const { redirectUrl, binding } = started;
      setBindingCookie(c, binding, provider);
      c.header("Cache-Control", "no-store");
      return c.redirect(redirectUrl, 302);
    });
  }

  const callback = async (c: Context<AppEnv>, provider: OidcProviderName, params: Record<string, unknown>) => {
    const str = (v: unknown) => (typeof v === "string" ? v : undefined);
    const result = await auth.handleCallback(
      ctx(c),
      provider,
      { code: str(params.code), state: str(params.state), error: str(params.error) },
      getBindingCookie(c),
      signupRoute(hasLinkCookie(c)),
    );
    // 戻ってきた結果を数える（止めたログインの方法は数えない）。応答は成功・失敗の2つの形のまま（失敗の理由は区別させない）
    if (result.kind === "ok") countStep(c, { step: "callback_ok", provider, detail: callbackOkDetail(result.created) });
    if (result.kind === "failed") countStep(c, { step: "callback_fail", provider, detail: result.reason });
    if (result.kind !== "ok") return loginFailed(c);
    // 来た元の Cookie は使い終わったので消す（利用者の行に移した。既存の利用者なら何もしない）
    deleteCookie(c, SIGNUP_SRC_COOKIE, { prefix: "host", path: "/", secure: true });
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    // コードはフラグメントに入れ、サーバーのログやRefererに残さない
    return c.redirect(`/auth/complete#code=${encodeURIComponent(result.loginCode)}`, 303);
  };
  app.get("/auth/google/callback", (c) => callback(c, "google", c.req.query()));
  // LINE（T-32）も GET で戻る。止めた環境（secret がない）では handleCallback が失敗にする
  app.get("/auth/line/callback", (c) => callback(c, "line", c.req.query()));
  app.post("/auth/apple/callback", async (c) => {
    // 止めた環境では本文を読まずに404（T-12）
    if (!auth.providerEnabled(c.env, "apple")) return problem(c.get("requestId"), 404, "not_found", "Not Found");
    return callback(c, "apple", await c.req.parseBody());
  });

  app.post("/auth/complete", requireSameOrigin, async (c) => {
    const body = authCompleteRequestSchema.safeParse(await c.req.json().catch(() => null));
    const binding = getBindingCookie(c);
    clearBindingCookie(c);
    if (!body.success) return unauthenticated(c);
    const issued = await auth.completeLogin(ctx(c), body.data.code, binding, c.req.header("User-Agent"));
    if (!issued) return unauthenticated(c);
    setRefreshCookie(c, issued.refreshToken, issued.refreshExpiresAt);
    c.header("Cache-Control", "no-store");
    return c.json({ accessToken: issued.accessToken, expiresAt: issued.expiresAt, returnTo: issued.returnTo });
  });

  app.post("/auth/refresh", requireSameOrigin, async (c) => {
    const result = await auth.refresh(ctx(c), getRefreshCookie(c));
    if (result.kind !== "ok") {
      clearRefreshCookie(c);
      return unauthenticated(c);
    }
    setRefreshCookie(c, result.session.refreshToken, result.session.refreshExpiresAt);
    c.header("Cache-Control", "no-store");
    return c.json({ accessToken: result.session.accessToken, expiresAt: result.session.expiresAt });
  });

  app.post("/auth/logout", requireSameOrigin, async (c) => {
    await auth.logout(ctx(c), getRefreshCookie(c));
    clearRefreshCookie(c);
    // 共有の端末で、次の人に前の人の招待・輪・誘いのリンクを引き継がない（T-02・T-38・T-37）
    clearLinkCookies(c);
    return c.body(null, 204);
  });

  app.post("/auth/logout-all", requireSameOrigin, requireAuth, requireActiveSession, async (c) => {
    await auth.logoutAll(ctx(c), c.var.viewer);
    // セッションを失効させてから無効にする（盗まれたトークンで、その間に新しいリンクを作らせない）
    await social.revokeAllInviteLinks(ctx(c), c.var.viewer.userId);
    // 作った輪のリンクも止める（T-38「データ」）
    await rings.revokeAllRings(ctx(c), c.var.viewer.userId);
    // 返事待ちの誘いのリンクも止める（docs/specs/T-37-invite-from-invitation.md 決めたこと15）
    await revokeAllLinkInvites(ctx(c), c.var.viewer.userId);
    clearRefreshCookie(c);
    clearLinkCookies(c);
    return c.body(null, 204);
  });

  // 表示名の設定（T-02）。閲覧者自身の行だけを更新する
  // 退会（T-16）。閲覧者本人だけ。経路にも本文にも利用者の ID を受けない
  app.post("/me/withdrawal", requireAuth, requireActiveSession, requireSameOrigin, async (c) => {
    const body = withdrawRequestSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return validationFailed(c, body.error);
    const result = await withdraw(ctx(c), c.var.viewer);
    if (result.kind === "unauthenticated") return unauthenticated(c);
    if (result.kind === "reauth_required") {
      // 拡張の項目：ログインし直す方法（閲覧者本人の情報）
      const body = { ...(await problem(c.get("requestId"), 403, "reauth_required", "Forbidden").json<object>()), reauthProvider: result.provider };
      return c.json(body, 403, { "Content-Type": PROBLEM_CONTENT_TYPE });
    }
    clearRefreshCookie(c);
    clearBindingCookie(c);
    clearLinkCookies(c);
    return c.body(null, 204);
  });

  app.patch("/me", requireAuth, requireActiveSession, async (c) => {
    const body = updateMeRequestSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return validationFailed(c, body.error);
    const me = await auth.updateDisplayName(ctx(c), c.var.viewer.userId, body.data.displayName);
    if (!me) return problem(c.get("requestId"), 404, "not_found", "Not Found");
    return c.json(me);
  });

  app.get("/me", requireAuth, requireActiveSession, async (c) => {
    const me = await auth.getMe(ctx(c), c.var.viewer.userId);
    if (!me) return problem(c.get("requestId"), 404, "not_found", "Not Found");
    return c.json(me);
  });

  return app;
}
