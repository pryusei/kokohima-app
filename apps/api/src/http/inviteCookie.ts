import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AppEnv } from "../env";

// 招待Cookie（docs/specs/T-02-friends.md「招待リンクの受け口」）、輪のCookie（docs/specs/T-38-ring-link.md「データ」）、
// 誘いのリンクのCookie（docs/specs/T-37-invite-from-invitation.md「データ」）。
// ログインをはさんでも、リンクのトークンを失わないため。名前だけが違い、`__Host-`・HttpOnly・Secure・SameSite=Lax・1時間は同じ
// identity（logout で消す）と social・invitation（発行・使用）の両方から使うので、ここに置く

const INVITE = "kh_invite";
const RING = "kh_ring";
const LINK_INVITE = "kh_link_invite";

const get = (c: Context<AppEnv>, name: string) => getCookie(c, name, "host");

const set = (c: Context<AppEnv>, name: string, token: string) =>
  setCookie(c, name, token, {
    prefix: "host",
    path: "/",
    secure: true,
    httpOnly: true,
    sameSite: "Lax",
    maxAge: 3600,
  });

const clear = (c: Context<AppEnv>, name: string) => deleteCookie(c, name, { prefix: "host", path: "/", secure: true });

export const getInviteCookie = (c: Context<AppEnv>) => get(c, INVITE);
export const setInviteCookie = (c: Context<AppEnv>, token: string) => set(c, INVITE, token);
export const clearInviteCookie = (c: Context<AppEnv>) => clear(c, INVITE);

export const getRingCookie = (c: Context<AppEnv>) => get(c, RING);
export const setRingCookie = (c: Context<AppEnv>, token: string) => set(c, RING, token);
export const clearRingCookie = (c: Context<AppEnv>) => clear(c, RING);

export const getLinkInviteCookie = (c: Context<AppEnv>) => get(c, LINK_INVITE);
export const setLinkInviteCookie = (c: Context<AppEnv>, token: string) => set(c, LINK_INVITE, token);
export const clearLinkInviteCookie = (c: Context<AppEnv>) => clear(c, LINK_INVITE);

/**
 * 招待・輪・誘いのリンクの Cookie（値が空でない）のどれかがあるか。新しい利用者の登録した数の経路を決めるだけに使う
 * （docs/specs/T-83-landing-source-count.md「振る舞い 4.」）。値は返さず、残さない
 */
export const hasLinkCookie = (c: Context<AppEnv>) => !!get(c, INVITE) || !!get(c, RING) || !!get(c, LINK_INVITE);

/** ログアウト・退会：共有の端末で、次の人に前の人の招待・輪・誘いのリンクを引き継がない */
export function clearLinkCookies(c: Context<AppEnv>) {
  clearInviteCookie(c);
  clearRingCookie(c);
  clearLinkInviteCookie(c);
}
