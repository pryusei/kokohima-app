# AGENTS.md — kokohima-app

ここ暇（kokohima.app）の開発を AI エージェント（Codex / Claude Code 等）が行うときの規約。このファイルと `docs/specs/` の仕様書が食い違う場合は、仕様書を優先する。

## プロジェクト概要

- ここ暇：友達と空き時間を共有する PWA。「『今ひま？』と聞かなくても、暇が合えば会える世界」がビジョン
- ミッション：「『誘いたいのに、誘えない』をなくす」
- 値観：①気まずさを作らない ②誘う勇気を軽くする ③気まずさを売らない ④数字は正直に

## 構成

- `apps/api`：Hono + Cloudflare Workers + D1（SQLite）。マイグレーションは `apps/api/migrations/`
- `apps/web`：React + Vite
- `packages/shared`：共有コード（`retention.ts` 等）
- `docs/specs/`：仕様書。タスク番号（T-番号）で管理する

## コマンド

- テスト：`pnpm test`（対象を絞る場合は `pnpm test <path>`）
- 型チェック：`pnpm typecheck`
- Lint：`npx eslint <変更したファイル>`
- **本番デプロイはオーナーのみ**（`pnpm --filter api deploy:prod`）。AI がデプロイしてはいけない

## 進め方（必須）

- 仕様書 PR と実装 PR を分ける。実装はマージ済みの仕様書に厳密に従い、仕様にない機能を足さない
- ブランチ名：`feat/T-<番号>-<slug>`／`fix/<issue番号>-<slug>`／`spec/T-<番号>-<slug>`
- 実装 PR には単体テストを追加する。仕様書で E2E の対象にした流れは E2E テストも追加・更新する
- API を追加・変更する場合は「他人の ID では取得・更新できない」テストを必ず含める
- 保存する情報・外に渡すもの・委託先・Cookie・保存期間を変える場合は、同じ PR で次をすべて直す（根拠：`docs/specs/T-19-privacy-terms.md`「9.」）
  - プライバシーポリシー（`/privacy`。11. の英語の段落を含む）
  - `apps/web/landing.html`
  - `packages/shared/src/retention.ts`
- PR 本文には次を書く：判断してほしいこと／種類（仕様書 PR か実装 PR か）／タスク・仕様書への参照／変更内容／確認チェックリスト／実行したコマンドと結果
- 認証・認可・暗号・外部連携を含む変更は、PR 本文の「人のレビューが必須の変更」にチェックする
- **作業は PR の作成まで。マージはしない**（マージ判断はオーナーと司令塔 Muse）

## 文体・表記

- UI 文言・仕様書・PR 本文は日本語
- ユーザーに見える文言は「気まずさを作らない」トーンで。煽り・圧のある表現を使わない
- 数字（登録数・再生数など）を推測で書かない。確認できた事実だけを書く
