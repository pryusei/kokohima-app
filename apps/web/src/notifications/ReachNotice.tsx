import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { meQuery } from "../account/me";
import { isAppShell } from "../native/shell";
import { Collapse, useAppear } from "../ui/Collapse";
import { screenHeading, useFocusAfterAction } from "../ui/focus";
import { Link } from "../ui/Link";
import { useResultBand } from "../ui/ResultBand";
import { enablePush, pushEnabled, pushSupported } from "./push";
import { isReachNoticeSnoozed, markReachNoticeDismissed } from "./reachNoticeDismissed";

// 知らせが届かない端末の1行（docs/specs/T-103-notify-reach-notice.md）。
// この端末にプッシュの購読がなく、メールも届かない人にだけ、「みんな」の上に出す。閉じたら30日出さない。
// 赤やエラー色は使わない（静かな状態。オフラインの帯と同じ地）

const TEXT = "この端末には、誘いの知らせが届きません";
const DENIED = "通知が許可されていません。端末の設定で許可すると受け取れます";
const FAILED = "受け取れるようにできませんでした。設定の通知からお試しください";

/** iOS のアプリでは Web Push を使わないので出さない（docs/specs/T-72-ios-app.md「3.」。アプリの通知は T-74） */
export function ReachNotice() {
  if (isAppShell()) return null;
  return <WebReachNotice />;
}

/** この端末がプッシュを受け取る状態か。確かめ終わるまでは null（出さない） */
function usePushOn() {
  const supported = pushSupported();
  const [on, setOn] = useState<boolean | null>(supported ? null : false);
  useEffect(() => {
    if (!supported) return;
    let cancelled = false;
    void pushEnabled()
      .catch(() => false)
      .then((v) => {
        if (!cancelled) setOn(v);
      });
    return () => {
      cancelled = true;
    };
  }, [supported]);
  return [on, setOn, supported] as const;
}

function WebReachNotice() {
  // 名前の画面（NameGate）が読んだ /me をそのまま使う。読めなかったときは出さない（ここから読み直しを重ねない）
  const me = useQuery({ ...meQuery(), retry: false, retryOnMount: false, refetchOnMount: false });
  const [pushOn, setPushOn, supported] = usePushOn();
  const [snoozed, setSnoozed] = useState(() => isReachNoticeSnoozed(Date.now()));
  const [message, setMessage] = useState<string | null>(null);
  const showBand = useResultBand();
  const armFocus = useFocusAfterAction(screenHeading);

  // 許可を求めるのは、利用者が押した操作の中だけ（T-07）
  const enable = useMutation({
    mutationFn: enablePush,
    onMutate: () => setMessage(null),
    onSuccess: (now) => {
      if (now) {
        setPushOn(true);
        showBand({ text: "この端末で受け取ります" });
      } else setMessage(DENIED);
    },
    onError: () => setMessage(FAILED),
  });

  const wanted = me.data?.receivesEmail === false && pushOn === false && !snoozed;
  const [mounted, setMounted] = useState(wanted);
  if (wanted && !mounted) setMounted(true);
  const appeared = useAppear(mounted);
  if (!mounted) return null;

  const dismiss = (button: HTMLElement) => {
    armFocus(button);
    markReachNoticeDismissed(Date.now());
    setSnoozed(true);
  };

  return (
    // 親の main の gap（16px）を中の下の余白に持ち、入れ物の負の余白で打ち消す（出し入れで下の中身が gap の分だけ跳ねない。OfflineBanner と同じ）
    <Collapse show={wanted && appeared} onHidden={() => setMounted(false)} className="-mb-4">
      <div className="pb-4">
        <section aria-label="知らせの届き方" className="flex flex-col gap-1 rounded-m bg-surface-sunken py-1 pr-1 pl-4">
          <div className="flex items-center gap-1">
            <p className="min-w-0 flex-1 py-2 text-s">{TEXT}</p>
            {supported ? (
              <button
                type="button"
                className="inline-flex min-h-11 shrink-0 items-center px-2 text-s font-bold text-ink underline aria-disabled:text-ink-muted"
                aria-disabled={enable.isPending || undefined}
                onClick={(e) => {
                  // 許可の画面を待つあいだに重ねて押しても、もう一度は求めない（押せないようにはせず、フォーカスを残す）
                  if (enable.isPending) return;
                  armFocus(e.currentTarget);
                  enable.mutate();
                }}
              >
                受け取る<span aria-hidden="true"> ›</span>
              </button>
            ) : (
              // 通知の仕組みがないブラウザ（iPhone の Safari でホーム画面に追加していない、など）：ホーム画面に追加する案内へ（T-25）
              <Link to="/settings/install" className="inline-flex min-h-11 shrink-0 items-center px-2 text-s font-bold text-ink underline">
                受け取る<span aria-hidden="true"> ›</span>
              </Link>
            )}
            <button
              type="button"
              aria-label="この案内を閉じる"
              className="grid size-11 shrink-0 place-items-center rounded-full text-ink-muted"
              onClick={(e) => dismiss(e.currentTarget)}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
          {message && (
            <p role="status" className="pr-3 pb-2 text-s text-ink-muted">
              {message}
            </p>
          )}
        </section>
      </div>
    </Collapse>
  );
}
