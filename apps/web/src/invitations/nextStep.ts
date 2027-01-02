import type { DirectInvite } from "@kokohima/shared";

// 終わった誘い・空の一覧・誘った枠からの次の一歩（docs/specs/T-112-no-dead-ends.md）

/** どの「今回は難しい」にも同じに添える一文（#190 の一文。自動の断りにも同じに出し、断り方で区別させない。T-112「1.」） */
export const DECLINE_THANKS = "誘ってくれてありがとう。また誘ってね";

/** 返事がないまま期限が過ぎた送った誘いの一文（T-112「1.」） */
export const EXPIRED_NO_REPLY = "返事がないまま期限が過ぎました。よくあることです。";

/**
 * 送った誘いが終わったときに出すもの（T-112「1.」）。受け取った誘いと、終わっていない誘いは null。
 * line：添える一文（なければ null）。inviteAgain：「別の日で◯◯を誘う」を出すか（今も友達かは画面で確かめる）
 */
export function endedNextStep(
  invite: Pick<DirectInvite, "direction" | "status" | "counterProposal">,
): { line: string | null; inviteAgain: boolean } | null {
  if (invite.direction !== "sent") return null;
  switch (invite.status) {
    case "declined":
      // 押し付けないので「別の日で誘う」は出さない
      return { line: DECLINE_THANKS, inviteAgain: false };
    case "expired":
      // 返ってきた別の時間を決めないまま過ぎたもの（counterProposal あり）は、相手の返事がなかったのではないので一文を出さない
      return { line: invite.counterProposal ? null : EXPIRED_NO_REPLY, inviteAgain: true };
    case "skipped":
    case "cancelled":
      return { line: null, inviteAgain: true };
    default:
      return null;
  }
}

type Range = { startsAt: string; endsAt: string };

/**
 * 「みんな」の枠に重なる、その友達への生きている送った誘い（返事待ち・別の時間が返っている）。なければ null（T-112「3.」）。
 * 重なりは、誘いの時間（返ってきた別の時間ではなく、送ったときの時間）と枠が少しでも重なること。複数あれば一覧の先（新しい方）
 */
export function liveInviteForSlot(slot: Range & { friend: { id: string } }, sent: DirectInvite[]): DirectInvite | null {
  const start = Date.parse(slot.startsAt);
  const end = Date.parse(slot.endsAt);
  return (
    sent.find(
      (i) =>
        i.direction === "sent" &&
        (i.status === "pending" || i.status === "counter_proposed") &&
        i.counterpart.id === slot.friend.id &&
        Math.min(end, Date.parse(i.endsAt)) > Math.max(start, Date.parse(i.startsAt)),
    ) ?? null
  );
}
