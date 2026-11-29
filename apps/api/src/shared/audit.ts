import { RETENTION, RETENTION_UNIT_MS } from "@kokohima/shared";

// 監査ログ（docs/specs/T-63-audit-log.md）。アプリのコードで audit_events を書くのは、このファイルの
// INSERT（auditStatement）と30日の掃除の DELETE（deleteExpiredAuditEvents）だけ。UPDATE・SELECT・ほかの DELETE は置かない
// （追記専用。ソースを読むテストで確かめる）。中身はログに出さない

type Base = { actorId: string; occurredAt: number };

/** 記録の種類ごとに入る値（仕様書「データ」の列ごとに入る値の表） */
export type AuditEvent = Base &
  (
    | { action: "session_started"; sessionId: string; provider: "google" | "apple" | "line" | "e2e" }
    | { action: "sessions_revoked"; sessionId: string; reason: "logout" | "logout_all" | "reuse" }
    | { action: "calendar_connected"; provider: "google" }
    | { action: "calendar_disconnected"; sessionId: string; provider: "google" }
    | { action: "sharing_changed"; sessionId: string; subjectId: string; visible: boolean }
    | { action: "account_withdrawn"; sessionId: string }
  );

/**
 * 記録を書く条件。状態を変える文の WHERE を EXISTS で書いたもの（固定の SQL の断片と bind の値だけで組み立てる）。
 * bind は名前のない `?` だけを使い、params の数と合わせる
 */
export type AuditCondition = { sql: string; params: unknown[] };

/**
 * 記録を1行足す D1 の文。状態を変える文と同じ `d1.batch` に入れる（変更の文の前に置き、条件を満たすときだけ書く。
 * session_started だけはセッションの INSERT のあと）
 */
export function auditStatement(d1: D1Database, event: AuditEvent, condition: AuditCondition): D1PreparedStatement {
  if (/\?\d/.test(condition.sql) || (condition.sql.match(/\?/g)?.length ?? 0) !== condition.params.length) {
    throw new Error("auditStatement expects anonymous ? placeholders matching params");
  }
  const sessionId = "sessionId" in event ? event.sessionId : null;
  const subjectId = event.action === "sharing_changed" ? event.subjectId : null;
  const provider = "provider" in event ? event.provider : null;
  const reason = event.action === "sessions_revoked" ? event.reason : null;
  const visible = event.action === "sharing_changed" ? (event.visible ? 1 : 0) : null;
  return d1
    .prepare(
      `INSERT INTO audit_events (id, occurred_at, action, actor_id, session_id, subject_id, provider, reason, visible)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${condition.sql}`,
    )
    .bind(
      crypto.randomUUID(),
      event.occurredAt,
      event.action,
      event.actorId,
      sessionId,
      subjectId,
      provider,
      reason,
      visible,
      ...condition.params,
    );
}

/** 起きてからこれを過ぎた記録を消す（ちょうど30日の行は残す。退会しても消さない） */
export const AUDIT_EVENTS_RETENTION_MS = RETENTION.auditEventsDays * RETENTION_UNIT_MS.day;

/** 30日の掃除：occurredBefore より前に起きた記録を、古い順に limit 行まで消す。消した数 */
export async function deleteExpiredAuditEvents(d1: D1Database, occurredBefore: number, limit: number) {
  const r = await d1
    .prepare(
      `DELETE FROM audit_events WHERE id IN (
         SELECT id FROM audit_events WHERE occurred_at < ?1 ORDER BY occurred_at LIMIT ?2
       )`,
    )
    .bind(occurredBefore, limit)
    .run();
  return r.meta.changes;
}
