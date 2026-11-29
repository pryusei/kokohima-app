---
name: e2e-testing
description: PlaywrightでE2Eテストを書く・直すときの方針（認証の使い回し、テスト用ログイン、外部サービスの差し替え、ロケーター、分離）
---
# E2Eテスト（Playwright）

Playwright公式のベストプラクティス（playwright.dev/docs/best-practices、/docs/auth）に沿う。

## 対象
- 仕様書のテスト計画で「E2E」にした利用者の流れだけを書く。細かい分岐や境界値は単体テストで確かめる
- 利用者に見える振る舞いを確かめる。関数名やCSSクラスなどの実装の詳細に依存しない

## ブラウザとプロジェクト（docs/specs/T-21-webkit-e2e.md）
- `mobile`（Chromium・幅390px）・`desktop`（Chromium・PC の幅）・`release`（本番と同じ形）に加えて、`iphone`（WebKit・`devices["iPhone 13"]`）がある
- `iphone` は `@iphone` の印（`test("…", { tag: "@iphone" }, async …)`）を付けたテストだけを回す。新しいテストを WebKit でも回すかは、そのテストの仕様書で決める。印を付けたら `e2e/playwright-config.unit.ts` の表にも足す
- WebKit は `http://localhost` では `__Host-` の `Secure` の Cookie を保存しないので、`iphone` は HTTPS の画面（`https://localhost:5174`、自己署名の証明書）と、その Origin に合わせた別の API（`:8789`、ローカルの保存先は `.wrangler/state-https`）で回す。アプリの Cookie の設定や Origin の確認を E2E のために弱めない
- ローカルでは最初に `pnpm exec playwright install webkit`（Linux では `--with-deps`）を実行する。Chromium だけで回すときは `pnpm e2e --project mobile`
- Linux の WebKit は iPhone の Safari そのものではない。iPhone の Safari だけで起きる見た目の不具合（日付の入力欄のはみ出しなど）は再現しないことがあるので、そのときは単体テストで CSS の指定を確かめる

## 認証
- 本物のGoogle／Appleにはログインしない（自分たちが管理していない外部サービスはテストしない）
- E2E環境でのみ有効なテスト用ログイン（`POST /__e2e__/login`）で、テスト用ユーザーの更新用トークンCookieを発行する
- IMPORTANT: 認証状態（`storageState`）をテストの間で使い回さない。更新用トークンはページを開くたびに交換され、同じトークンを別のテストが送ると再利用として系列ごと失効するため
- `e2e/fixtures.ts` の `loggedInPage`（ユーザーAとしてログイン済みのページ）か `loginAs(context, name)` を使い、テストごとに一意なユーザー（`<name>-<uuid>`）で新しいセッションを作る
- 友達同士の流れでは、同じテストの中でA・B・Cを別々のブラウザコンテキスト（`browser.newContext()`）で作り、それぞれ `loginAs` する
- `playwright/.auth/` はコミットしない（使う場合も）
- アクセストークンはメモリ保持なので、ページを開くと更新用トークンCookieから取り直す。この動き自体が「再読み込みでログインが続く」の確認になる

## テスト用ログインの安全策（すべて必須）
- テスト用の経路は `apps/api/src/e2e/` に置き、E2E用のエントリからだけimportする。本番のエントリからはimportしない
- E2E用のwrangler環境（`env.e2e`）でだけ使い、さらに `E2E_MODE=1` のときだけ有効にする
- E2E用の秘密情報は `apps/api/scripts/write-e2e-dev-vars.mjs` がその場で生成する（`.dev.vars.e2e`。コミットしない）
- CIで本番のビルド成果物に `__e2e__` とテスト用ログインの関数名（`e2eLogin`）が含まれていないことを確認する。本番のコードに `__e2e__` という文字列を書かない

## 外部サービス
- Google Calendar、iCloud CalDAV、メール配信、Webプッシュ、OGP取得先、Slack（問い合わせ。`slack.e2e.invalid`）は、E2E環境では偽の実装に差し替える（calendarなどのinfra層のアダプターを入れ替える）
- 偽の実装は、テストから状態を設定・確認できるようにする（例：「この時間に予定を入れる」「送られたメールを取得する」）
- 本物の外部サービスとの接続は、単体テスト（署名検証など）と手動確認で担保する

## 分離
- 各テストは独立して動くこと。前のテストの状態に依存しない
- データはテストごとに一意なユーザーや誘いを作る（並列実行でぶつからない）
- 共通の前処理は `beforeEach` やfixtureにまとめる

## 書き方
- ロケーターは `getByRole`・`getByLabel`・`getByText` を優先する。足りないときだけ `data-testid`。CSSクラスやXPathは使わない
- アサーションは自動で待つもの（`toBeVisible`、`toHaveText` など）を使う。固定のwaitは使わない
- 「見えた」と「操作を受けられる」は違う。シートなどを開いた直後にキーを押すときは、見えたことだけでなく、操作を受けられる状態（例：シートにフォーカスが入った `toBeFocused()`）を待つ。URL を直接開いたときのように、シートが通信のあとに描かれると、見えてから Esc を受ける処理が付くまでに間があり、WebKit ではその間が長いことがある（docs/specs/T-30-ci-review.md「5.」）
- テストのページは `fixtures.ts` の `newUser`・`loggedInPage`・既定の `page`、または `newPage(context)` で作る（`context.newPage()` を直接使わない）。これらは、シートが見えている間、操作の前にシートの動きが終わるのを待つ。WebKit では動きの途中でも Playwright の「止まった」の確かめが通り、押して離すまでにシートが動くと押したことにならない（docs/specs/T-30-ci-review.md「5-2.」）
- 押す前に、そのボタンが読み込みでずれないかを考える。上に読み込みのあとで入るもの（みんなタブの「誰を誘う？」など）があるときは、それが出てから押す
- CIではリトライ時だけトレースを取る（`trace: 'on-first-retry'`）
- 失敗の調査は `pnpm exec playwright test --debug` とトレースビューアーで行う

## CI（docs/specs/T-30-ci-review.md）
- main への PR、main への push、手動（`workflow_dispatch`）で回る。PR が文書（`docs/` と、`apps/`・`packages/`・`e2e/`・`scripts/` の外の `.md`）だけを変えるときは飛ぶ（main への push と手動では常に回る）
- Playwright の公式のコンテナ（`mcr.microsoft.com/playwright:v<版>-noble`）で回す。版は `pnpm-lock.yaml` の `@playwright/test` から取る（`scripts/ci/playwright-version.mjs`）ので、Playwright を上げてもワークフローは直さない
- CI では flaky（1回落ちて、リトライで通った）も失敗になる（`failOnFlakyTests`）。リトライは1回。flaky が出たら、リトライに頼らずに原因を直す
- flaky を直したら、そのテストを `--repeat-each 20` で回して確かめる。WebKit は `pnpm exec playwright test <ファイル> --project=iphone -g "<テスト名>" --repeat-each 20 --retries 0`（`--project` は `=` でつなぐ。空白で区切ると、後ろのファイル名もプロジェクト名として読まれる）
