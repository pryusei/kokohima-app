import type { Ref } from "react";
import { Button, buttonClass } from "../ui/Button";
import { Note } from "../ui/feedback";
import { lineShareHref, lineTextShareHref } from "./line";

// 作ったリンクの「共有する」と「LINEで送る」（docs/specs/T-28-line-share.md）。招待リンク（T-02）と誘いのリンク（T-37）で共通。
// 決まった予定（docs/specs/T-116-meetup-share-line.md）は、リンクの代わりに文だけ（日時とエリア）を送る。
// LINEのAPIは呼ばず、共有のURLを開くだけ。リンクには外のブラウザで開くよう openExternalBrowser=1 を付ける

type ShareData = { url: string } | { text: string };

async function share(data: ShareData) {
  // Web Share API（インスタの DM などへも送れる）。使えなければ URL（文だけのときは文）を写す
  if (navigator.share) await navigator.share(data).catch(() => undefined);
  else await navigator.clipboard?.writeText("url" in data ? data.url : data.text).catch(() => undefined);
}

type LinkProps = {
  url: string;
  /** 「LINEで送る」の本文の固定の文（lineShareHref の lead。名前・日時・ひとことは入れない） */
  lead?: string;
  /** 「共有する」のボタン。リンクを作ったボタンが消えたら、ここへフォーカスを移す（docs/specs/T-47-a11y.md「5.」の表） */
  shareRef?: Ref<HTMLButtonElement>;
};

type TextProps = {
  /** 送る文。URL を付けない（T-116「2.」） */
  text: string;
  /** 「LINEで送る」のボタンの文言（「予定をLINEで送る」） */
  lineLabel: string;
};

export function ShareLinkActions(props: LinkProps | TextProps) {
  if ("text" in props) {
    // 画面の主の操作ではないので、LINE を副ボタン、「共有する」を文字だけにする。URL がないので「この画面でしか表示できません」は出さない
    return (
      <>
        <a className={buttonClass("secondary")} href={lineTextShareHref(props.text)} target="_blank" rel="noopener noreferrer">
          {props.lineLabel}
        </a>
        <Button variant="ghost" onClick={() => void share({ text: props.text })}>
          共有する
        </Button>
      </>
    );
  }
  const { url, lead, shareRef } = props;
  return (
    <>
      <Button ref={shareRef} variant="primary" onClick={() => void share({ url })}>
        共有する
      </Button>
      <a className={buttonClass("secondary")} href={lineShareHref(url, lead)} target="_blank" rel="noopener noreferrer">
        LINEで送る
      </a>
      <Note>このURLはこの画面でしか表示できません。今のうちに友達に送ってください。</Note>
    </>
  );
}
