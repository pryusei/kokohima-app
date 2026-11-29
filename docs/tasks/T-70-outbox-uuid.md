# T-70 募集の outbox の行の ID を UUID の形にそろえる

## 目的
募集の作成で宛先ごとに書く `BroadcastSent` の outbox の行の ID を、ほかの outbox の行と同じ `crypto.randomUUID()` にする。T-64 のログで `id` が `uuid` の型に合わず落ちる（`rejectedFields: 1`）のをなくし、失敗した行を追えるようにする。

## 関係する要件
- NF（ログに個人情報を出さない・運用で気づける）
- 仕様書：docs/specs/T-70-outbox-uuid.md
- T-05、T-17、T-64

## スコープ
- やること：
  - `apps/api/src/invitation/infra/broadcastRepository.ts` の `insertBroadcast` で、`BroadcastSent` の行の ID を JS 側の `crypto.randomUUID()` で作り、同じ batch の文に bind する
  - `INSERT INTO outbox` の ID を SQL の乱数で作る書き方が戻らないことを確かめる、ソースを読む単体テスト
- やらないこと（スコープ外）：
  - すでにある32桁の ID の行の書き換え・移行
  - ログの `uuid` の型をゆるめること
  - ほかの outbox の行・ほかの表の ID（すでに `crypto.randomUUID()`）

## 受け入れ条件
- [ ] 仕様書の「振る舞い」の1〜3のとおりに動く
- [ ] 新しく書く `BroadcastSent` の行の `id` が小文字の UUID の形で、`job_failed`・`job_dead_lettered` で `id` が落ちない
- [ ] 「他人のIDでは取得できない」今のテストがそのまま通る
- [ ] 単体テストが追加され、通る
- [ ] 仕様書とコードに齟齬がない（T-05 の作成の batch の「3.」を同じ PR で直した）
- [ ] typecheck・lint・関係するテスト・本番のビルドが通る

## 仕様書
- docs/specs/T-70-outbox-uuid.md

## 参考
- 関係するスキル：invitation-domain
- 見つけた場所：T-64 実装PR #263 のレビュー
