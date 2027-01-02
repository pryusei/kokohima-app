// 回数の上限のまとまりの名前（docs/specs/T-10-idempotency-cache-ratelimit.md「回数の上限」、docs/specs/T-64-log-allowlist.md「3.」）。
// `rate_limited`・`rate_limit_skipped` の `group` に出す。ロガー（shared/log/events.ts）が読むので、ほかを import しないファイルに置く

export const RATE_LIMIT_GROUPS = [
  "auth_start",
  "invite_lookup",
  // 誘いのリンクを開く（docs/specs/T-37-invite-from-invitation.md「振る舞い 2.」）
  "link_invite_lookup",
  // 輪のリンクを開く（docs/specs/T-38-ring-link.md）
  "ring_lookup",
  "ics",
  "free_slots",
  "link_image",
  "friend_availabilities",
  "friend_wishes",
  "health_ready",
  "avatar_upload",
  // 問い合わせと通報（contact/routes.ts。D1 の行で数える。docs/specs/T-24-contact.md・docs/specs/T-33-block-report.md）
  "contact_messages",
  "reports",
  // 画面のエラーの受け口（http/clientErrors.ts。docs/specs/T-18-client-errors.md）
  "client_errors",
  // 紹介のページ・ガチャを開いた数を足す前（同じ IP からの数え過ぎ。超えても返事は変えず、ログも出さない。docs/specs/T-83-landing-source-count.md「振る舞い 3.」）
  "page_views",
] as const;

export type RateLimitGroup = (typeof RATE_LIMIT_GROUPS)[number];
