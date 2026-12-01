-- T-85 登録までの間を数える（docs/specs/T-85-signup-funnel.md の「データ」）
-- 日ごとの数だけを持つ。利用者・セッション・端末に結び付く列は持たない（IP アドレス・Cookie・User-Agent・URL のクエリは入れない）。
-- 値はすべて決めた一覧のどれか（analytics/domain/loginFunnel.ts）。掃除は T-83 と同じく day < ?（400日）

CREATE TABLE login_funnel_daily_counts (
  day TEXT NOT NULL,       -- 日本時間の日付 'YYYY-MM-DD'
  step TEXT NOT NULL,      -- 'login_view' | 'auth_start' | 'callback_ok' | 'callback_fail'
  provider TEXT NOT NULL,  -- login_view は ''。ほかは 'google' | 'line' | 'apple'
  detail TEXT NOT NULL,    -- login_view は from。callback_ok は 'new' か 'existing'。callback_fail は失敗の理由。auth_start は ''
  browser TEXT NOT NULL,   -- 'line' | 'x' | 'instagram' | 'tiktok' | 'facebook' | 'normal'
  count INTEGER NOT NULL,
  PRIMARY KEY (day, step, provider, detail, browser)
);
