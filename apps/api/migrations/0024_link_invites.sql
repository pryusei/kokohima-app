-- T-37 誘いから始まる招待（docs/specs/T-37-invite-from-invitation.md「データ」）。日時は Unix ミリ秒
-- 誘いのリンク：まだ友達でない1人への「ここどう？」。最初に返事した1人で使い切る。
-- トークンは SHA-256 のハッシュ（base64url）だけを保存する。
-- 返事が来た・無効にしたときは area・message・url を NULL にする（中身は返事でできた誘いに移るか、要らなくなる）。
-- 返事が来た・無効にした・期限が過ぎたリンクは、作ってから24時間を過ぎたら毎分の掃除で行ごと消す（T-17）

CREATE TABLE link_invites (
  id TEXT PRIMARY KEY NOT NULL,
  sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  area TEXT,
  message TEXT,
  url TEXT,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  claimed_at INTEGER,
  -- 使い切った遷移の値。同じ batch の後続の文が EXISTS で「この返事で使い切ったか」を確かめる
  claim_id TEXT,
  -- 返事でできた誘い（誘いが掃除で消えたら NULL）
  direct_invite_id TEXT REFERENCES direct_invites(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);
-- 送り手の一覧と、上限（24時間の送信・返事待ちの本数）を数える
CREATE INDEX link_invites_sender ON link_invites (sender_id, created_at, id);
-- 掃除（作ってから24時間を過ぎた行を読む）
CREATE INDEX link_invites_created ON link_invites (created_at);
-- 誘いが掃除で消えたときの SET NULL の子の検索
CREATE INDEX link_invites_direct_invite ON link_invites (direct_invite_id);

-- 誘いのリンクの返事でできた誘いの印。送信の上限で二重に数えない（リンクを作ったときに数えている）
ALTER TABLE direct_invites ADD COLUMN from_link INTEGER NOT NULL DEFAULT 0;
