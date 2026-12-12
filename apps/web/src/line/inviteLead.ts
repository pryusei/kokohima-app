import { addDays, formatDate, formatSlotEnd, formatTime, localDateOf, relativeDay, startOfLocalDay } from "../availability/format";
import { INVITE_SHARE_LEAD } from "./line";

// 招待リンクを送る文（docs/specs/T-123-invite-zero-friend.md 決めたこと1）。
// 送る人自身の、直近7日以内でまだ終わっていないここ暇のうち最も早い1つを、固定の文（T-94 決めたこと4）の先頭に入れる。
// 入れるのは日時だけ（名前・ひとこと・予定の中身は入れない）。なければ固定の文だけ

/** 先頭に入れる枠を探す日数（今日を含む） */
const LEAD_DAYS = 7;

type Slot = { startsAt: string; endsAt: string };

/** 先頭の1文。「明日19:00〜23:00、ひま。」「今23:00までひま。」。入れる枠がなければ null */
export function inviteLeadSlot(slots: readonly Slot[], now: number): string | null {
  const today = localDateOf(now);
  const limit = addDays(today, LEAD_DAYS);
  const next = slots
    .filter((s) => Date.parse(s.endsAt) > now && localDateOf(s.startsAt) < limit)
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))[0];
  if (!next) return null;
  const end = formatSlotEnd(next.startsAt, next.endsAt);
  if (Date.parse(next.startsAt) <= now) return `今${end}までひま。`;
  const date = localDateOf(next.startsAt);
  const day = relativeDay(date, today) ?? formatDate(date);
  return `${day}${formatTime(next.startsAt)}〜${end}、ひま。`;
}

/** 「LINEで送る」「共有する」とシートの「送る文」で同じ本文 */
export function inviteShareLead(slots: readonly Slot[] | undefined, now: number): string {
  const lead = slots ? inviteLeadSlot(slots, now) : null;
  return lead ? `${lead}${INVITE_SHARE_LEAD}` : INVITE_SHARE_LEAD;
}

/**
 * 送る文が替わりうる次の時刻（docs/specs/T-123-invite-zero-friend.md 決めたこと1「今の時刻で決める」）。
 * 枠の開始・終了のうち今より後で最も早いものと、次の日付の変わり目（日本時間の 0:00）の早いほう
 */
export function nextInviteLeadChange(slots: readonly Slot[] | undefined, now: number): number {
  let next = startOfLocalDay(addDays(localDateOf(now), 1));
  for (const s of slots ?? []) {
    for (const t of [Date.parse(s.startsAt), Date.parse(s.endsAt)]) {
      if (t > now && t < next) next = t;
    }
  }
  return next;
}
