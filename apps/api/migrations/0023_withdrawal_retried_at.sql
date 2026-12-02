-- 退会の後始末を毎分の掃除が最後に呼び直した時刻（docs/specs/T-16-withdrawal.md「データ」、決定事項12。pryusei/kokohima-app#113）。日時はUnixミリ秒
-- NULL なら呼び直していない。カレンダーの一時的な失敗で終わらない同じ人だけを呼び直し続けて、ほかの人の後始末を止めないようにする
ALTER TABLE users ADD COLUMN withdrawal_retried_at INTEGER;
