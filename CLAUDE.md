# ここ暇

友達を誘う気まずさをなくすPWA。Cloudflare Workers上のTypeScriptモジュラーモノリス（pnpmモノレポ：apps/web＝React＋Vite、apps/api＝Hono、packages/shared＝Zodスキーマと型）。
仕様の正は `docs/requirements.md` と `docs/specs/`。仕様書とコードは常に一致させ、仕様書に書かれていない振る舞いを実装しない。
IMPORTANT: チャットの返事・報告・PRの説明・コミットは、すべて日本語で書く。結論が3行を超えるか、表を使う報告はHTML1枚にする（`docs/agents/workflow.md`「報告の書き方」）。

## 作業を始めるとき
1. `docs/agents/handoff.md` の手順で、ブランチ・開いているPR・進捗ファイル（`docs/progress/<タスクID>.md`）を確かめる
2. 触る場所の詳細ルール（下の「詳細」）と、関係するスキル（`invitation-domain`・`api-conventions`・`infra-change` など）を読む

## 禁止事項（例外なし）
- IMPORTANT: `domain/` から Cloudflare・D1・Hono・fetch を import しない。状態遷移を集約のメソッドの外で行わない
- 外部連携（通知・OGP・カレンダー書き込み）を API ハンドラから直接呼ばない（outbox 経由。例外は architecture.md）
- IMPORTANT: データ取得から閲覧者IDの引数と、友達関係・公開設定の SQL の条件を外さない。API を追加・変更したら「他人のIDでは取得・更新できない」テストを欠かさない
- 「見せない相手」「暇がない相手」、募集の応答者の有無を、レスポンスの形・項目・エラーで区別させない
- アクセストークンをメモリ以外（localStorage・sessionStorage など）に置かない
- 秘密情報を `wrangler secret` 以外で扱わない（例外：App Store Connect の API キーは GitHub の Environment `ios-release` だけ）。`.dev.vars` をコミットしない
- 個人情報・トークン・カレンダーの認証情報をログ・エラーに出さない。API のログを `logEvent` 以外で出さない（出す項目は許可リストに足す）
- 予定の中身（タイトル・場所・参加者）を取得・保存しない（空き／埋まりのみ）
- `terraform apply`・`wrangler deploy`・本番の D1 マイグレーションを実行しない
- 断り・期限切れ・キャンセルに赤やエラー色を使わない。Tailwind の既定の色を直書きしない
- IMPORTANT: 仕様書PRと実装PRを1つにまとめない。単体テストを追加しない実装PRを出さない
- 完了と言う前の typecheck・lint・関連テストを省かない（コマンドと結果を示す）

## 主要コマンド
- `pnpm dev`：ローカル起動（API :8787、Web :5173）
- `pnpm test <path>`：単体テスト（全体ではなく関係するファイルだけ）
- `pnpm typecheck` / `pnpm lint`（`--fix` で自動修正）/ `pnpm e2e`
- マイグレーション・iOS・本番のビルドは `docs/agents/commands.md`

## 検証ゲート
- 編集の直後：フックが、編集したファイルに ESLint（`--fix`）をかけ、残ったエラーを返す。返ってきたら直してから先へ進む
- 完了の前：`pnpm typecheck`・`pnpm lint`・関係する `pnpm test <path>`
- PR：CI が型チェック・lint・単体テスト・本番のビルド・テストの追加の有無・E2E を回す（一覧は `docs/agents/commands.md`）

## 詳細（旧 CLAUDE.md の節 → 移した先）
- コマンド → `docs/agents/commands.md`（検証ゲートの一覧も）
- アーキテクチャ → `docs/agents/architecture.md`
- セキュリティ → `docs/agents/security.md`
- UI → `docs/agents/ui.md`
- 仕様書とPRの流れ・テスト・進め方・報告の書き方 → `docs/agents/workflow.md`
- 作業開始時の確認・進捗ファイル・コンパクション時に残すもの → `docs/agents/handoff.md`
