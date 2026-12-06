-- KPI のコホート集計（docs/specs/T-100-kpi-cohort-sql.md）。登録の時刻の範囲で利用者を絞るための索引
CREATE INDEX users_created_at ON users (created_at);
