import type { NotificationKind } from "./kinds";
import { SLOT_OF } from "./push-message";

// お知らせ一覧の行に出す予定の日付（docs/specs/T-115-wording.md「1.」）。読む対象は種類で決める。
// プッシュ（SLOT_OF。T-35）の種類に、鳴らさない種類（断り・見送り・予定の取り消し・抜けた）を足す。counter は「この時間なら」の代わりの時間

export type SlotType = "direct_invite" | "counter" | "broadcast" | "meetup";

export const LIST_SLOT_OF: Partial<Record<NotificationKind, SlotType>> = {
  ...SLOT_OF,
  invite_declined: "direct_invite",
  invite_skipped: "counter",
  meetup_cancelled: "meetup",
  meetup_left: "meetup",
};

/** 行の対象（種類と ID）。日付を出さない種類・対象のない行は null */
export const listSlotOf = (kind: NotificationKind, subjectId: string | null): { type: SlotType; id: string } | null => {
  const type = LIST_SLOT_OF[kind];
  return type && subjectId ? { type, id: subjectId } : null;
};
