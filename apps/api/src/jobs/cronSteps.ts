// 定期処理の段の名前（docs/specs/T-64-log-allowlist.md「3.」）。`cron_step_failed`・`cleanup_capped` の `step` に出す。
// Monitors と手順書（docs/runbooks/monitoring.md）がこの名前で絞るので、名前を変えない。
// ロガー（shared/log/events.ts）が読むので、ほかを import しないファイルに置く

export const CRON_STEPS = [
  // 毎分（worker.ts の runScheduled と jobs/dispatch.ts の cleanupExpired）
  "queue_morning_digests",
  "dispatch_outbox",
  // 会う前日・当日の知らせを outbox に積む（docs/specs/T-110-meetup-reminder.md）
  "queue_meetup_reminders",
  "cleanup_oauth_states",
  "cleanup_ics_tokens",
  "cleanup_login_records",
  "cleanup_sessions",
  "cleanup_idempotency_keys",
  "cleanup_notifications",
  "cleanup_link_previews",
  "cleanup_avatars",
  "cleanup_outbox",
  "cleanup_availabilities",
  "cleanup_invitations",
  "cleanup_broadcasts",
  "cleanup_invite_links",
  "cleanup_rings",
  "cleanup_ring_left_members",
  "cleanup_ring_link_issues",
  "cleanup_link_invites",
  "cleanup_recurrence_exceptions",
  "cleanup_stale_notification_outbox",
  "cleanup_wish_posts",
  "cleanup_wish_suggestion_attempts",
  "cleanup_daily_counts",
  "cleanup_audit_events",
  "cleanup_landing_counts",
  "retry_withdrawals",
  // 15分ごと（worker.ts の runScheduled）
  "mark_dormant_connections",
  "wake_dormant_connections",
  "cleanup_push_subscriptions",
  "assign_syncs",
  // 毎分と15分ごとの両方（定期処理が動いた記録。docs/specs/T-13-monitoring.md）
  "heartbeat",
] as const;

export type CronStep = (typeof CRON_STEPS)[number];
