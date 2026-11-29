-- T-63 監査ログ（docs/specs/T-63-audit-log.md の「データ」）
-- ID と決まった値だけを持つ。メールアドレス・名前・IP アドレス・ブラウザの情報・トークンは入れない。
-- アプリからは足すだけ（apps/api/src/shared/audit.ts）。消すのは30日の掃除だけ
CREATE TABLE audit_events (
  id TEXT PRIMARY KEY,                -- UUID
  occurred_at INTEGER NOT NULL,       -- ミリ秒（UTC）
  action TEXT NOT NULL CHECK (action IN (
    'session_started', 'sessions_revoked', 'calendar_connected', 'calendar_disconnected',
    'sharing_changed', 'account_withdrawn'
  )),
  actor_id TEXT NOT NULL,             -- 操作した利用者の ID。users への外部キーは付けない（CASCADE で消えないように）
  session_id TEXT,                    -- 操作したセッションの ID（ないときは NULL）
  subject_id TEXT,                    -- 公開設定の相手の利用者の ID（sharing_changed だけ）
  provider TEXT CHECK (provider IN ('google', 'apple', 'line', 'e2e')),
  reason TEXT CHECK (reason IN ('logout', 'logout_all', 'reuse')),
  visible INTEGER CHECK (visible IN (0, 1))
);
CREATE INDEX audit_events_occurred_at ON audit_events (occurred_at);
CREATE INDEX audit_events_actor ON audit_events (actor_id, occurred_at);

-- 追記専用：UPDATE はいつも止め、データベースの今の時刻から29日より新しい行の DELETE を止める
-- （掃除は30日。アプリとデータベースの時計のずれで掃除の文が止まらないよう1日あける）。本番で外さない（docs/runbooks/monitoring.md）
CREATE TRIGGER audit_events_no_update BEFORE UPDATE ON audit_events
BEGIN SELECT RAISE(ABORT, 'audit_events is append-only'); END;

CREATE TRIGGER audit_events_no_early_delete BEFORE DELETE ON audit_events
WHEN OLD.occurred_at >= (CAST(strftime('%s', 'now') AS INTEGER) - 29 * 86400) * 1000
BEGIN SELECT RAISE(ABORT, 'audit_events is append-only'); END;
