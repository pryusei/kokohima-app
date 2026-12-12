import { directInviteSchema, type DirectInvite } from "@kokohima/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError, apiSend, isIdempotencyConflict } from "../api/client";
import { signatureOf, useIdempotencyKey } from "../api/idempotency";
import { keys } from "../api/keys";
import { formatDate, formatTime, localDateOf } from "../availability/format";
import { decideLabel, inviteTimes, KIND_LABELS, statusText, statusTone } from "../invitations/format";
import { counterRange, CounterTimeFields, useCounterTime } from "../invitations/CounterTimeFields";
import { MeetMoment, useMeetMoment } from "../invitations/MeetMoment";
import { inviteQuery } from "../invitations/queries";
import { EndedInviteNext } from "../invitations/EndedInviteNext";
import { MeetupCalendarActions } from "../calendar/MeetupCalendarActions";
import { honorificOf, nameOfProfile } from "../account/me";
import { Avatar } from "../ui/Avatar";
import { Badge } from "../ui/Badge";
import { SheetScreen } from "../ui/BottomSheet";
import { Button, ButtonLink, SendButton } from "../ui/Button";
import { Collapse } from "../ui/Collapse";
import { FadeIn, LoadError, Loading, Note } from "../ui/feedback";
import { sheetHeading, useFocusAfterAction } from "../ui/focus";
import { ResponseButtons } from "../ui/HeadCount";
import { LinkCard } from "../ui/LinkCard";
import { useDeferredSend } from "../ui/deferredSend";
import { MoreButton, usePersonActionsToggle } from "../safety/MoreButton";
import { PersonActions } from "../safety/PersonActions";

// 誘いの詳細と返答（docs/specs/T-04-direct-invite.md「画面」、キャンバス「12 受信した誘い」「12 この時間なら」「13 送信した誘い」）
// 後ろに誘いタブを出したシートで開く（docs/specs/T-11-design.md「画面のつながり」）

type Action =
  | { path: "responses"; body: { response: "accept" } | { response: "decline" } | { response: "counter"; startsAt: string; endsAt: string } }
  | { path: "decide"; body: { decision: "accept" | "skip" } };

/** 送るもの。previous は押した時点の誘い（失敗したら戻す先）、idempotencyKey は押した時に作ったキー */
type Send = { action: Action; previous?: DirectInvite; idempotencyKey: string; keepalive?: boolean };

/**
 * 確認を出さず、結果の帯に「取り消す」を5秒出してから送る断り（docs/specs/T-106-undo-decline.md）。帯の一文。
 * 「行く」「別の時間なら」「決める」はすぐ送る
 */
const DEFERRED_TEXT = { decline: "今回は難しいにしました", skip: "見送りにしました" } as const;

const pathOf = (inviteId: string, action: Action) => `/api/v1/direct-invites/${encodeURIComponent(inviteId)}/${action.path}`;

/** 押したらすぐに表示する状態（楽観的更新）。成立の予定のIDなどはサーバーの応答で埋める */
function optimisticStatus(action: Action): DirectInvite["status"] {
  if (action.path === "decide") return action.body.decision === "accept" ? "confirmed" : "skipped";
  if (action.body.response === "accept") return "confirmed";
  return action.body.response === "decline" ? "declined" : "counter_proposed";
}

/** 受け取った誘いの種類の説明（docs/specs/T-67-first-time-copy.md「6.」） */
const KIND_NOTES: Record<DirectInvite["kind"], string> = {
  asobo: "あなたのここ暇の時間です",
  kokodou: "ここ暇の外の時間です",
};

/** onSubmit の from：送ったときにフォーカスのあった、フォームの中の要素（なければフォーム） */
function CounterForm({ invite, onSubmit }: { invite: DirectInvite; onSubmit: (startsAt: string, endsAt: string, from: HTMLElement) => void }) {
  const [time, setTime] = useCounterTime(invite);
  // 元と同じ日時は返せない（サーバーも断る）。同じあいだは押せなくし、案内を出す（docs/specs/T-66-invites-and-form.md「7.」）
  const unchanged =
    time.date === localDateOf(invite.startsAt) && time.start === formatTime(invite.startsAt) && time.end === formatTime(invite.endsAt);
  return (
    <form
      className="flex flex-col gap-3 rounded-l bg-lamp-soft p-4"
      onSubmit={(e) => {
        e.preventDefault();
        const range = counterRange(time);
        const form = e.currentTarget;
        const active = document.activeElement;
        onSubmit(range.startsAt, range.endsAt, active instanceof HTMLElement && form.contains(active) ? active : form);
      }}
    >
      <p className="font-bold">別の時間を返す</p>
      <CounterTimeFields value={time} onChange={setTime} />
      {unchanged && <p className="text-s text-ink-muted">時間を変えると返せます</p>}
      <SendButton type="submit" variant="primary" disabled={unchanged}>
        この時間で返す
      </SendButton>
    </form>
  );
}

export function InviteDetailPage({ inviteId }: { inviteId: string }) {
  const queryClient = useQueryClient();
  const invite = useQuery(inviteQuery(inviteId));
  const [failed, setFailed] = useState<string | null>(null);
  const [countering, setCountering] = useState(false);
  // 自分の操作（「行く」・「決める」）で成立に変わったか。バッジの「ぽん」はこのときだけ（取り直しで相手の操作により変わったときは動かさない。M-04）
  const [metByMe, setMetByMe] = useState(false);
  // 届いた誘いの「…」（相手への操作。docs/specs/T-33-block-report.md「振る舞い 1.」）
  const { acting, open: openActions, close: closeActions, moreRef } = usePersonActionsToggle();
  const key = keys.invites.detail(inviteId);
  // 成立した（行く・決める）あと、または成立を知って最初に開いた1回だけ、成立の演出を出す（docs/specs/T-43-meet-moment.md）。
  // 予定の ID はサーバーの応答で入るので、楽観的更新の間は流さない
  const moment = useMeetMoment(invite.data?.status === "confirmed" ? invite.data.meetupId : null);
  // 返事・決めのあと、押したボタンが消えて（縮んで inert になって）フォーカスが外れたら、シートの見出しへ移す（docs/specs/T-47-a11y.md「5.」）。
  // 押したときに1回だけ予約する（そのあとの読み直しではフォーカスを動かさない）
  const focusAfter = useFocusAfterAction(sheetHeading);

  // 返答・決定は押したらすぐ表示を変え、失敗したら戻して静かな文言を出す。409 なら最新の状態を読み直す
  const idempotency = useIdempotencyKey();
  const act = useMutation({
    mutationFn: ({ action, idempotencyKey, keepalive }: Send) =>
      apiSend("POST", pathOf(inviteId, action), action.body, directInviteSchema, { idempotencyKey, keepalive }),
    onMutate: async ({ action, previous: pressed }) => {
      setFailed(null);
      setCountering(false);
      await queryClient.cancelQueries({ queryKey: key });
      // 5秒待ってから送る断りは、押した時点の誘いに戻す（今のキャッシュは、もう断った見た目）
      const previous = pressed ?? queryClient.getQueryData<DirectInvite>(key);
      const status = optimisticStatus(action);
      if (status === "confirmed") setMetByMe(true);
      queryClient.setQueryData<DirectInvite>(key, (d) => d && { ...d, status });
      return { previous };
    },
    onError: (error, _action, context) => {
      // 送れなかったら元のバッジに戻す（戻るのは動かさない）。返答のボタン群は Collapse で元の場所に開いて戻る
      setMetByMe(false);
      if (context?.previous) queryClient.setQueryData(key, context.previous);
      setFailed(
        error instanceof ApiError && error.status === 409 && !isIdempotencyConflict(error)
          ? "この誘いはもう返事ができません。最新の状態を表示しました"
          : "送れませんでした。もう一度お試しください",
      );
    },
    onSuccess: (updated) => {
      if (updated) queryClient.setQueryData(key, updated);
    },
    onSettled: async (_data, error) => {
      idempotency.settle(error);
      await queryClient.invalidateQueries({ queryKey: keys.invites.all() });
      await queryClient.invalidateQueries({ queryKey: keys.meetups.all() });
    },
  });

  const send = (action: Action) =>
    act.mutate({ action, idempotencyKey: idempotency.keyFor(signatureOf(pathOf(inviteId, action), action.body)) });

  // 「今回は難しい」「見送る」：押したらすぐ断った見た目にし（楽観的更新）、送るのは帯が終わってから。「取り消す」なら押す前に戻す
  const deferSend = useDeferredSend();
  const sendLater = (action: Action, text: string) => {
    setFailed(null);
    setCountering(false);
    const idempotencyKey = idempotency.keyFor(signatureOf(pathOf(inviteId, action), action.body));
    void queryClient.cancelQueries({ queryKey: key });
    const previous = queryClient.getQueryData<DirectInvite>(key);
    queryClient.setQueryData<DirectInvite>(key, (d) => d && { ...d, status: optimisticStatus(action) });
    deferSend({
      text,
      send: () => act.mutate({ action, previous, idempotencyKey, keepalive: true }),
      undo: () => {
        if (previous) queryClient.setQueryData(key, previous);
      },
    });
  };

  if (invite.error instanceof ApiError && invite.error.status === 404) {
    return (
      <SheetScreen docTitle="誘い" title="誘い" label="誘い" parent="/invites">
        <p role="status">この誘いは見つかりませんでした。</p>
      </SheetScreen>
    );
  }
  const d = invite.data;
  const name = d ? nameOfProfile(d.counterpart) : "";
  const named = d ? honorificOf(d.counterpart) : "";
  const times = d ? inviteTimes(d) : null;

  return (
    <SheetScreen
      docTitle="誘い"
      label={d ? `${named}${d.direction === "received" ? "からの誘い" : "への誘い"}` : "誘い"}
      parent="/invites"
      title={
        d ? (
          <div className="flex items-center gap-3">
            <Avatar name={d.counterpart.displayName} src={d.counterpart.avatarUrl} />
            <div className="flex min-w-0 flex-1 flex-col">
              <h2 tabIndex={-1} className="truncate text-l font-bold">{d.direction === "received" ? name : `${named}へ`}</h2>
              {/* バッジは種類の文字の横（1行めに置くと、名前が数文字で切れる。入らなければ種類の文字の下へ折り返す。docs/specs/T-56-motion.md「V-1」） */}
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="min-w-0 truncate text-s text-ink-muted">{KIND_LABELS[d.kind]}</span>
                <Badge tone={statusTone(d.status)} pop={metByMe || moment !== null}>
                  {statusText(d)}
                </Badge>
              </span>
            </div>
            {d.direction === "received" && !d.counterpart.withdrawn && !acting && (
              <MoreButton ref={moreRef} name={name} onClick={openActions} />
            )}
          </div>
        ) : (
          <h2 tabIndex={-1} className="text-xl font-bold">誘い</h2>
        )
      }
    >
      {acting && d && (
        <PersonActions
          person={{ id: d.counterpart.id, name }}
          subject={{ type: "direct_invite", id: d.id }}
          onBack={closeActions}
          onDone={closeActions}
        />
      )}
      {invite.isPending && <Loading />}
      {invite.isError && !(invite.error instanceof ApiError && invite.error.status === 404) && (
        <LoadError retry={() => void invite.refetch()} />
      )}
      {d && !acting && (
        <FadeIn className="flex flex-col gap-4">
          <p className="sr-only">
            {d.direction === "received" ? "誘ってくれた人" : "誘った相手"}：{name}
          </p>
          {moment ? (
            <MeetMoment meetup={moment}>
              <MeetupCalendarActions meetup={moment} />
            </MeetMoment>
          ) : (
            <div className="flex flex-col gap-1">
              <p className="text-xl font-bold tabular-nums">{times?.when}</p>
              {times?.original && <p className="text-s text-ink-muted tabular-nums">{times.original}</p>}
              {/* 受け取った人に「あそぼ」「ここどう？」の意味を書く。送るときにサーバーが決めた kind だけで決め、今のここ暇や見せる設定は表さない（docs/specs/T-67-first-time-copy.md「6.」） */}
              {d.direction === "received" && <p className="text-s text-ink-muted">{KIND_NOTES[d.kind]}</p>}
              {/* 送った誘いの返事待ちに、次に何が起きるかを書く（T-67「8.」） */}
              {d.direction === "sent" && d.status === "pending" && (
                <p className="text-s text-ink-muted">返事が来たら、お知らせします</p>
              )}
              {d.area && <p className="text-ink-muted">エリア：{d.area}</p>}
            </div>
          )}
          {d.message && <p className="whitespace-pre-wrap">{d.message}</p>}
          <LinkCard url={d.url} preview={d.linkPreview} />
          {d.status === "pending" && (
            <Note>
              返事の期限：{formatDate(localDateOf(d.expiresAt))} {formatTime(d.expiresAt)}
            </Note>
          )}
          {d.meetupId && (
            <ButtonLink to={`/meetups/${d.meetupId}`} variant="meet" block>
              決まった予定を見る
            </ButtonLink>
          )}

          {/* 返答・決定のボタン群は、押して状態が変わったら縮んで消える（「今回は難しい」「見送る」も同じ静かな動き。M-04）。
              シートの gap を打ち消し、開いている間だけ中身の上の余白で間を取る */}
          {d.direction === "received" && (
            <div className="-mt-4">
              <Collapse show={d.status === "pending"}>
                <div className="kh-collapse-shrink flex flex-col gap-3 pt-4">
                  <ResponseButtons>
                    <SendButton variant="primary" onClick={(e) => {
                        focusAfter(e.currentTarget);
                        send({ path: "responses", body: { response: "accept" } });
                      }}
                    >
                      行く
                    </SendButton>
                    <SendButton onClick={(e) => {
                        focusAfter(e.currentTarget);
                        sendLater({ path: "responses", body: { response: "decline" } }, DEFERRED_TEXT.decline);
                      }}
                    >
                      今回は難しい
                    </SendButton>
                    <Button aria-pressed={countering} onClick={() => setCountering((v) => !v)}>
                      別の時間なら
                    </Button>
                  </ResponseButtons>
                  <Note>「今回は難しい」を選んでも、理由は伝わりません。</Note>
                  {countering && (
                    <CounterForm
                      invite={d}
                      onSubmit={(startsAt, endsAt, from) => {
                        focusAfter(from);
                        send({ path: "responses", body: { response: "counter", startsAt, endsAt } });
                      }}
                    />
                  )}
                </div>
              </Collapse>
            </div>
          )}

          {d.direction === "sent" && (
            <div className="-mt-4">
              <Collapse show={d.status === "counter_proposed"}>
                <div className="kh-collapse-shrink flex flex-col gap-3 pt-4">
                  <ResponseButtons>
                    <SendButton variant="primary" onClick={(e) => {
                        focusAfter(e.currentTarget);
                        send({ path: "decide", body: { decision: "accept" } });
                      }}
                    >
                      {d.counterProposal ? decideLabel(d.counterProposal) : "決める"}
                    </SendButton>
                    <SendButton onClick={(e) => {
                        focusAfter(e.currentTarget);
                        sendLater({ path: "decide", body: { decision: "skip" } }, DEFERRED_TEXT.skip);
                      }}
                    >
                      見送る
                    </SendButton>
                  </ResponseButtons>
                  <Note>見送っても、相手には「見送りになりました」とだけ伝わります。</Note>
                </div>
              </Collapse>
            </div>
          )}
          {/* 送った誘いが終わったあとの一文と「別の日で◯◯を誘う」（docs/specs/T-112-no-dead-ends.md「1.」） */}
          <EndedInviteNext invite={d} />
          {failed && (
            <p role="status" className="text-s text-ink-muted">
              {failed}
            </p>
          )}
        </FadeIn>
      )}
    </SheetScreen>
  );
}
