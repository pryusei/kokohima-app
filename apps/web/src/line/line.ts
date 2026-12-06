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
 * 招待リンクを送るときの本文の固定の文（「LINEで送る」と「共有する」で同じ。docs/specs/T-94-invite-share-preview.md 決めたこと4）。
 * 受け取った人に、何のアプリで、何が見えないかが伝わる文にする。名前・ひとことは入れない
 */
export const INVITE_SHARE_LEAD = "暇な時間だけ見せ合えるアプリ入れてみた。予定の中身は見えないよ。ここから友達になれる↓";

/**
 * 「LINEで送る」の行き先。本文は固定の文とリンクだけ（名前・ひとことは入れない）。
 * 文は招待リンクなら INVITE_SHARE_LEAD、グループのリンクなら RING_SHARE_LEAD、誘いのリンクなら「ここどう？」（docs/specs/T-94-invite-share-preview.md 決めたこと4〜6）
 */
export function lineShareHref(inviteUrl: string, lead = INVITE_SHARE_LEAD): string {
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
