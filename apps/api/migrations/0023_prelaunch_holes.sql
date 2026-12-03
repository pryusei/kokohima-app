-- T-48 公開の前に塞ぐ上限と秘匿の穴（docs/specs/T-48-prelaunch-holes.md「データ」）

-- 行きたいのAI提案の1人の上限を、退会しても戻らない鍵で数える（「振る舞い 1.」）。
-- subject_key は HMAC-SHA256(LIMIT_KEY, provider:sub)。退会でも残し、今の掃除（UTC で3日より前の行）でいっしょに消える。
-- この列より前の行は NULL のまま（どの人の数にも入らない。3日で掃除される）
ALTER TABLE wish_suggestion_attempts ADD COLUMN subject_key TEXT;
CREATE INDEX wish_suggestion_attempts_subject_created ON wish_suggestion_attempts (subject_key, created_at);

-- 1日の数（「振る舞い 3.」）。scope は数えるものの種類（今は avatar_upload）、key は数える相手（利用者 ID）、day は UTC の日付。
-- 掃除（T-17）で UTC の3日より前の行を消し、退会（T-16）で本人の行を消す
CREATE TABLE daily_counts (
  scope TEXT NOT NULL,
  key TEXT NOT NULL,
  day TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (scope, key, day)
);
-- 掃除（day で古い行を探す）
CREATE INDEX daily_counts_day ON daily_counts (day);
