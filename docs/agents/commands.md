# コマンド（旧 CLAUDE.md「コマンド」）

- `pnpm dev`：ローカル起動（API＝wrangler dev :8787、Web＝vite :5173。`/api` はviteがAPIへ中継）
- `pnpm test <path>`：単体テスト（Vitest。apiはWorkersのランタイム上で動く）。全体ではなく関係するファイルだけ実行する
- `pnpm e2e`：E2Eテスト（Playwright。APIを `--env e2e` で、Webをviteで自動起動する）
- `pnpm typecheck` / `pnpm lint`（ESLint。`pnpm lint --fix` で自動修正）
- `pnpm db:migrate:local`：D1マイグレーション（`apps/api/migrations/`）をローカルに適用
- `pnpm --filter ios build`：iOS のアプリ用に画面をビルドし（`vite build --mode app`）、Xcode のプロジェクト（`apps/ios`）に写す。TestFlight への送信は GitHub Actions の `ios` を手動で起動する
- `pnpm --filter api build:prod`：本番のビルド（`wrangler deploy --dry-run`。デプロイはしない）


## 検証ゲート（何が、いつ、機械的に回るか）

| ゲート | 編集の直後 | 手元で完了前 | CI（PR・main への push） |
| --- | --- | --- | --- |
| lint（ESLint） | Claude Code のフック `scripts/agent-hooks/lint-edited.mjs` が、編集したファイルだけに `--fix` をかけ、残ったエラーを返す | `pnpm lint` | `ci` の `unit` |
| 型チェック | なし（全体で数十秒かかるため） | `pnpm typecheck` | `ci` の `unit` |
| 単体テスト | なし | `pnpm test <path>`（関係するファイルだけ） | `ci` の `unit`（全体）と `require-unit-tests`（実装PRにテストの変更があるか） |
| 本番のビルド | なし | `pnpm --filter api build:prod` | `ci` の `unit` |
| E2E | なし | `pnpm e2e` | `e2e`（main への PR と main への push） |
| 秘密・適用済みマイグレーションの保護 | フック `.claude/hooks/protect-files.sh` が編集を止める | ― | ― |
| フォーマッタ | なし（Prettier などは入れていない。書式は ESLint とレビューで揃える） | ― | ― |

- フックがエラーを返したら、その場で直してから次の編集へ進む
- Codex など、フックのないエージェントは、編集したら `npx eslint <変更したファイル>` を自分で実行する
