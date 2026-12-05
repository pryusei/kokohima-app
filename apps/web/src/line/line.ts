// LINEで送る・LINEのアプリ内ブラウザの見分け（docs/specs/T-28-line-share.md）
// LINEのAPIは呼ばない。共有は line.me の共有のURLを開くだけ

import { inAppBrowserOf } from "@kokohima/shared";
import { publicOrigin } from "../native/shell";

/** LINEのアプリ内ブラウザで開いたURLを、外のブラウザで開き直させるLINEの決まりのクエリ */
export const OPEN_EXTERNAL_BROWSER = "openExternalBrowser";

/** URL の `#` の前に `?openExternalBrowser=1` を足す。フラグメント（招待リンクのトークン）はそのまま */
export function withOpenExternalBrowser(url: string): string {
  // iOS のアプリでは公開のオリジンで解く（docs/specs/T-72-ios-app.md「3.」）
  const u = new URL(url, publicOrigin());
  u.searchParams.set(OPEN_EXTERNAL_BROWSER, "1");
  // 相対のURL（`/invite#t=…`）は相対のまま返す
  return /^https?:\/\//i.test(url) ? u.toString() : `${u.pathname}${u.search}${u.hash}`;
}

/**
 * 「LINEで送る」の行き先。本文は固定の文とリンクだけ（名前・ひとことは入れない）。
 * 文は招待リンクなら「ここ暇で友達になろう」、グループのリンクなら「ここ暇のグループに入ってね」（docs/specs/T-38-ring-link.md「振る舞い 8.」、T-68）
 */
export function lineShareHref(inviteUrl: string, lead = "ここ暇で友達になろう"): string {
  return lineTextShareHref(`${lead}\n${withOpenExternalBrowser(inviteUrl)}`);
}

/** 本文をそのまま渡す「LINEで送る」の行き先。決まった予定（docs/specs/T-116-meetup-share-line.md）は URL を付けず、文だけを送る */
export function lineTextShareHref(text: string): string {
  return `https://line.me/R/share?text=${encodeURIComponent(text)}`;
}

/**
 * LINEのアプリ内ブラウザか。UA に「 Line/」（前に空白、大文字小文字を区別）があるか。
 * T-25 の「UA で判定しない」の例外（T-28 決めたこと3）。外れても帯が出ない・余計に出るだけ。
 * 見分けは `inAppBrowserOf`（packages/shared。T-82）に任せる
 */
export function isLineInAppBrowser(userAgent: string = navigator.userAgent): boolean {
  return inAppBrowserOf(userAgent) === "line";
}
