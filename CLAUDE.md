# ここ暇

友達を誘う気まずさをなくすPWA。Cloudflare Workers上のTypeScriptモジュラーモノリス。
スタック：pnpmモノレポ（apps/web＝React＋Vite、apps/api＝Hono、packages/shared＝Zodスキーマと型）、D1＋Drizzle、TanStack Query、Vitest（単体）、Playwright（E2E）、jose。
仕様の正は `docs/requirements.md` と `docs/specs/`。仕様書とコードは常に一致させる。

## コマンド
- `pnpm dev`：ローカル起動（API＝wrangler dev :8787、Web＝vite :5173。`/api` はviteがAPIへ中継）
- `pnpm test <path>`：単体テスト（Vitest。apiはWorkersのランタイム上で動く）。全体ではなく関係するファイルだけ実行する
- `pnpm e2e`：E2Eテスト（Playwright。APIを `--env e2e` で、Webをviteで自動起動する）
- `pnpm typecheck` / `pnpm lint`（ESLint。`pnpm lint --fix` で自動修正）
- `pnpm db:migrate:local`：D1マイグレーション（`apps/api/migrations/`）をローカルに適用
- `pnpm --filter ios build`：iOS のアプリ用に画面をビルドし（`vite build --mode app`）、Xcode のプロジェクト（`apps/ios`）に写す。TestFlight への送信は GitHub Actions の `ios` を手動で起動する
- `pnpm --filter api build:prod`：本番のビルド（`wrangler deploy --dry-run`。デプロイはしない）

## アーキテクチャ
- `apps/api/src/<context>/{domain,application,infra}`。contextは invitation / availability / social / wish / calendar / notification / link-preview / identity / contact
- IMPORTANT: `domain/` はCloudflare・D1・Hono・fetchをimportしない。純粋なTypeScriptに保つ
- 状態遷移は集約のメソッド経由のみ。D1の更新は `WHERE status = ?` の条件付きUPDATEにする
- 外部連携（通知・OGP・カレンダー書き込み）はoutboxテーブル経由でQueuesへ。APIハンドラから直接呼ばない（例外は、本人がその場で待つ読み取り：カレンダーの空きの候補（T-06）と行きたいのAI提案（T-29））
- 誘い・募集のルールは `invitation-domain` スキルを読んでから触る
- 入力検証のZodスキーマは `packages/shared` に置き、APIとフロントで共有する
- APIのパス・ID・日時・ページング・エラー形式は `api-conventions` スキルに従う
- インフラは `infra/terraform`（Cloudflareのリソース）とwranglerの設定（Workers）でコード管理する。変更は `infra-change` スキルに従い、apply・deploy は実行しない

## セキュリティ（例外なし）
- IMPORTANT: データ取得は必ず閲覧者IDを引数に取り、友達関係と公開設定の条件をSQLに組み込む。新しいAPIには「他人のIDでは取得できない」テストを必ず書く
- 「見せない相手」と「暇がない相手」、募集の応答者の有無を、レスポンスの形・項目・エラーで区別できないようにする
- アクセストークンはメモリのみ。localStorage・sessionStorageに保存しない
- 秘密情報は `wrangler secret` だけで扱う。`.dev.vars` はコミットしない。例外：CI から Apple に送る鍵（App Store Connect の API キー）は GitHub の Environment `ios-release` だけに置く（docs/specs/T-72-ios-app.md 決めたこと12）
- ログとエラーメッセージに、個人情報・トークン・カレンダーの認証情報を出さない
- API のログは `apps/api/src/shared/log/` の `logEvent` だけで出す。出す項目は許可リスト（docs/specs/T-64-log-allowlist.md）に足す
- 予定の中身（タイトル・場所・参加者）は取得も保存もしない。空き／埋まりのみ
- コードベース全体の監査は `security-audit` スキルで行う（各PRの差分は `security-reviewer` サブエージェント）。出力先は `.security-audit/`（コミットしない）を指定し、まずは `quick` のプロファイルで回す。確定した指摘はタスク票にして、仕様書PR → 実装PRの流れで直す

## UI
- Reactは `vercel-react-best-practices` と `vercel-composition-patterns` スキルに従う。ただしこのプロジェクトはVite（SSRなし）なので、`server-` で始まるルールとNext.js固有の書き方（next/dynamic など）は適用せず、遅延読み込みは `React.lazy` を使う
- データ取得はTanStack Query（`data-fetching` スキル）。SWRは使わない
- 断り・期限切れ・キャンセルに赤やエラー色を使わない。静かな状態として表示する
- 色・余白・角丸は `apps/web/src/index.css` のトークン（`bg-surface`・`text-ink-muted` など）を使い、Tailwind の既定の色（`slate` など）を直書きしない。共通の部品は `apps/web/src/ui/` にある（docs/specs/T-11-design.md）
- 画面の文言とコードの名前は `invitation-domain` スキルの用語表に合わせる

## 仕様書とPRの流れ（例外なし）
- IMPORTANT: 1タスクはPRを2つに分ける。①仕様書PR：`docs/specs/` に仕様書を追加するだけ（`_TEMPLATE.md` を使う）②実装PR：①がマージされてから作る
- 実装中に仕様の変更が必要になったら、実装PRの中で仕様書（必要なら `docs/requirements.md` も）を一緒に修正し、コードと仕様書の齟齬を残さない
- 仕様書に書かれていない振る舞いを実装しない
- 対応する Issue がある PR は、説明に Issue を書く。実装PRで Issue の要件をすべて満たすときは `Closes #番号` を1行に1つ書き、マージで Issue を閉じる。仕様書PRと、要件の一部だけを直すPRは `Refs #番号` にして閉じない
- 仕様書PRをマージしたら、Issue に「仕様マージ済み・実装待ち」と、実装PR（なければブランチ）をコメントする
- 本格稼働（一般公開）までは、プライバシー ポリシーと利用規約の改定に予告（7日前）を付けない。本文は同じPRで実際に合わせ、改定日と機能を始める日はマージしてデプロイする日にする（docs/specs/T-19-privacy-terms.md 決めたこと17）。ただし、利用者に不利になりうる変更で、仕様書で例外を決めたとき（T-77 など）は除く（その仕様書のとおり7日前に予告する）

## テスト
- IMPORTANT: 実装PRには単体テストの追加が必須。テストを追加しないPRは出さない
- E2Eテストは、仕様書で対象にした利用者の流れ（ログイン、誘い〜成立など）について追加・更新する。書く前に `e2e-testing` スキルを読む
- CIは、PRごとと main への push で型チェック・lint・単体テスト・本番のビルド、main への PR と main への push で E2E を実行する。PR が文書（`docs/` と、`apps/`・`packages/`・`e2e/`・`scripts/` の外の `.md`）だけを変えるときは飛ばす（main への push では常に回す）。E2E は CI では flaky も失敗にする（docs/specs/T-30-ci-review.md）。PRの説明は `.github/pull_request_template.md` に沿って書く

## 進め方
- タスクID（`T-xx`）は `docs/tasks/REGISTRY.md`（タスク番号の台帳）で取り、使う前に台帳に行を足す
- ブランチは仕様書PRが `spec/T-01-auth`、実装PRが `feat/T-01-auth` のようにタスクIDを含める。コミットは小さく。単体テストの検査（CI の `require-unit-tests`）はブランチ名ではなく差分で判定する（`scripts/ci/changes.mjs`）
- 完了と言う前に typecheck・lint・関連テストを実行し、コマンドと結果を示す
- コンパクション時は、変更したファイルの一覧・実行中のタスクID・仕様書のパス・テストコマンドを必ず残す

## 報告の書き方（人の判断を速くする）
- IMPORTANT: チャットの返事・報告・PRの説明・コミットは、すべて日本語で書く。英語で書かない
- 結論が3行を超える報告や、表を1つでも使う報告は、HTML1枚にまとめる。Artifact で公開できる環境ならそこに出し、できなければ `.reports/`（コミットしない）に書いてパスを示す。チャットには、結論・リンク・私が決めることだけを書く
- 私に判断してほしい点は、末尾にまとめず、該当する箇所の横に置く。選択肢と推奨を1つ付ける。返事をしなかった点は推奨のとおり進めてよい
- 修正を見せるときは、左に修正前、右に修正後を並べる。変えた1文だけでなく、前後の段落とその節が何の話かも載せる
- 書き換え案は、推奨を1つ決めて反映したものを見せる。迷うときだけ2案まで
- 報告とPRの説明に、経緯・言い訳・却下した案を書かない。同じ一覧を繰り返さない（仕様書の「確認事項」や変更履歴に要るものは仕様書に書く）
