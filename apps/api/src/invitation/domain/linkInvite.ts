// 誘いのリンクの規則（docs/specs/T-37-invite-from-invitation.md「決めたこと」「振る舞い」）。
// Cloudflare・D1・Hono・fetch を import しない
import { RETENTION, RETENTION_UNIT_MS } from "@kokohima/shared";
import { DAY_MS, expiresAtFor, type ExpiresIn, type StoredStatus } from "./directInvite";

/** リンクの最長の期限（「開始まで」でも作ってから7日。決めたこと10） */
export const LINK_INVITE_MAX_LIFETIME_MS = RETENTION.linkInviteMaxDays * RETENTION_UNIT_MS.day;
/** 返事待ちのリンクを同時に持てる本数（決めたこと9） */
export const PENDING_LINK_INVITE_LIMIT = 5;
/** 返事が来た・無効にした・期限が過ぎたリンクを行ごと消すまで（作ってから。上限を数える窓と同じ） */
export const LINK_INVITE_KEEP_MS = RETENTION.linkInvitesHours * RETENTION_UNIT_MS.hour;

/** リンクの期限：返事の期限（T-04）と、作ってから7日の早いほう */
export function linkInviteExpiresAt(expiresIn: ExpiresIn, startsAt: number, now: number): number {
  return Math.min(expiresAtFor(expiresIn, startsAt, now), now + LINK_INVITE_MAX_LIFETIME_MS);
}

export type LinkInviteState = {
  expiresAt: number;
  revokedAt: number | null;
  claimedAt: number | null;
};

/** まだ返事を待っているリンクか（返事が来ておらず、無効にされておらず、期限前） */
export function isPendingLinkInvite(link: LinkInviteState, now: number): boolean {
  return link.claimedAt === null && link.revokedAt === null && link.expiresAt > now;
}

export type LinkInviteResponse = "accept" | "decline" | "counter";

/** 返事でできる誘い（DirectInvite）の状態。pending の誘いに返事を当てたときと同じ遷移（T-04） */
export function statusAfterResponse(response: LinkInviteResponse): Extract<StoredStatus, "confirmed" | "declined" | "counter_proposed"> {
  if (response === "accept") return "confirmed";
  if (response === "decline") return "declined";
  return "counter_proposed";
}

/** 無効にできなかった（0行）ときの理由：返事が来ていれば invalid_state、無効化済み・期限切れなら何度押しても同じ（204） */
export function revokeOutcome(link: LinkInviteState): "invalid_state" | "done" {
  return link.claimedAt !== null ? "invalid_state" : "done";
}

/**
 * 作成の上限の Retry-After（秒）。24時間の20件なら、いちばん古い送信が24時間を過ぎるまで。
 * 同時5本なら、返事待ちのリンクのいちばん早い期限まで。両方なら長い方
 */
export function linkInviteRetryAfterSeconds(
  limits: { sentFull: boolean; oldestSent: number | null; pendingFull: boolean; earliestPendingExpiry: number | null },
  now: number,
): number {
  const waits: number[] = [];
  if (limits.sentFull && limits.oldestSent !== null) waits.push(limits.oldestSent + DAY_MS - now);
  if (limits.pendingFull && limits.earliestPendingExpiry !== null) waits.push(limits.earliestPendingExpiry - now);
  return Math.max(1, Math.ceil(Math.max(0, ...waits) / 1000));
}
