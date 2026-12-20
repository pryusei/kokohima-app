import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { OidcProviderName } from "./infra/oidc";
import { bindingCookieName, LEGACY_BINDING_COOKIE } from "./domain/bindingCookie";
import type { AppEnv } from "../env";

// Cookie（docs/specs/T-01-auth.md、結びつけ Cookie は docs/specs/T-124-login-binding.md）。どちらも __Host- 接頭辞（Secure、Path=/、Domainなし）

const REFRESH = "kh_rt";
const BINDING = LEGACY_BINDING_COOKIE;

/** 更新用トークンの Cookie の、ブラウザが送る名前（接頭辞つき）。Worker の `/` の振り分けが有無だけを見る（docs/specs/T-44-landing.md「1.」） */
export const REFRESH_COOKIE_NAME = `__Host-${REFRESH}`;

export function getRefreshCookie(c: Context<AppEnv>) {
  return getCookie(c, REFRESH, "host");
}

export function setRefreshCookie(c: Context<AppEnv>, value: string, expiresAt: number) {
  setCookie(c, REFRESH, value, {
    prefix: "host",
    path: "/",
    secure: true,
    httpOnly: true,
    sameSite: "Strict",
    maxAge: Math.max(0, Math.floor((expiresAt - c.var.deps.now()) / 1000)),
  });
}

export function clearRefreshCookie(c: Context<AppEnv>) {
  deleteCookie(c, REFRESH, { prefix: "host", path: "/", secure: true });
}

export { bindingCookieName };

/**
 * 結びつけ Cookie を読む。hash に対応する試行ごとの名前を先に、なければ旧名（決めたこと3。デプロイ直後の移行用）を見る。
 * name は値が入っていた Cookie の名前（なければ試行ごとの名前）。応答で消すときに使う
 */
export function readBindingCookie(c: Context<AppEnv>, hash: string | null) {
  if (hash) {
    const name = bindingCookieName(hash);
    const value = getCookie(c, name, "host");
    if (value !== undefined) return { value, name, legacy: false };
  }
  const legacy = getCookie(c, BINDING, "host");
  return { value: legacy, name: BINDING, legacy: legacy !== undefined };
}

/** Apple は form_post（クロスサイトのPOST）で戻るため SameSite=None、Google・LINE は GET で戻るので Lax */
export function setBindingCookie(
  c: Context<AppEnv>,
  name: string,
  value: string,
  provider: OidcProviderName,
  maxAge = 600,
) {
  setCookie(c, name, value, {
    prefix: "host",
    path: "/",
    secure: true,
    httpOnly: true,
    sameSite: provider === "apple" ? "None" : "Lax",
    maxAge,
  });
}

export function clearBindingCookie(c: Context<AppEnv>, name: string = BINDING) {
  deleteCookie(c, name, { prefix: "host", path: "/", secure: true });
}
