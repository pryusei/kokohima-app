-- T-38 輪のリンク（docs/specs/T-38-ring-link.md「データ」）。日時はすべてUnixミリ秒
-- 新しい表だけで、既存のデータは変えない。users の行は退会でも残るので、退会の削除は CASCADE に頼らず文で消す（T-16）

-- 輪と輪のリンク。トークンはハッシュだけを持つ。期限から30日で、止めたものも毎分の掃除で消す（T-17）
CREATE TABLE rings (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX rings_token_hash ON rings (token_hash);
-- 作る回数の上限（招待リンクとあわせて数える）
CREATE INDEX rings_owner_created ON rings (owner_id, created_at, id);
-- 掃除
CREATE INDEX rings_expires ON rings (expires_at);

-- 輪に入った人（作った人を含む）。抜けたら left_at、外されたら removed_at を入れ、行は輪が消えるまで残す
CREATE TABLE ring_members (
  ring_id TEXT NOT NULL REFERENCES rings(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ref TEXT NOT NULL,
  connects INTEGER NOT NULL,
  joined_at INTEGER NOT NULL,
  left_at INTEGER,
  removed_at INTEGER,
  PRIMARY KEY (ring_id, user_id)
);
CREATE UNIQUE INDEX ring_members_ref ON ring_members (ref);
-- 閲覧者の輪の一覧
CREATE INDEX ring_members_user_joined ON ring_members (user_id, joined_at, ring_id);

-- この輪で新しくできた友達の組（両方向の2行）。外すときに、どの友達を消すかを決めるためだけに使う
CREATE TABLE ring_connections (
  ring_id TEXT NOT NULL REFERENCES rings(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  friend_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  join_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (ring_id, user_id, friend_id)
);
-- 友達の解除・ブロックのときの掃除
CREATE INDEX ring_connections_user_friend ON ring_connections (user_id, friend_id);
