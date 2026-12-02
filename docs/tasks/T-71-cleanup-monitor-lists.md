# T-71 掃除の上限の監視とテストの一覧の漏れを直す

## 目的
上限つきの掃除（`runCappedStep`）が上限に届き続けたときに、どの段でも `cleanup_capped_minutely`・`cleanup_capped_15min` のモニターが鳴るようにする。並びの漏れを直し、段を足したときに並びへ足し忘れたら単体テストで落ちるようにする。

## 関係する要件
- NF-02・NF-03（監視）
- T-17「9.」（`cleanup_capped` と2つのモニター）、T-13「4.」、T-64（`CRON_STEPS` の定数のテスト）

## スコープ
- やること：
  - 手順書（docs/runbooks/monitoring.md「1-3.」）の `cleanup_capped_minutely` の並びに `cleanup_wish_posts`・`cleanup_wish_suggestion_attempts` を足す
  - T-13「4.」と T-17「9.」の並びを、手順書への参照にする（推奨。採らないときは同じ2つを足す）
  - `runCappedStep` の段と手順書の2つの並びを突き合わせる単体テストを足す
  - `log.test.ts` の「`CRON_STEPS` に手順書の step が入っている」を、手順書から読んだ名前で確かめる形にする（`cleanup_audit_events` の漏れも直る）
  - 行きたいの2つの段が上限で `cleanup_capped` を出す単体テスト
  - T-12・T-17・T-22・T-29・T-64 の step の名前とテスト計画を、今のコードに合わせる
- やらないこと（スコープ外）：
  - Monitors の設定をコードにすること、閾値とモニターの数の見直し
  - `runStep` の段に上限のログを付けること

## 受け入れ条件
- [ ] `runCappedStep` で動く毎分の段がすべて `cleanup_capped_minutely` に、15分ごとの段がすべて `cleanup_capped_15min` にあり、並びにあってコードにない名前がない（単体テストで確かめる）
- [ ] 並びにない段を足すと、単体テストが落ちる
- [ ] 手順書の2つの並びの名前が、すべて `CRON_STEPS` に入っている（単体テストで確かめる）
- [ ] ログの形・閾値・API の応答は変わらない
- [ ] 単体テストが追加され、通る
- [ ] 仕様書とコードに齟齬がない（仕様の変更は仕様書に反映済み）
- [ ] typecheck・lint・関係するテストが通る
- [ ] マージのあと、人が管理画面の `cleanup_capped_minutely` の条件を手順書と同じにした

## 仕様書
- docs/specs/T-71-cleanup-monitor-lists.md（仕様書PRとして先に追加し、マージ後に実装PRを作る）

## 参考
- 関係する仕様書：T-12、T-13、T-17、T-22、T-29、T-63、T-64
- 関係する手順書：docs/runbooks/monitoring.md
- 開いている PR で段が増えるもの：#269（T-38）、#271（T-48）、#272（T-37）、#277（T-68）
