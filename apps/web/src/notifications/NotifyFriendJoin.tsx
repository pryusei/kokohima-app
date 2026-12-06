import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { isAppShell } from "../native/shell";
import { Button, SendButton } from "../ui/Button";
import { Note } from "../ui/feedback";
import { sheetHeading, useFocusAfterAction } from "../ui/focus";
import { enablePush, pushEnabled, pushSupported } from "./push";

// 招待リンクを送った直後に、友達が来たらお知らせを受け取るかを聞く（docs/specs/T-97-notify-inviter.md）。
// 許可はボタンを押した操作の中で求める（T-07）。断っても何も変わらない。iOS のアプリでは出さない（T-72「3.」。アプリの通知は T-74）

/** 受け取る状態になったとき・すでに受け取っているときの1行 */
export const NOTIFY_ON = "友達が来たら、この端末にお知らせします";

export function NotifyFriendJoin() {
  if (isAppShell()) return null;
  if (!pushSupported()) {
    // iOS でホーム画面に追加していないなど。プッシュは出せないので、お知らせ一覧に出ることだけ伝える
    return <Note>友達が来ると、次にここ暇を開いたときに「お知らせ」に出ます。</Note>;
  }
  return <AskPush />;
}

function AskPush() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // 押したボタンが消えたら、フォーカスを移す（docs/specs/T-47-a11y.md「5.」の表）。受け取る状態になったら出てきた1行、「今はしない」ならシートの見出し
  const onLine = useRef<HTMLParagraphElement>(null);
  const focusAfter = useFocusAfterAction(sheetHeading);

  useEffect(() => {
    let cancelled = false;
    void pushEnabled()
      .catch(() => false)
      .then((v) => {
        if (!cancelled) setEnabled(v);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const enable = useMutation({
    mutationFn: enablePush,
    onMutate: () => setMessage(null),
    onSuccess: (now) => {
      setEnabled(now);
      if (!now) setMessage("通知が許可されていません。端末の設定で許可すると受け取れます");
    },
    onError: () => setMessage("受け取れるようにできませんでした。設定の通知からお試しください。"),
  });

  if (enabled === null || dismissed) return null;
  if (enabled) {
    return (
      <p ref={onLine} tabIndex={-1} role="status" className="text-s text-ink-muted">
        {NOTIFY_ON}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-4">
      <p className="font-bold">友達がこのリンクから入ると、ここ暇で友達になります</p>
      <SendButton variant="secondary" block pending={enable.isPending} onClick={(e) => {
          focusAfter(e.currentTarget, () => onLine.current);
          enable.mutate();
        }}
      >
        友達が来たらお知らせする
      </SendButton>
      <Button variant="ghost" className="self-center" onClick={(e) => {
          focusAfter(e.currentTarget);
          setDismissed(true);
        }}
      >
        今はしない
      </Button>
      {message && (
        <p role="status" className="text-s text-ink-muted">
          {message}
        </p>
      )}
    </div>
  );
}
