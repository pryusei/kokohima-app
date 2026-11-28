# T-64 ログの許可リスト（共通のロガー）

## 目的
API のログに出してよい項目が、仕様書ごとの禁止事項としてしか決まっていない。`apps/api/src` の35か所の `console.*` が、それぞれ JSON を組み立てている。`event` ごとに出してよい項目と値の型を1か所に決め、それ以外を落とす共通のロガーに置き換える。個人情報やトークンを出すコードを、型チェック・lint・テストで機械的に止める。

## 関係する要件
- NF-02・NF-03（監視）、CLAUDE.md「セキュリティ」
- issue：#87
- 仕様書：docs/specs/T-64-log-allowlist.md
- T-13、T-12（ログの一覧）、T-18

## スコープ
- やること：
  - `apps/api/src/shared/log/`（許可リスト `LOG_EVENTS` と `logEvent`）
  - 今の `console.*` と2つの `log()` を、出力を変えずに `logEvent` に置き換える
  - enum の定数 `CRON_STEPS`・`OUTBOX_TYPES`・`RATE_LIMIT_GROUPS`（`contact_messages`・`reports` を足す）と、それを使う引数の型
  - ESLint の `no-restricted-globals`（`console`）と `no-restricted-properties`（`globalThis.console`・`self.console`）（`apps/api/src`。ロガーとテストを除く）
  - 単体テスト（落とすこと、許可リストの `event` がコードに現れること、Monitors が絞る値が定数に入っていること、lint の設定）
  - T-13・T-12・T-18 の仕様書、CLAUDE.md、`new-api-endpoint` スキル、`security-reviewer` サブエージェントを直す
- やらないこと（スコープ外）：
  - 画面（`apps/web`）のログ、`apps/api/scripts/`
  - 今の `event`・項目の名前を揃え直すこと
  - `requestId` をすべてのログに自動で付けること

## 受け入れ条件
- [ ] `apps/api/src` に、ロガーとテストのほかに `console` がない（lint で止まり、lint の設定の単体テストがある）
- [ ] 許可リストにない項目と、型に合わない値が出ないことの単体テストがある
- [ ] Monitors と手順書が絞る `step`・`type`・`group` の値が定数に入っていて、ログに出る
- [ ] 今のログのテストが通る（出力が変わらない）
- [ ] 単体テストが追加され、通る
- [ ] 仕様書とコードに齟齬がない（T-13・T-12・T-18 も直した）
- [ ] typecheck・lint・関係するテスト・本番のビルドが通る

## 仕様書
- docs/specs/T-64-log-allowlist.md
