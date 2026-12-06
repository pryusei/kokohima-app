// outbox の行の型の一覧（docs/specs/T-64-log-allowlist.md「3.」）。`job_failed`・`job_dead_lettered` の `type` に出す。
// 手順書（docs/runbooks/monitoring.md「2.」）がこの名前で絞り、D1 の行にも入っているので、名前を変えない。
// ロガー（shared/log/events.ts）が読むので、ほかを import しないファイルに置く

export const OUTBOX_TYPES = [
  "SessionStarted",
  "FriendshipEstablished",
  "DirectInviteSent",
  "DirectInviteDeclined",
  "DirectInviteCounterProposed",
  "DirectInviteSkipped",
  "BroadcastSent",
  "BroadcastDecided",
  "MeetupConfirmed",
  "MeetupCancelled",
  "MeetupLeft",
  // 会う前日・当日の知らせ（参加者ごと。docs/specs/T-110-meetup-reminder.md）
  "MeetupReminderDue",
  "CalendarConnected",
  "CalendarReauthRequired",
  "AvailabilityCancelledByCalendar",
  "LinkAttached",
  "UserWithdrew",
  "ContactMessageSubmitted",
  "UserReported",
  // 夜のあいだのお知らせを朝に1通まとめて知らせる（docs/specs/T-105-morning-digest.md）
  "MorningDigestDue",
] as const;

export type OutboxType = (typeof OUTBOX_TYPES)[number];
