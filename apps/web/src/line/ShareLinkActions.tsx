import type { Ref } from "react";
import { Button, buttonClass } from "../ui/Button";
import { Note } from "../ui/feedback";
import { INVITE_SHARE_LEAD, lineShareHref, lineTextShareHref } from "./line";

// 作ったリンクの「共有する」と「LINEで送る」（docs/specs/T-28-line-share.md）。招待リンク（T-02）と誘いのリンク（T-37）で共通。
// 決まった予定（docs/specs/T-116-meetup-share-line.md）は、リンクの代わりに文だけ（日時とエリア）を送る。
// LINEのAPIは呼ばず、共有のURLを開くだけ。リンクには外のブラウザで開くよう openExternalBrowser=1 を付ける

/**
 * Web Share API（インスタの DM などへも送れる）。本文は「LINEで送る」と同じ固定の文（docs/specs/T-94-invite-share-preview.md 決めたこと4）。
 * 使えなければ URL だけを写す
 */
export async function shareLink(url: string, lead: string) {
  if (navigator.share) await navigator.share({ text: lead, url }).catch(() => undefined);
  else await navigator.clipboard?.writeText(url).catch(() => undefined);
}

/** 文だけを共有する（決まった予定。docs/specs/T-116-meetup-share-line.md）。Web Share API が使えなければ文を写す */
async function shareText(text: string) {
  if (navigator.share) await navigator.share({ text }).catch(() => undefined);
  else await navigator.clipboard?.writeText(text).catch(() => undefined);
}

/**
 * lead は「共有する」「LINEで送る」の本文の固定の文（名前・日時・ひとことは入れない）。省くと招待リンクの文。
 * note はボタンの下の1行（使える期間・人数など。docs/specs/T-94-invite-share-preview.md 決めたこと7・8）。
 * onSent は「共有する」「LINEで送る」を押したあとに呼ぶ（招待リンクのシートが、お知らせを受け取るかを聞く。docs/specs/T-97-notify-inviter.md）。
 * shareRef は「共有する」のボタン。リンクを作ったボタンが消えたら、ここへフォーカスを移す（docs/specs/T-47-a11y.md「5.」の表）
 */
type LinkProps = {
  url: string;
  lead?: string;
  note: string;
  shareRef?: Ref<HTMLButtonElement>;
  onSent?: () => void;
};

type TextProps = {
  /** 送る文。URL を付けない（T-116「2.」） */
  text: string;
  /** 「LINEで送る」のボタンの文言（「予定をLINEで送る」） */
  lineLabel: string;
};

export function ShareLinkActions(props: LinkProps | TextProps) {
  if ("text" in props) {
    // 画面の主の操作ではないので、LINE を副ボタン、「共有する」を文字だけにする。URL がないので注意書きは出さない
    return (
      <>
        <a className={buttonClass("secondary")} href={lineTextShareHref(props.text)} target="_blank" rel="noopener noreferrer">
          {props.lineLabel}
        </a>
        <Button variant="ghost" onClick={() => void shareText(props.text)}>
          共有する
        </Button>
      </>
    );
  }
  const { url, lead = INVITE_SHARE_LEAD, note, shareRef, onSent } = props;
  return (
    <>
      <Button ref={shareRef} variant="primary" onClick={() => void shareLink(url, lead).then(() => onSent?.())}>
        共有する
      </Button>
      <a className={buttonClass("secondary")} href={lineShareHref(url, lead)} target="_blank" rel="noopener noreferrer" onClick={() => onSent?.()}>
        LINEで送る
      </a>
      <Note>{note}</Note>
    </>
  );
}
