import type { NotificationDto } from "@kokohima/shared";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError, apiSend } from "../api/client";
import { keys } from "../api/keys";
import { notificationsQuery } from "../notifications/queries";
import { linkOf, textOf } from "../notifications/text";
import { notificationWhen } from "../notifications/when";
import { Button, SendButton } from "../ui/Button";
import { Collapse } from "../ui/Collapse";
import { EmptyState, LoadError, Loading } from "../ui/feedback";
import { useFocusAfterAction } from "../ui/focus";
import { BellIcon, SubScreen } from "../ui/Navigation";
import { NotificationRow } from "../ui/NotificationRow";
import { useResultBand } from "../ui/ResultBand";

// お知らせ一覧（docs/specs/T-07-notification.md「お知らせ一覧」、キャンバス「18 お知らせ」）。断り・キャンセルも同じ静かな見た目で出す
// ヘッダーの鐘から開く。左上の「戻る」で、開いた画面（なければ「みんな」）へ戻る
// 行に予定の日付と届いた時刻を出し、21件め以降は「もっと見る」で読む（docs/specs/T-115-wording.md「1.」）

/** 友達追加のお知らせの「この人に見せない」（F-08）。できたらボタンを縮めて消し、結果の帯に出す（docs/specs/T-56-motion.md「M-09」） */
function HideFromFriend({ friendId }: { friendId: string }) {
  const queryClient = useQueryClient();
  const showBand = useResultBand();
  const [state, setState] = useState<"idle" | "done" | "gone" | "failed">("idle");
  // 押したボタンが縮んで消えたら、その行のリンクへフォーカスを移す（docs/specs/T-47-a11y.md「5.」）。行のリンクは押したときに覚え、1回だけ予約する
  const focusAfter = useFocusAfterAction();
  const hide = useMutation({
    mutationFn: () => apiSend("PATCH", `/api/v1/friends/${encodeURIComponent(friendId)}`, { sharesMyAvailability: false }),
    onSuccess: () => {
      setState("done");
      showBand({ text: "見せないにしました" });
    },
    // 友達でなくなっていれば（404）、ボタンを消す
    onError: (err) => setState(err instanceof ApiError && err.status === 404 ? "gone" : "failed"),
    onSettled: () => queryClient.invalidateQueries({ queryKey: keys.friends.all() }),
  });
  if (state === "gone") return null;
  return (
    <Collapse show={state !== "done"}>
      <div className="flex flex-col gap-1">
        <SendButton size="s" className="self-start" pending={hide.isPending}
          onClick={(e) => {
            focusAfter(e.currentTarget, e.currentTarget.closest("li")?.querySelector<HTMLElement>("a[href]"));
            hide.mutate();
          }}
        >
          この人に見せない
        </SendButton>
        {state === "failed" && (
          <p role="status" className="text-s text-ink-muted">
            変更できませんでした。もう一度お試しください
          </p>
        )}
      </div>
    </Collapse>
  );
}

function Item({ n, now }: { n: NotificationDto; now: number }) {
  return (
    <NotificationRow
      to={linkOf(n)}
      text={textOf(n)}
      when={notificationWhen(n, now)}
      unread={n.readAt === null}
      avatarName={n.actor?.displayName ?? null}
      avatarUrl={n.actor?.avatarUrl ?? null}
    >
      {n.kind === "friend_added" && n.subjectId && <HideFromFriend friendId={n.subjectId} />}
    </NotificationRow>
  );
}

export function NotificationsPage() {
  const queryClient = useQueryClient();
  const notifications = useInfiniteQuery(notificationsQuery());
  const items = useMemo(() => notifications.data?.pages.flatMap((p) => p.items) ?? [], [notifications.data]);
  const newest = items[0]?.id;
  // 「3分前」の基準は開いたときの時刻（描画のたびに時計を読まない）
  const [openedAt] = useState(() => Date.now());
  const marked = useRef<string | null>(null);

  const { mutate: markRead } = useMutation({
    mutationFn: (upTo: string) => apiSend("POST", "/api/v1/notifications/read", { upTo }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.notifications.unread() }),
  });

  // 一覧を開いたら、見えているいちばん新しいお知らせまでを既読にする
  useEffect(() => {
    if (!newest || marked.current === newest) return;
    marked.current = newest;
    markRead(newest);
  }, [newest, markRead]);

  return (
    <SubScreen title="お知らせ" back="/">
      {notifications.isPending && <Loading variant="list" />}
      {notifications.isError && !notifications.data && (
        <LoadError text="読み込めませんでした。通信状態を確認して、もう一度お試しください" retry={() => void notifications.refetch()} />
      )}
      {notifications.data && items.length === 0 && (
        <EmptyState title="お知らせはありません" description="誘いや返事が届くと、ここに出ます" icon={<BellIcon size={56} />} />
      )}
      {items.length > 0 && (
        <ul className="kh-fade -mx-4 flex flex-col border-t border-line">
          {items.map((n) => (
            <Item key={n.id} n={n} now={openedAt} />
          ))}
        </ul>
      )}
      {notifications.hasNextPage && (
        <Button className="self-center" onClick={() => void notifications.fetchNextPage()} disabled={notifications.isFetchingNextPage}>
          もっと見る
        </Button>
      )}
      {notifications.isFetchNextPageError && (
        <p role="status" className="text-s text-ink-muted">
          続きを読み込めませんでした。もう一度お試しください
        </p>
      )}
    </SubScreen>
  );
}
