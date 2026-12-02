import type { Ref } from "react";
import { Button, buttonClass } from "../ui/Button";
import { Note } from "../ui/feedback";
import { lineShareHref } from "./line";

// 作ったリンクの「共有する」と「LINEで送る」（docs/specs/T-28-line-share.md）。招待リンク（T-02）と誘いのリンク（T-37）で共通。
// LINEのAPIは呼ばず、共有のURLを開くだけ。外のブラウザで開くよう openExternalBrowser=1 を付ける

async function share(url: string) {
  // Web Share API（インスタの DM などへも送れる）。使えなければ URL を写す
  if (navigator.share) await navigator.share({ url }).catch(() => undefined);
  else await navigator.clipboard?.writeText(url).catch(() => undefined);
}

/**
 * lead は「LINEで送る」の本文の固定の文（lineShareHref の lead。名前・日時・ひとことは入れない）。
 * shareRef は「共有する」のボタン。リンクを作ったボタンが消えたら、ここへフォーカスを移す（docs/specs/T-47-a11y.md「5.」の表）
 */
export function ShareLinkActions({ url, lead, shareRef }: { url: string; lead?: string; shareRef?: Ref<HTMLButtonElement> }) {
  return (
    <>
      <Button ref={shareRef} variant="primary" onClick={() => void share(url)}>
        共有する
      </Button>
      <a className={buttonClass("secondary")} href={lineShareHref(url, lead)} target="_blank" rel="noopener noreferrer">
        LINEで送る
      </a>
      <Note>このURLはこの画面でしか表示できません。今のうちに友達に送ってください。</Note>
    </>
  );
}
