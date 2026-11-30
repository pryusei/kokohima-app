import { useEffect, useRef } from "react";
import { LoginButtons } from "../auth/LoginButtons";
import { isLineInAppBrowser } from "../line/line";
import { LineBrowserNotice } from "../line/LineBrowserNotice";

// ゲストページで、反応のボタンを押したあとに出すもの（docs/specs/T-80-guest-preview.md「2.」の4.）。
// 1行「〇〇するには、ログインしてください。」、LINE の中のブラウザの帯（トークンを読めたときだけ。T-28）、ログインのボタン（LINE が最初。T-32）。
// 出たら、フォーカスをこの1行に移す。押した反応は呼び出し側の画面のメモリにだけ持つ（ストレージに置かない）

export function GuestLoginPrompt({
  lead,
  returnTo,
  lineReopenHref,
}: {
  /** 「友達になるには、ログインしてください。」など */
  lead: string;
  returnTo: string;
  /** LINE の中で開き直す先（トークン入り）。トークンを読めなかったときは null（帯を出さない） */
  lineReopenHref: string | null;
}) {
  const leadRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    leadRef.current?.focus();
  }, []);
  return (
    <>
      <p ref={leadRef} tabIndex={-1} className="text-ink-muted">
        {lead}
      </p>
      {lineReopenHref && isLineInAppBrowser() && <LineBrowserNotice reopenHref={lineReopenHref} />}
      <LoginButtons returnTo={returnTo} />
    </>
  );
}
