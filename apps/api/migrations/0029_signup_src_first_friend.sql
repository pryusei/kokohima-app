-- サインアップの流入元と、初めて友達ができた時刻（docs/specs/T-92-signup-src-first-friend.md。Issue #346）
-- signup_src：登録したときの来た元（packages/shared の SRC_SOURCES の値だけ。未指定・不正は NULL）。既存の行は NULL のまま
ALTER TABLE users ADD COLUMN signup_src TEXT;
ALTER TABLE oauth_transactions ADD COLUMN signup_src TEXT;
-- first_friend_at：初めて友達ができた時刻（ミリ秒）。解除・ブロックしても、もう一度友達になっても変えない
ALTER TABLE users ADD COLUMN first_friend_at INTEGER;
-- 今ある友達の行から埋める（解除・ブロックで消えた友達は分からないので、計測はこのマイグレーションを当てた日から数える）
UPDATE users SET first_friend_at = (SELECT MIN(created_at) FROM friendships WHERE user_id = users.id)
  WHERE first_friend_at IS NULL AND withdrawn_at IS NULL;
