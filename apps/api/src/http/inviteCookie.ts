import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AppEnv } from "../env";

// リンクの Cookie（docs/specs/T-02-friends.md「招待リンクの受け口」、T-37「データ」）。ログインをはさんでも、リンクのトークンを失わないため。
// identity（logout で消す）と、発行・使用する側（social の招待リンク、invitation の誘いのリンク）の両方から使うので、ここに置く。
// どのリンクも作りは同じ（`__Host-`・HttpOnly・Secure・SameSite=Lax・Path=/・1時間）で、名前だけが違う

function linkCookie(name: string) {
  return {
    get: (c: Context<AppEnv>) => getCookie(c, name, "host"),
    set: (c: Context<AppEnv>, token: string) =>
      setCookie(c, name, token, { prefix: "host", path: "/", secure: true, httpOnly: true, sameSite: "Lax", maxAge: 3600 }),
    clear: (c: Context<AppEnv>) => deleteCookie(c, name, { prefix: "host", path: "/", secure: true }),
  };
}

/** 招待リンク（T-02）：`__Host-kh_invite` */
const invite = linkCookie("kh_invite");
export const getInviteCookie = invite.get;
export const setInviteCookie = invite.set;
export const clearInviteCookie = invite.clear;

/** 誘いのリンク（T-37）：`__Host-kh_link_invite` */
const linkInvite = linkCookie("kh_link_invite");
export const getLinkInviteCookie = linkInvite.get;
export const setLinkInviteCookie = linkInvite.set;
export const clearLinkInviteCookie = linkInvite.clear;

/** ログアウト・退会：共有の端末で、次の人に前の人のリンクを引き継がない（T-02・T-37） */
export function clearLinkCookies(c: Context<AppEnv>) {
  clearInviteCookie(c);
  clearLinkInviteCookie(c);
}
