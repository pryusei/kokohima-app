-- T-89 輪の中の解除の記録（docs/specs/T-89-ring-rejoin-session.md「データ」）
-- 新しい表だけで、既存のデータは変えない（さかのぼって記録しない。決めたこと6）

-- 同じ輪にいる2人が友達を解除・ブロックした組。その輪では2人はもう友達にならない。
-- どちらがしたか・いつしたかは持たない（決めたこと4）。輪の掃除（T-17）で CASCADE で一緒に消える。
-- 退会では users の行が残るので、CASCADE に頼らず文で消す（T-16）
CREATE TABLE ring_unfriended_pairs (
  ring_id TEXT NOT NULL REFERENCES rings(id) ON DELETE CASCADE,
  user_low TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_high TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (ring_id, user_low, user_high),
  CHECK (user_low < user_high)
);
-- 退会で本人の行を消すため
CREATE INDEX ring_unfriended_pairs_low ON ring_unfriended_pairs (user_low);
CREATE INDEX ring_unfriended_pairs_high ON ring_unfriended_pairs (user_high);
