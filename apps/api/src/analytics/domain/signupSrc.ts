import { RETENTION, RETENTION_UNIT_MS } from "@kokohima/shared";
import { landingSource, SRC_SOURCES } from "./landingSource";

// サインアップの流入元（docs/specs/T-92-signup-src-first-friend.md 決めたこと1〜3。Issue #346 の C1）。純粋な関数だけ。
// 値は紹介のページの `?src=` の決めた種類（T-83 の SRC_SOURCES）だけ。Referer は決めた種類への分類にだけ使い（T-127 決めたこと2）、URL・ホスト名は残さない。IP・User-Agent は使わない

export type SignupSrc = (typeof SRC_SOURCES)[number];

/**
 * 紹介のページ・ログインの画面・暇つぶしガチャの応答で置く Cookie の名前（`__Host-` を付けて置く）と、生きる秒数
 * （日をまたいで登録する人も拾うよう7日。`RETENTION.signupSrcCookieDays`。docs/specs/T-125-signup-src-fix.md 決めたこと2）
 */
export const SIGNUP_SRC_COOKIE = "kh_src";
export const SIGNUP_SRC_COOKIE_MAX_AGE = (RETENTION.signupSrcCookieDays * RETENTION_UNIT_MS.day) / 1000;

/** 旧名の読み替え（T-127 決めたこと3） */
const SRC_ALIASES: Record<string, SignupSrc> = { twitter: "x" };

/**
 * 決めた種類なら、その値。大文字は小文字に直して読む（T-127 決めたこと3）。
 * 未指定・知らない値・空・前後の空白は null（集計では未分類）
 */
export function parseSignupSrc(value: string | null | undefined): SignupSrc | null {
  if (value === null || value === undefined) return null;
  const v = value.toLowerCase();
  if ((SRC_SOURCES as readonly string[]).includes(v)) return v as SignupSrc;
  return SRC_ALIASES[v] ?? null;
}

/**
 * ログインの開始の記録に写す来た元（docs/specs/T-125-signup-src-fix.md 決めたこと6。ファーストタッチ）：
 * 1. 来た元の Cookie、2. 開始の URL の `src`（ログインの画面の `?src=`。決めたこと5）、3. 招待・輪・誘いのリンクの Cookie があれば `friend`（決めたこと4）、4. どれもなければ null。
 * Cookie と `src` は決めた種類のときだけ使い、知らない値は捨てる（推測で埋めない）
 */
export function signupSrcAtStart(input: {
  cookie: string | null | undefined;
  query: string | null | undefined;
  hasLinkCookie: boolean;
}): SignupSrc | null {
  return parseSignupSrc(input.cookie) ?? parseSignupSrc(input.query) ?? (input.hasLinkCookie ? "friend" : null);
}

/** 紹介のページの URL の `?src=`（1つめの値）から来た元を読む。なければ `utm_source=` も同じ決めた種類として読む（T-127 決めたこと3） */
export const signupSrcFromUrl = (url: URL): SignupSrc | null =>
  parseSignupSrc(url.searchParams.get("src")) ?? parseSignupSrc(url.searchParams.get("utm_source"));

/**
 * Referer のホストから決めた種類だけを来た元にする（T-127 決めたこと2）。
 * 閲覧数の分類（T-83 の landingSource）と同じ対応表を使い、決めた種類（SRC_SOURCES）に対応するときだけ返す。
 * 検索・その他のサイト・同じサイト内・Referer なしは null。URL・ホスト名は返さない
 */
export function signupSrcFromReferer(referer: string | null | undefined): SignupSrc | null {
  const { source } = landingSource(new URL("https://kokohima.app/"), referer);
  return parseSignupSrc(source);
}

/** Cookie の見出し（`Set-Cookie` の値）。Worker の紹介のページの応答で付ける */
export const signupSrcSetCookie = (src: SignupSrc) =>
  `__Host-${SIGNUP_SRC_COOKIE}=${src}; Path=/; Max-Age=${SIGNUP_SRC_COOKIE_MAX_AGE}; HttpOnly; Secure; SameSite=Lax`;

/** ログインの画面のパス（SPA の /login） */
const LOGIN_PATH = "/login";

/**
 * 紹介のページのログインのリンク（`/login`・`/login?…`）に、来た元を `src` として足す（ほかのリンクはそのまま返す）。
 * アプリ内ブラウザ（YouTube・X・TikTok など）から外のブラウザで開き直すと Cookie は引き継がれないが、URL は引き継がれるので、
 * ログインの画面の URL にも来た元を載せておく（Issue #409。docs/specs/T-92-signup-src-first-friend.md 決めたこと2）
 */
export function loginHrefWithSignupSrc(href: string, src: SignupSrc): string {
  if (href !== LOGIN_PATH && !href.startsWith(`${LOGIN_PATH}?`)) return href;
  const url = new URL(href, "https://kokohima.invalid");
  url.searchParams.set("src", src);
  return `${url.pathname}${url.search}`;
}

/** 要求の Cookie の見出しから、今の来た元の Cookie の値を読む（決めた種類のときだけ。ほかは null） */
export function signupSrcFromCookieHeader(header: string | null): SignupSrc | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === `__Host-${SIGNUP_SRC_COOKIE}`) return parseSignupSrc(part.slice(eq + 1).trim());
  }
  return null;
}
