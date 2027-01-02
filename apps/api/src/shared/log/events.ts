import { APP_VERSION_PATTERN, CLIENT_ERROR_KINDS, CLIENT_ERROR_NAMES, CLIENT_ERROR_ROUTES } from "@kokohima/shared";
import { RATE_LIMIT_GROUPS } from "../../http/rateLimitGroups";
import { CRON_STEPS } from "../../jobs/cronSteps";
import { CATEGORY_OF, type NotificationKind } from "../../notification/domain/kinds";
import { OUTBOX_TYPES } from "../outbox/types";

// ログの許可リスト（docs/specs/T-64-log-allowlist.md「3.」「4.」）。
// event ごとに、重さと、出してよい項目の名前と値の型を決める。ここにない event・項目・型の合わない値は logEvent が落とす。
// 自由な文字列（例外のメッセージ・URL・本文・名前・メールアドレス・IP・User-Agent・トークン）を入れられる型は作らない。
// ログを足すときは、ここに1行足し、その機能の仕様書のログの欄と T-64「4.」の表を同じPRで直す。
// ここは、ほかを import しない定数のファイル（cronSteps.ts・outbox/types.ts・rateLimitGroups.ts・notification/domain/kinds.ts）と
// packages/shared（画面のエラーの値の一覧。docs/specs/T-18-client-errors.md）だけを読む
// （ロガーを使うファイルを読むと、import が輪になって定数が読めない）

export type LogLevel = "log" | "info" | "warn" | "error";

type Common = { optional?: true; nullable?: true };
export type FieldSpec = Common &
  (
    | { type: "uuid" }
    | { type: "enum"; values: readonly string[] }
    | { type: "count" }
    | { type: "httpStatus" }
    | { type: "errorName" }
    | { type: "label" }
    | { type: "enumCounts"; keys: readonly string[] }
    | { type: "appVersion" }
  );

/** 重さ。`byField` は、項目の値で重さを変えるもの（calendar_connect_failed だけ） */
export type LevelSpec = LogLevel | { byField: string; values: Readonly<Record<string, LogLevel>>; otherwise: LogLevel };

export type EventSpec = { level: LevelSpec; fields: Readonly<Record<string, FieldSpec>> };

// ---- 型を作る小さな関数 ----
type Opt<O> = O extends { optional: true } ? { optional: true } : unknown;
type Nul<O> = O extends { nullable: true } ? { nullable: true } : unknown;
type Options = { optional?: true; nullable?: true };

const uuid = <O extends Options = object>(o?: O) => ({ type: "uuid", ...o }) as { type: "uuid" } & Opt<O> & Nul<O>;
const oneOf = <const V extends readonly string[], O extends Options = object>(values: V, o?: O) =>
  ({ type: "enum", values, ...o }) as { type: "enum"; values: V } & Opt<O> & Nul<O>;
const count = <O extends Options = object>(o?: O) => ({ type: "count", ...o }) as { type: "count" } & Opt<O> & Nul<O>;
const httpStatus = <O extends Options = object>(o?: O) =>
  ({ type: "httpStatus", ...o }) as { type: "httpStatus" } & Opt<O> & Nul<O>;
const errorName = <O extends Options = object>(o?: O) => ({ type: "errorName", ...o }) as { type: "errorName" } & Opt<O> & Nul<O>;
const label = <O extends Options = object>(o?: O) => ({ type: "label", ...o }) as { type: "label" } & Opt<O> & Nul<O>;
/** 画面のアプリのバージョン（git の短い SHA か YYYYMMDDHHmm。T-18） */
const appVersion = <O extends Options = object>(o?: O) =>
  ({ type: "appVersion", ...o }) as { type: "appVersion" } & Opt<O> & Nul<O>;
const enumCounts = <const K extends readonly string[], O extends Options = object>(keys: K, o?: O) =>
  ({ type: "enumCounts", keys, ...o }) as { type: "enumCounts"; keys: K } & Opt<O> & Nul<O>;

// ---- enum の値（実行時の定数がないものは、ここに並べる。docs/specs/T-64-log-allowlist.md「3.」） ----

/** お知らせの種類（CATEGORY_OF が Record<NotificationKind, …> なので、値がすべてそろう） */
export const NOTIFICATION_KINDS = Object.keys(CATEGORY_OF) as NotificationKind[];
/** プッシュのログの kind：お知らせの種類と、朝のまとめ（docs/specs/T-105-morning-digest.md） */
export const PUSH_LOG_KINDS = [...NOTIFICATION_KINDS, "morning_digest"] as const;
/** 朝のまとめの結果：送った・使える購読がない・数えるお知らせがない・遅れて届いた・送り終えていた（T-105） */
const MORNING_DIGEST_OUTCOMES = ["sent", "no_push", "nothing", "late", "duplicate"] as const;
const NOTIFICATION_CHANNELS = ["push", "email", "none"] as const;
const NOTIFICATION_OUTCOMES = ["sent", "muted", "limited", "no_address", "failed", "silent", "night"] as const;
export const LOGIN_PROVIDERS = ["google", "apple", "line"] as const;
/** ログインの失敗の理由（identity/infra/oidc.ts の LoginFailed）と、想定外の例外の unexpected */
export const LOGIN_FAILURE_REASONS = [
  "provider_error",
  "missing_params",
  "params_too_long",
  "state_invalid",
  "binding_mismatch",
  "withdrawn",
  "token_endpoint_unreachable",
  "token_endpoint_error",
  "id_token_missing",
  "id_token_invalid",
  "nonce_mismatch",
  "sub_invalid",
  "verify_endpoint_unreachable",
] as const;
export type LoginFailureReason = (typeof LOGIN_FAILURE_REASONS)[number];
const CALENDAR_PROVIDERS = ["google"] as const;
/** カレンダーの連携の失敗の理由（calendar/application/connections.ts）と、想定外の例外の unexpected */
export const CALENDAR_CONNECT_FAILURES = [
  "state_missing",
  "state_invalid",
  "binding_mismatch",
  "denied",
  "token_exchange",
  "scope_missing",
  "encrypt",
  "user_withdrawn",
  "unexpected",
] as const;
export type CalendarConnectFailure = (typeof CALENDAR_CONNECT_FAILURES)[number];
// 退会の後始末で諦めたカレンダーの手順と失敗の理由（T-16 決定事項12。calendar/application/connections.ts）
const WITHDRAWAL_CALENDAR_STEPS = ["decrypt", "access_token", "delete_calendar", "revoke"] as const;
const WITHDRAWAL_CALENDAR_FAILURES = [
  "decrypt_failed",
  "unreachable",
  "token_endpoint_error",
  "calendar_delete_error",
  "revoke_unavailable",
  "unexpected",
] as const;
export type WithdrawalCalendarFailure = (typeof WITHDRAWAL_CALENDAR_FAILURES)[number];
const JOB_KINDS = ["outbox", "calendar_sync", "notification_deliver"] as const;
const HEALTH_REASONS = ["db", "cron_minutely", "cron_calendar_sync", "outbox_backlog"] as const;
const RATE_LIMITERS = ["RL_PUBLIC", "RL_USER", "RL_CLIENT_ERRORS_IP", "RL_CLIENT_ERRORS_GLOBAL"] as const;
const LINK_PREVIEW_OUTCOMES = ["ok", "failed", "transient", "error"] as const;
const WISH_SUGGEST_OUTCOMES = ["found", "empty", "failed"] as const;
const WISH_SUGGEST_FAILURES = ["api_error", "timeout", "aborted", "refusal", "bad_output", "incomplete"] as const;
/** Anthropic の応答の stop_reason（SDK のベータの BetaStopReason の値）。知らない値は落とす */
const STOP_REASONS = [
  "end_turn",
  "max_tokens",
  "stop_sequence",
  "tool_use",
  "pause_turn",
  "compaction",
  "refusal",
  "model_context_window_exceeded",
] as const;
const WISH_DROPPED_KEYS = ["notInResults", "invalid", "duplicate", "overLimit"] as const;
/** 断られて別のモデルが続けたか（docs/specs/T-76-wish-connect-place.md「ログ」） */
const WISH_SUGGEST_FALLBACKS = ["none", "used"] as const;

/**
 * 許可リスト（docs/specs/T-64-log-allowlist.md「4.」の表と同じにする）。項目は、この順で出る。
 * 項目の名前・重さを変えると、Monitors（docs/specs/T-13-monitoring.md「4.」）と手順書が効かなくなる
 */
export const LOG_EVENTS = {
  // identity
  user_withdrew: { level: "info", fields: {} },
  withdrawal_retry_failed: { level: "warn", fields: { error: errorName() } },
  withdrawal_calendar_abandoned: {
    level: "warn",
    fields: {
      step: oneOf(WITHDRAWAL_CALENDAR_STEPS),
      reason: oneOf(WITHDRAWAL_CALENDAR_FAILURES),
      kid: label({ optional: true, nullable: true }),
    },
  },
  avatar_url_key_invalid: { level: "log", fields: {} },
  avatar_cleanup_failed: { level: "log", fields: { name: errorName() } },
  login_failed: {
    level: "warn",
    fields: { provider: oneOf(LOGIN_PROVIDERS), reason: oneOf([...LOGIN_FAILURE_REASONS, "unexpected"]) },
  },
  refresh_token_reuse: { level: "warn", fields: { sessionId: uuid() } },
  // jobs
  outbox_dispatch_capped: { level: "log", fields: { reason: oneOf(["count", "time"]), sent: count() } },
  cron_step_failed: { level: "warn", fields: { step: oneOf(CRON_STEPS), name: errorName() } },
  cleanup_capped: { level: "log", fields: { step: oneOf(CRON_STEPS), count: count() } },
  // 会う前日・当日の知らせを積んだ数（積んだ outbox の行と、知らせないと決めた予定）。利用者・予定の ID と日時は出さない（T-110）
  meetup_reminders_queued: { level: "log", fields: { queued: count(), skipped: count() } },
  job_failed: {
    level: "warn",
    fields: {
      kind: oneOf(JOB_KINDS),
      type: oneOf(OUTBOX_TYPES, { optional: true }),
      id: uuid({ optional: true }),
      attempts: count(),
      error: errorName(),
    },
  },
  job_dead_lettered: {
    level: "warn",
    fields: {
      kind: oneOf(JOB_KINDS),
      type: oneOf(OUTBOX_TYPES, { optional: true }),
      id: uuid({ optional: true }),
      attempts: count(),
      error: errorName(),
    },
  },
  // notification
  notification_push_plain: { level: "log", fields: { kind: oneOf(PUSH_LOG_KINDS), reason: oneOf(["keys"]) } },
  notification_push_skipped: { level: "log", fields: { kind: oneOf(PUSH_LOG_KINDS), reason: oneOf(["decrypt"]) } },
  notification_push_rejected: { level: "log", fields: { kind: oneOf(PUSH_LOG_KINDS), status: httpStatus() } },
  notification_mail_global_limit: { level: "log", fields: { kind: oneOf(NOTIFICATION_KINDS) } },
  notification_mail_actor_limit: { level: "log", fields: { kind: oneOf(NOTIFICATION_KINDS) } },
  // code は配信サービスの短い記号（Resend は状態コードの文字列、Cloudflare は E_...・invalid_argument・invalid_from。T-60「2.」）
  notification_mail_rejected: { level: "log", fields: { kind: oneOf(NOTIFICATION_KINDS), code: label() } },
  notification_mail_provider_limit: { level: "log", fields: { kind: oneOf(NOTIFICATION_KINDS) } },
  notification_delivered: {
    level: "log",
    fields: {
      kind: oneOf(NOTIFICATION_KINDS),
      channel: oneOf(NOTIFICATION_CHANNELS),
      outcome: oneOf(NOTIFICATION_OUTCOMES),
    },
  },
  // 朝のまとめを届けた結果。利用者の ID・件数・日付は出さない（docs/specs/T-105-morning-digest.md）
  notification_morning_digest: { level: "log", fields: { outcome: oneOf(MORNING_DIGEST_OUTCOMES) } },
  // http
  health_degraded: { level: "warn", fields: { reason: oneOf(HEALTH_REASONS) } },
  rate_limit_skipped: {
    level: "log",
    fields: {
      group: oneOf(RATE_LIMIT_GROUPS, { optional: true }),
      limiter: oneOf(RATE_LIMITERS, { optional: true }),
      reason: oneOf(["no_client_ip", "no_binding", "error"]),
      name: errorName({ optional: true }),
    },
  },
  rate_limited: { level: "log", fields: { group: oneOf(RATE_LIMIT_GROUPS) } },
  unhandled_error: { level: "error", fields: { requestId: uuid(), name: errorName() } },
  // 画面のエラー（http/clientErrors.ts。docs/specs/T-18-client-errors.md）。requestId・IP・User-Agent・利用者 ID は出さない
  client_error: {
    level: "warn",
    fields: {
      kind: oneOf(CLIENT_ERROR_KINDS),
      name: oneOf(CLIENT_ERROR_NAMES),
      route: oneOf(CLIENT_ERROR_ROUTES),
      appVersion: appVersion(),
    },
  },
  client_error_dropped: { level: "warn", fields: {} },
  // link-preview
  link_preview_fetch: {
    level: "log",
    fields: {
      outcome: oneOf(LINK_PREVIEW_OUTCOMES),
      status: httpStatus({ optional: true }),
      name: errorName({ optional: true }),
    },
  },
  link_preview_skipped: { level: "log", fields: { reason: oneOf(["own_domains_not_set"]) } },
  link_preview_cleanup_failed: { level: "log", fields: { name: errorName() } },
  // wish
  wish_suggest_config_invalid: { level: "log", fields: {} },
  wish_suggest_global_limit: { level: "log", fields: {} },
  wish_suggest_call: {
    level: "log",
    fields: {
      outcome: oneOf(WISH_SUGGEST_OUTCOMES),
      reason: oneOf(WISH_SUGGEST_FAILURES, { nullable: true }),
      status: httpStatus({ nullable: true }),
      stopReason: oneOf(STOP_REASONS, { nullable: true }),
      model: label(),
      inputTokens: count({ nullable: true }),
      outputTokens: count({ nullable: true }),
      cacheReadTokens: count({ nullable: true }),
      cacheWriteTokens: count({ nullable: true }),
      searches: count({ nullable: true }),
      candidates: count(),
      dropped: enumCounts(WISH_DROPPED_KEYS, { nullable: true }),
      fallback: oneOf(WISH_SUGGEST_FALLBACKS),
      ms: count(),
    },
  },
  // analytics（紹介のページの流入元と登録した数。docs/specs/T-83-landing-source-count.md）
  landing_count_failed: { level: "log", fields: { name: errorName() } },
  signup_count_failed: { level: "log", fields: { name: errorName() } },
  // 登録までの間の数（docs/specs/T-85-signup-funnel.md）
  funnel_count_failed: { level: "log", fields: { name: errorName() } },
  // 管理画面に入れなかった（docs/specs/T-118-admin-dashboard.md 決めたこと4）。メールアドレス・トークンは出さない
  admin_access_denied: { level: "info", fields: { reason: oneOf(["no_config", "no_token", "invalid_token", "not_allowed"] as const) } },
  // contact
  report_delivered_after_withdrawal: { level: "warn", fields: { id: uuid() } },
  contact_delivered_after_withdrawal: { level: "warn", fields: { id: uuid() } },
  // calendar
  calendar_connect_failed: {
    level: { byField: "reason", values: { unexpected: "error" }, otherwise: "log" },
    fields: { reason: oneOf(CALENDAR_CONNECT_FAILURES), name: errorName({ optional: true }) },
  },
  calendar_connected: { level: "log", fields: { provider: oneOf(CALENDAR_PROVIDERS) } },
  calendar_revoke_skipped: { level: "log", fields: { kid: label({ optional: true, nullable: true }) } },
  calendar_decrypt_failed: { level: "log", fields: { kid: label({ nullable: true }) } },
  calendar_reauth_required: { level: "log", fields: { provider: oneOf(CALENDAR_PROVIDERS) } },
  calendar_sync_assign_full: { level: "log", fields: { assigned: count() } },
  calendar_sync_held: { level: "log", fields: { count: count() } },
  // ロガーそのもの（shared/log/log.ts。許可リストにない event・検査の途中の例外。名前も項目も出さない）
  log_event_unknown: { level: "warn", fields: {} },
  log_failed: { level: "warn", fields: {} },
} as const satisfies Record<string, EventSpec>;

export type LogEventName = keyof typeof LOG_EVENTS;

// ---- 呼ぶ側の項目の型（LOG_EVENTS から作る） ----
type ValueOf<S> = S extends { type: "enum"; values: readonly (infer V)[] }
  ? V
  : S extends { type: "enumCounts"; keys: readonly (infer K extends string)[] }
    ? Partial<Record<K, number>>
    : S extends { type: "count" | "httpStatus" }
      ? number
      : string;
type ValueWithNull<S> = S extends { nullable: true } ? ValueOf<S> | null : ValueOf<S>;
type FieldsOf<F> = { [K in keyof F as F[K] extends { optional: true } ? never : K]: ValueWithNull<F[K]> } & {
  [K in keyof F as F[K] extends { optional: true } ? K : never]?: ValueWithNull<F[K]> | undefined;
};
type Simplify<T> = { [K in keyof T]: T[K] } & {};
export type LogFields<E extends LogEventName> = Simplify<FieldsOf<(typeof LOG_EVENTS)[E]["fields"]>>;

/** 例外の名前の形（docs/specs/T-64-log-allowlist.md「3.」の errorName） */
export const ERROR_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const LABEL_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
export { APP_VERSION_PATTERN };
