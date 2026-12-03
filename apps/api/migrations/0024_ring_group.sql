-- T-68 グループ（docs/specs/T-68-ring-group.md「データ」）。日時はすべてUnixミリ秒
-- T-38 の輪のマイグレーションのあと。新しい表と索引だけで、既存のデータは変えない

-- グループの作成と新しいリンクの記録。作る回数の上限（招待リンクとあわせて24時間20本）を数えるためだけの行で、
-- rings を消しても残る（グループをなくしても本数は戻らない）。24時間を過ぎたら毎分の掃除で消す
CREATE TABLE ring_link_issues (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);
CREATE INDEX ring_link_issues_owner_created ON ring_link_issues (owner_id, created_at);

-- 今あるグループの作成も数に入れる（直近24時間の分だけが数に効く。古い行は掃除で消える）
INSERT INTO ring_link_issues (id, owner_id, created_at) SELECT id, owner_id, created_at FROM rings;

-- 抜けた行の掃除（抜けてから30日）
CREATE INDEX ring_members_left ON ring_members (left_at) WHERE left_at IS NOT NULL AND removed_at IS NULL;
