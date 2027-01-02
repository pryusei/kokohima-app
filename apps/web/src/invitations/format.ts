import type { Broadcast, DirectInvite, InviteKind } from "@kokohima/shared";
import type { Tone } from "../ui/Badge";
import { linkHostname } from "@kokohima/shared";
import { formatDate, formatSlot, formatTime, localDateOf, relativeDay } from "../availability/format";

// 誘いの表示（docs/specs/T-04-direct-invite.md「画面」）。断り・期限切れ・見送り・キャンセルは静かな灰色で、理由は出さない

const QUARTER_MS = 15 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_LENGTH_MS = 30 * 60 * 1000;

export const KIND_LABELS: Record<InviteKind, string> = { asobo: "あそぼ", kokodou: "ここどう？" };

/** 「10/10（土） 19:00〜23:00」 */
export function formatRange(range: { startsAt: string; endsAt: string }) {
  return `${formatDate(localDateOf(range.startsAt))} ${formatSlot({ ...range, label: null })}`;
}

type Range = { startsAt: string; endsAt: string };

/**
 * 決まった予定のカードの時間。開始が今日・明日なら、前に「今日」「明日」を付ける（「明日 12/6（日） 19:00〜23:00」。
 * 「みんな」の日付の帯と同じ relativeDay で決める。docs/specs/T-110-meetup-reminder.md「振る舞い 4.」）
 */
export function meetupWhen(range: Range, today: string) {
  const word = relativeDay(localDateOf(range.startsAt), today);
  return word ? `${word} ${formatRange(range)}` : formatRange(range);
}

/**
 * 誘いのカードと詳細に大きく出す時間と、小さく添える時間（docs/specs/T-46-countered-card-focus-ring.md）。
 * 別の時間（CounterProposal）が返った送信の誘いは、「決める」で決まる代わりの時間を大きく出し、元の時間を「最初の時間 15:00〜17:00」と添える。
 * 元の時間が代わりの時間と別の日なら、日付も添える。それ以外は誘いの時間だけ
 */
export function inviteTimes(
  invite: Range & Pick<DirectInvite, "status" | "direction" | "counterProposal">,
): { when: string; original: string | null } {
  const proposal = invite.direction === "sent" && invite.status === "counter_proposed" ? invite.counterProposal : null;
  if (!proposal) return { when: formatRange(invite), original: null };
  const sameDay = localDateOf(invite.startsAt) === localDateOf(proposal.startsAt);
  const original = sameDay ? formatSlot({ startsAt: invite.startsAt, endsAt: invite.endsAt, label: null }) : formatRange(invite);
  return { when: formatRange(proposal), original: `最初の時間 ${original}` };
}

/** 別の時間（CounterProposal）を決めるボタンの文言。「13:00〜で決める」 */
export const decideLabel = (proposal: Range) => `${formatTime(proposal.startsAt)}〜で決める`;

/** 閲覧者から見た状態の文言 */
export function statusText(invite: Pick<DirectInvite, "status" | "direction" | "counterProposal">) {
  const sent = invite.direction === "sent";
  switch (invite.status) {
    case "pending":
      return sent ? "返事待ち" : "届いています";
    case "counter_proposed":
      // 送信者のバッジは短い語だけ。代わりの時間はカードと詳細の本文に大きく出す（inviteTimes。T-46）
      return sent ? "別の時間が届いています" : "別の時間を返しました";
    case "confirmed":
      return "決まった";
    case "declined":
      return sent ? "今回は難しいみたい" : "今回は難しいと返しました";
    case "expired":
      return "期限が過ぎました";
    case "skipped":
      return sent ? "見送りました" : "見送りになりました";
    case "cancelled":
      return "やっぱり難しくなりました";
  }
}

/**
 * 状態のバッジの色（docs/specs/T-11-design.md「共通の部品」）。成立だけ meet、返事待ちは枠だけ、別の時間（counter_proposed）は lamp。
 * 断り・期限切れ・見送り・やっぱり難しいはどれも同じ quiet（互いに色で区別しない。自動で断った誘いも同じ）
 */
export function statusTone(status: DirectInvite["status"]): Tone {
  switch (status) {
    case "confirmed":
      return "meet";
    case "pending":
      return "pending";
    case "counter_proposed":
      return "lamp";
    case "declined":
    case "expired":
    case "skipped":
    case "cancelled":
      return "quiet";
  }
}

/** リンクの表示用のドメイン（punycode）。解釈できなければ何も出さない */
export const linkLabel = (url: string | null) => (url ? linkHostname(url) : null);

/** 現在より後の、次の15分の区切り */
export const nextQuarter = (now: number) => Math.floor(now / QUARTER_MS) * QUARTER_MS + QUARTER_MS;

/**
 * 「みんな」の枠から誘うときの初期値。開始は次の15分の区切りと枠の開始の遅いほう、
 * 終了は枠の終了と開始から24時間の早いほう（「今から暇」の枠や24時間を超える枠でも、そのまま送れる時間にする）。
 * 調整した時間が30分未満になる（終わりかけの）枠は、送れる時間を作れないので null（「この時間に誘う」を出さない）
 */
export function initialRange(slot: { startsAt: string; endsAt: string }, now: number) {
  const startsAt = Math.max(nextQuarter(now), Date.parse(slot.startsAt));
  const endsAt = Math.min(Date.parse(slot.endsAt), startsAt + DAY_MS);
  if (endsAt - startsAt < MIN_LENGTH_MS) return null;
  return { startsAt: new Date(startsAt).toISOString(), endsAt: new Date(endsAt).toISOString() };
}

/**
 * 友達の枠の時間を入れた誘いの作成の URL（「みんな」と友達の詳細の「この時間に誘う」。docs/specs/T-107-invite-partner-slots.md「2.」）。
 * 時間は initialRange と同じに丸める。終わりかけの枠は null
 */
export function slotInvitePath(friendId: string, slot: { startsAt: string; endsAt: string }, now: number) {
  const range = initialRange(slot, now);
  if (!range) return null;
  const params = new URLSearchParams({ friend: friendId, startsAt: range.startsAt, endsAt: range.endsAt });
  return `/invites/new?${params.toString()}`;
}

/** 募集の状態の文言（docs/specs/T-05-broadcast.md「画面」）。宛先の人には人数を出さない */
export function broadcastStatusText(b: Pick<Broadcast, "status" | "direction" | "responseCount" | "respondedByMe">) {
  switch (b.status) {
    case "open":
      if (b.direction === "sent") {
        return b.responseCount ? `${b.responseCount}人が応じています` : "まだ応じた人はいません";
      }
      return b.respondedByMe ? "応じました" : "募集中";
    case "decided":
      return "決まった";
    case "expired":
      return "期限が過ぎました";
    case "closed":
      return "締め切りました";
  }
}

/** 「12/6（日） 16:00」（募集の締め切り。日付と時刻の書き方は formatRange と同じ。docs/specs/T-108-broadcast-deadline.md） */
export function formatDeadline(instant: string) {
  return `${formatDate(localDateOf(instant))} ${formatTime(instant)}`;
}

/**
 * 募集の詳細とカードに出す締め切りの1行（docs/specs/T-108-broadcast-deadline.md「1.」）。
 * 閲覧者から見て募集中（open）のときだけ。募集した人には「決めるなら … まで」、宛先の人には「募集は … まで」。
 * 締め切った後（expired・closed）と決まった後（decided）は出さない（バッジの静かな状態で伝える）
 */
export function broadcastDeadlineText(b: Pick<Broadcast, "status" | "direction" | "expiresAt">) {
  if (b.status !== "open") return null;
  const at = formatDeadline(b.expiresAt);
  return b.direction === "sent" ? `決めるなら ${at} まで` : `募集は ${at} まで`;
}

/** 募集のバッジの色。宛先の人の「締め切りました」は、決まったか期限切れかを区別させない quiet */
export function broadcastStatusTone(b: Pick<Broadcast, "status" | "direction" | "respondedByMe">): Tone {
  switch (b.status) {
    case "decided":
      return "meet";
    case "open":
      return b.direction === "received" && b.respondedByMe ? "lamp" : "pending";
    case "expired":
    case "closed":
      return "quiet";
  }
}

/**
 * 時間帯プリセットのチップが選ばれた見た目か（docs/specs/T-65-review-small-fixes.md「5.」）。
 * 今の開始と終了がプリセットと同じときだけ。終了の 24:00 は入力欄の 00:00 とみなす（applyPreset と同じ）
 */
export function isPresetSelected(preset: { start: string; end: string } | undefined, start: string, end: string) {
  if (!preset) return false;
  return start === preset.start && end === (preset.end === "24:00" ? "00:00" : preset.end);
}
