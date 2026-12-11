import { jwtVerify, type JWTVerifyGetKey } from "jose";
import type { Bindings } from "../../env";
import { COMMON_HEADERS } from "../../http/securityHeaders";
import { logEvent } from "../../shared/log/log";
import { loadDashboard } from "../application/dashboard";
import { adminAccessConfig, isAllowedEmail, type AdminAccessConfig } from "../domain/access";
import { jstClock, jstDateTime, parseAuto, parsePeriod } from "../domain/period";
import { renderDashboard } from "./page";

// 管理画面の入口（docs/specs/T-118-admin-dashboard.md 決めたこと2〜4）。
// Cloudflare Access が前に立つ。Worker でも Access の JWT（`Cf-Access-Jwt-Assertion`）の署名・発行者・宛先・期限と、メールアドレスを確かめる。
// 通らないときは null を返し、呼ぶ側はないパスと同じ応答（404 のページ）にする（管理画面があることを見せない）

export type AdminDeps = {
  now: () => number;
  /** JWKS の URL から鍵の取り方を作る（本番は jose の createRemoteJWKSet。テストは手元の鍵） */
  accessJwks: (certsUrl: string) => JWTVerifyGetKey;
};

/** 通らなかった理由（ログの enum。docs/specs/T-64-log-allowlist.md「4.」） */
export const ADMIN_DENY_REASONS = ["no_config", "no_token", "invalid_token", "not_allowed"] as const;
type DenyReason = (typeof ADMIN_DENY_REASONS)[number];

/** 管理画面の応答の CSP。スクリプトは使わず、style はこの応答の nonce のものだけ */
export const adminCsp = (nonce: string) =>
  `default-src 'none'; style-src 'nonce-${nonce}'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`;

async function verify(request: Request, config: AdminAccessConfig, deps: AdminDeps): Promise<DenyReason | null> {
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) return "no_token";
  try {
    const { payload } = await jwtVerify(token, deps.accessJwks(config.certsUrl), {
      issuer: config.issuer,
      audience: config.audience,
      algorithms: ["RS256"],
      currentDate: new Date(deps.now()),
    });
    return isAllowedEmail(config, payload.email) ? null : "not_allowed";
  } catch {
    return "invalid_token";
  }
}

/**
 * 管理画面を返す。GET と HEAD だけ。通らなければ null（呼ぶ側が 404 にする）。
 * 応答は保存させない（no-store）・検索に載せない（noindex）。書き込みの操作はない
 */
export async function adminResponse(request: Request, env: Bindings, deps: AdminDeps): Promise<Response | null> {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const config = adminAccessConfig(env);
  const denied = config ? await verify(request, config, deps) : "no_config";
  if (denied) {
    logEvent("admin_access_denied", { reason: denied });
    return null;
  }
  const now = deps.now();
  const params = new URL(request.url).searchParams;
  const period = parsePeriod(params.get("days"));
  const dashboard = await loadDashboard(env.DB, now, period);
  const nonce = crypto.randomUUID().replaceAll("-", "");
  const html = renderDashboard(dashboard, period, jstDateTime(now), nonce, { auto: parseAuto(params.get("auto")), clock: jstClock(now) });
  const headers = new Headers({
    ...COMMON_HEADERS,
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": adminCsp(nonce),
    "Cache-Control": "no-store",
    "X-Robots-Tag": "noindex, nofollow",
  });
  return new Response(request.method === "HEAD" ? null : html, { status: 200, headers });
}
