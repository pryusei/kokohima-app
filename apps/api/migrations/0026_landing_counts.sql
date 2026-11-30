-- T-83 紹介のページの流入元と登録した数を日ごとに数える（docs/specs/T-83-landing-source-count.md の「データ」）
-- 日ごとの数だけを持つ。利用者・セッション・端末に結び付く列は持たない（IP アドレス・Cookie・User-Agent・Referer の URL は入れない）。
-- 掃除は day < ?（主キーの先頭が day なので、インデックスを足さない）。400日より前の日の行を消す

CREATE TABLE landing_daily_counts (
  day TEXT NOT NULL,              -- 日本時間の日付 'YYYY-MM-DD'
  page TEXT NOT NULL,             -- 'landing' か 'gacha'
  source TEXT NOT NULL,           -- 来た元の種類（analytics/domain/landingSource.ts の LANDING_SOURCES）
  host TEXT NOT NULL DEFAULT '',  -- source が 'other' のときだけ、来たサイトのドメイン。ほかは ''
  views INTEGER NOT NULL,         -- ページを返した数
  PRIMARY KEY (day, page, source, host)
);

CREATE TABLE signup_daily_counts (
  day TEXT NOT NULL,        -- 日本時間の日付 'YYYY-MM-DD'
  route TEXT NOT NULL,      -- 'handoff'（招待リンク・輪のリンク・誘いのリンクから）か 'other'
  signups INTEGER NOT NULL, -- 新しく作った利用者の数
  PRIMARY KEY (day, route)
);
