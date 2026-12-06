import { meetupSchema, type Meetup } from "@kokohima/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { ApiError, apiSend } from "../api/client";
import { signatureOf, useIdempotencyKey } from "../api/idempotency";
import { keys } from "../api/keys";
import { MeetupCalendarActions } from "../calendar/MeetupCalendarActions";
import { formatRange } from "../invitations/format";
import { MeetMoment, useMeetMoment } from "../invitations/MeetMoment";
import { meetupQuery } from "../invitations/queries";
import { meetupShareText } from "../invitations/meetupShareText";
import { ShareLinkActions } from "../line/ShareLinkActions";
import { nameOfProfile } from "../account/me";
import { Avatar } from "../ui/Avatar";
import { Badge } from "../ui/Badge";
import { SheetScreen } from "../ui/BottomSheet";
import { SendButton } from "../ui/Button";
import { FadeIn, LoadError, Loading, Note } from "../ui/feedback";
import { LinkCard } from "../ui/LinkCard";
import { useDeferredSend } from "../ui/deferredSend";
import { useResultBand } from "../ui/ResultBand";

// 決まった予定（docs/specs/T-04-direct-invite.md「画面」、キャンバス「15 決まった予定」）。
// 「やっぱり難しい」は確認を出さず、結果の帯に「取り消す」を5秒出してから送る（docs/specs/T-106-undo-decline.md）
// 後ろに誘いタブを出したシートで開く（docs/specs/T-11-design.md「画面のつながり」）

/** Google カレンダーの連携から戻ってきたときの結果（docs/specs/T-57-meetup-google-calendar.md「5.」。文言は T-59「振る舞い 3.」） */
const CALENDAR_RESULT_TEXT: Record<string, string> = {
  connected: "連携しました",
  failed: "連携できませんでした。もう一度お試しください",
};

export function MeetupDetailPage({ meetupId, search = "" }: { meetupId: string; search?: string }) {
  const queryClient = useQueryClient();
  const meetup = useQuery(meetupQuery(meetupId));
  const [failed, setFailed] = useState(false);
  // 成立を知って最初に開いた1回だけ、時間の欄の代わりに成立の演出を出す（docs/specs/T-43-meet-moment.md）
  const moment = useMeetMoment(meetupId);
  // 表示した時点の時刻で判定する（描画のたびに時計を読まない）
  const [openedAt] = useState(() => Date.now());
  const key = keys.meetups.detail(meetupId);

  // 連携の結果（?calendar=）は結果の帯に出す（T-56 M-09）。同じ結果は開いている間に1回だけ。連携の状態は読み直す
  const calendarResult = new URLSearchParams(search).get("calendar");
  const showBand = useResultBand();
  const shownResult = useRef<string | null>(null);
  useEffect(() => {
    const text = calendarResult ? CALENDAR_RESULT_TEXT[calendarResult] : undefined;
    if (!text || shownResult.current === calendarResult) return;
    shownResult.current = calendarResult;
    showBand({ text });
    void queryClient.invalidateQueries({ queryKey: keys.calendar.connections() });
  }, [calendarResult, showBand, queryClient]);

  const idempotency = useIdempotencyKey();
  const cancelPath = `/api/v1/meetups/${encodeURIComponent(meetupId)}/cancel`;
  // 押した時点の予定（previous）と、押した時に作ったキー（5秒後の送信と、5xx のあとの送り直しで同じものを使う）を受け取って送る
  const cancel = useMutation({
    mutationFn: ({ idempotencyKey }: { previous: Meetup | undefined; idempotencyKey: string }) =>
      apiSend("POST", cancelPath, undefined, meetupSchema, { idempotencyKey, keepalive: true }),
    onMutate: async () => {
      setFailed(false);
      await queryClient.cancelQueries({ queryKey: key });
      queryClient.setQueryData<Meetup>(key, (m) => m && { ...m, status: "cancelled" });
    },
    onError: (_e, { previous }) => {
      if (previous) queryClient.setQueryData(key, previous);
      setFailed(true);
    },
    onSettled: async (_data, error) => {
      idempotency.settle(error);
      await queryClient.invalidateQueries({ queryKey: keys.meetups.all() });
      await queryClient.invalidateQueries({ queryKey: keys.invites.all() });
    },
  });

  // 押したらすぐ「やっぱり難しくなりました」の見た目にし（楽観的更新）、送るのは帯が終わってから。「取り消す」なら押す前に戻す
  const deferSend = useDeferredSend();
  const pressCancel = () => {
    setFailed(false);
    const idempotencyKey = idempotency.keyFor(signatureOf(cancelPath, undefined));
    void queryClient.cancelQueries({ queryKey: key });
    const previous = queryClient.getQueryData<Meetup>(key);
    queryClient.setQueryData<Meetup>(key, (m) => m && { ...m, status: "cancelled" });
    deferSend({
      text: "やっぱり難しいにしました",
      send: () => cancel.mutate({ previous, idempotencyKey }),
      undo: () => {
        if (previous) queryClient.setQueryData(key, previous);
      },
    });
  };

  if (meetup.error instanceof ApiError && meetup.error.status === 404) {
    return (
      <SheetScreen docTitle="決まった予定" title="決まった予定" label="決まった予定" parent="/invites">
        <p role="status">この予定は見つかりませんでした。</p>
      </SheetScreen>
    );
  }
  const m = meetup.data;
  // 開始後はキャンセルできないので、ボタンを出さない（決定事項4）
  const cancellable = m?.status === "confirmed" && Date.parse(m.startsAt) > openedAt;
  const cancelled = m?.status === "cancelled";
  // 成立中でまだ終わっていない予定。次にすることの案内（docs/specs/T-67-first-time-copy.md「4.」）と、LINE で送る（「カレンダーに追加」と同じ条件。docs/specs/T-116-meetup-share-line.md「1.」）はこのときだけ出す
  const upcoming = m?.status === "confirmed" && Date.parse(m.endsAt) > openedAt;

  return (
    <SheetScreen
      docTitle="決まった予定"
      label="決まった予定"
      parent="/invites"
      title={
        // 状態のバッジは見出しの下の行に置く（横に並べると「やっぱり難しくなりました」で見出しが2行に折れる。docs/specs/T-115-wording.md「5.」）
        <div className="flex flex-col items-start gap-1">
          <h2 tabIndex={-1} className="text-xl font-bold">決まった予定</h2>
          {m &&
            (cancelled ? (
              <Badge tone="quiet">やっぱり難しくなりました</Badge>
            ) : (
              // 成立の演出が流れるときだけ「ぽん」とする（docs/specs/T-56-motion.md「M-04」）
              <Badge tone="meet" pop={moment !== null}>
                決まった
              </Badge>
            ))}
        </div>
      }
    >
      {meetup.isPending && <Loading />}
      {meetup.isError && !(meetup.error instanceof ApiError && meetup.error.status === 404) && (
        <LoadError retry={() => void meetup.refetch()} />
      )}
      {m && (
        <FadeIn className="flex flex-col gap-4">
          {moment && !cancelled ? (
            <MeetMoment meetup={m} />
          ) : (
            <div className={`-mx-6 flex flex-col gap-1 px-6 py-4 ${cancelled ? "bg-quiet-bg" : "bg-meet-soft"}`}>
              <p className={`text-xl font-bold tabular-nums ${cancelled ? "text-quiet-ink" : "text-ink"}`}>{formatRange(m)}</p>
              {m.area && <p className={cancelled ? "text-quiet-ink" : "font-bold text-meet-ink"}>エリア：{m.area}</p>}
            </div>
          )}
          <div className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink-muted">参加する人</span>
            <ul className="flex flex-wrap gap-4">
              {m.participants.map((p) => (
                <li key={p.id} className="flex items-center gap-2">
                  <Avatar name={p.displayName} src={p.avatarUrl} size="s" />
                  {nameOfProfile(p)}
                </li>
              ))}
            </ul>
          </div>
          {upcoming && <Note>細かいことは、いつもの LINE などで決めてください</Note>}
          {m.message && <p className="whitespace-pre-wrap">{m.message}</p>}
          <LinkCard url={m.url} preview={m.linkPreview} />
          {upcoming && (
            <div className="flex flex-col gap-2">
              <ShareLinkActions text={meetupShareText(m)} lineLabel="予定をLINEで送る" />
            </div>
          )}
          <MeetupCalendarActions meetup={m} />
          {cancellable && (
            <>
              <SendButton variant="ghost" block onClick={pressCancel}>
                やっぱり難しい
              </SendButton>
              <Note>押すと、ほかの参加者にお知らせが届きます</Note>
            </>
          )}
          {failed && (
            <p role="status" className="text-s text-ink-muted">
              送れませんでした。もう一度お試しください
            </p>
          )}
        </FadeIn>
      )}
    </SheetScreen>
  );
}
