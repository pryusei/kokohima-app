# AGENTS.md — kokohima-app

ここ暇（kokohima.app）の開発を AI エージェント（Codex / Claude Code 等）が行うときの規約。このファイルと `docs/specs/` の仕様書が食い違う場合は、仕様書を優先する。
Claude Code は `CLAUDE.md` も読む。禁止事項と詳細ルール（`docs/agents/`）は両方に共通。

## プロジェクト概要

- ここ暇：友達と空き時間を共有する PWA。「『今ひま？』と聞かなくても、暇が合えば会える世界」がビジョン
- ミッション：「『誘いたいのに、誘えない』をなくす」
- 値観：①気まずさを作らない ②誘う勇気を軽くする ③気まずさを売らない ④数字は正直に
- 構成：`apps/api`（Hono + Workers + D1。マイグレーションは `apps/api/migrations/`）／`apps/web`（React + Vite）／`packages/shared`（共有コード。`retention.ts` 等）／`docs/specs/`（仕様書。T-番号で管理）

## 作業を始めるとき

- `docs/agents/handoff.md` の手順で、ブランチ・開いている PR・進捗ファイル（`docs/progress/<タスクID>.md`）を確かめてから始める

## 禁止事項

- **本番デプロイはオーナーのみ**（`pnpm --filter api deploy:prod`）。AI がデプロイしてはいけない
- **作業は PR の作成まで。マージはしない**（マージ判断はオーナーと司令塔 Muse）
- 仕様書 PR と実装 PR を分ける。実装はマージ済みの仕様書に厳密に従い、仕様にない機能を足さない
- API を追加・変更して「他人の ID では取得・更新できない」テストを欠かさない
- 保存する情報・外に渡すもの・委託先・Cookie・保存期間を変えて、プライバシーポリシー・`apps/web/landing.html`・`packages/shared/src/retention.ts` を同じ PR で直さないままにしない
- セキュリティ（閲覧者ID・区別させない応答・トークン・秘密・ログ・予定の中身）は `docs/agents/security.md` を例外なく守る
- 数字（登録数・再生数など）を推測で書かない

## コマンド

- テスト：`pnpm test`（対象を絞る場合は `pnpm test <path>`）
- 型チェック：`pnpm typecheck`
- Lint：`npx eslint <変更したファイル>`（ファイルを編集したらその都度実行する。Claude Code はフックが自動で回す）
- ほかのコマンドと検証ゲートの一覧：`docs/agents/commands.md`

## テストについて

- AI が自分の変更のために書いたテストは実装をなぞるだけになりやすいので、理由がない限り追加しない。追加する場合は、仕様の受け入れ条件・境界条件・セキュリティ上の性質など、実装とは独立に意味のある検証に限る。仕様書で E2E の対象にした流れは E2E テストも追加・更新する

## 詳細

- PR の作り方（ブランチ名・PR 本文・人のレビュー）、文体・表記、仕様書と PR の流れ、報告の書き方：`docs/agents/workflow.md`
- アーキテクチャ：`docs/agents/architecture.md`／セキュリティ：`docs/agents/security.md`／UI：`docs/agents/ui.md`
