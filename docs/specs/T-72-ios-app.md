# T-72 仕様書：iOS アプリの土台（Capacitor・TestFlight・Universal Links）

- 状態：実装中（実装PR①：Apple の登録なしで作れるもの。実装PR②：Apple の登録のあとの TestFlight の送信の確認・技術検証・本番の `APPLE_TEAM_ID`・実機で確かめること（「確認事項」）と、受け入れ条件のうち実機と本番の項目）
- タスク票：docs/tasks/T-72-ios-app.md
- 関係する要件：要求定義書「形態」、F-01（認証）、F-13（成立。カレンダーに追加）、F-16（通知）。docs/specs/T-12-release.md（Apple Developer Program を使わない）・T-25-installable-pwa.md 決めたこと1・T-28-line-share.md・T-59-choose-calendar-add.md・T-30-ci-review.md。docs/roadmap.md「あとで」のストア公開

## 概要
- iOS のアプリを App Store に出す。最初のリリースを PWA だけにした理由（T-12・T-25 決めたこと1）のうち、Apple Developer Program の費用は持ち主が受け入れた。
- 画面は作り直さず、今の `apps/web` のビルドを Capacitor でアプリに同梱する。Web のままでは動かないログイン（T-73）とプッシュ（T-74）は、別のタスクでネイティブにする。
- このタスクは土台：アプリのプロジェクト、アプリ用の画面のビルド、Universal Links のサーバーの側とアプリの受け取り、TestFlight への送信を作る。リンクでアプリが開くようにするのは、アプリでログインできるようになる T-73 から（決めたこと11）。T-74 の仕様を決める前に、Workers から APNs に送れるかの技術検証もここで行う。
- このタスクの終わりでは、開発者本人だけが TestFlight の内部テストで入れる。友達への配布は T-73・T-74 のあと（T-75）。

## 決めたこと
持ち主の決定（1〜4）と、この仕様書で推奨として決めたもの（5〜14）。推奨のものは、PR の「判断してほしいこと」に選択肢と一緒に書いた。返事がなければ推奨のとおり。

1. **iOS のアプリを作る。Android はやらない。** Apple Developer Program（年99米ドル）に、持ち主が**個人**で登録する。App Store の販売元には本名が出る。
2. **Capacitor で、画面のビルドをアプリに同梱する。** `kokohima.app` を WebView で読み込むだけの形（`server.url`）にはしない（App Review Guidelines 4.2 の「Webサイトを包んだだけ」に当たりやすく、Capacitor も本番での使い方として勧めていない）。
3. **Web でも Sign in with Apple を戻す**（T-73 で行う。この仕様書では変えない）。
4. **ビルドと TestFlight への送信は GitHub Actions の macOS で行う。** 手元の Mac は要らない。プッシュの確認には実機の iPhone を使う（T-74）。
5. **（推奨）対応する iOS は 17.4 以上。** ASWebAuthenticationSession の https のコールバック（`ASWebAuthenticationSession.Callback.https`）が 17.4 からで、T-73 でカスタムの URL スキーム（ほかのアプリが同じ名前を名乗れる）を使わずに済む。案：A＝17.4 以上（推奨）／B＝16.4 以上（カスタムの URL スキームを使う）。
6. **（推奨）Bundle ID は `app.kokohima`、アプリの名前は「ここ暇」。** `kokohima.app` を逆にしたもの。あとから変えられないので、ここで決める。
7. **（推奨）アプリのプロジェクトは `apps/ios`（pnpm のパッケージ `ios`）に置く。** `apps/web` の中に `ios/` を作らない（Web のビルドと CI の対象を分けるため）。Capacitor の `webDir` は `../web/dist-app`。
8. **（推奨）アプリ用の画面は `vite build --mode app` で、Web とは別に出す（`apps/web/dist-app`）。** アプリだけのコードは `import.meta.env.MODE === "app"` の分岐の中に置き、Web の本番のビルドに Capacitor が入らないことを検査する（「振る舞い 7.」）。案：A＝ビルドを分ける（推奨。Web の本番に何も足さない）／B＝1つのビルドで実行時に `Capacitor.isNativePlatform()` で分ける。
9. **（推奨）T-73 が入るまで、アプリの中ではログインできず、API にも要求を送らない。** ログインの画面には「アプリでのログインは、次の更新で使えるようになります」を出す。このあいだのビルドは内部テスト（開発者本人）だけに配る。案：A＝ログインを出さない（推奨）／B＝ログインのボタンで Safari の kokohima.app を開く。
10. **（推奨）外のリンクは WebView の中で開かない。** LINE の共有（`line.me`）は Safari 経由で LINE のアプリに渡し、そのほか（OGP のカードのリンク、Google カレンダーの追加の画面、.ics、プライバシー ポリシーの外のリンク）はアプリの中の Safari の画面（SFSafariViewController）で開く。
11. **（推奨）Universal Links でアプリが開くのは、`/api/`・`/auth/`・`/landing`・`/gacha`（暇つぶしガチャ。T-84）・`/privacy`・`/terms`・`/.well-known/` 以外のすべての経路。ただし、アプリの Associated Domains の entitlement は T-73 で入れ、T-72 のビルドはリンクを横取りしない。** 通知のメールのリンク（誘い・予定の画面）も、T-73 からは入っていればアプリで開く。`/auth/` を外すのは、OAuth のコールバックを今までどおりブラウザで受けるため。T-73 まではアプリでログインできないので、T-72 のうちにリンクがアプリで開くと、TestFlight を入れた端末では招待・メールのリンクからここ暇を使えなくなる。サーバーの apple-app-site-association とアプリの受け取りのコードは T-72 で作り、単体テストで確かめる。実機でリンクからアプリが開くことは T-73 で確かめる。案：A＝entitlement を T-73 で入れる（推奨。T-72 の間も端末のリンクは Safari で開き、範囲は最終の形のまま）／B＝T-72 は招待と輪の経路だけをアプリで開き、T-73 で広げる（招待と輪のリンクは T-73 まで使えない）／C＝T-72 から全部の経路（自分の端末だけの問題として受け入れる）。
12. **（推奨）App Store Connect の API キーは、GitHub の Environment `ios-release` の secret に置く。** Environment は、承認者を持ち主にし、デプロイできるブランチを `main` だけにする。キーの役割は Admin（自動の署名で配布用の証明書とプロファイルを作るため。App Manager では作れない）。CLAUDE.md の「秘密情報は `wrangler secret` だけ」は Worker の秘密の決まりで、CI から Apple に送る鍵は Worker に置けない。実装PRで、CLAUDE.md のその行に「CI から Apple に送る鍵は GitHub の Environment `ios-release` だけ（T-72）」の例外を足す。`terraform.yml` の Environment `terraform-plan` と同じ扱い。案：A＝Environment の secret（推奨）／B＝送信は手元で人が行い、CI ではシミュレーター向けのビルドだけ。
13. **（推奨）CI での TestFlight への送信は手動で起動する（`workflow_dispatch`）。PR では `apps/ios/` を変えたときだけ、署名なしのシミュレーター向けビルドを回し、必須のチェックにしない。** macOS のランナーは時間の消費が大きいため。案：A＝手動の送信と、`apps/ios/` を変えた PR だけのビルド（推奨）／B＝main への push ごとに送信。
14. **（推奨）技術検証のコードは main に入れない。** 結果と判断だけを `docs/decisions/0002-ios-app.md` に残す。検証で Worker を Cloudflare に置くときは、人がデプロイし、終わったら消す（CLAUDE.md の「deploy は実行しない」のまま）。アプリのビルドが要る検証（ASWebAuthenticationSession でのログイン）は、TestFlight に送れるのが `main` だけ（決めたこと12）なので T-72 ではせず、T-73 の実装PRで実機で確かめる。

## 前提
- 画面と API は同じ Worker（`kokohima.app`）から出ている（T-12）。画面は API を `/api/v1/...` の相対パスで呼び、更新用トークンは `__Host-kh_rt` の Cookie（`SameSite=Strict`）、認証の経路は `requireSameOrigin`（`Origin` が `APP_ORIGIN` と一致）で守っている（T-01）。
- アプリの WebView のオリジンは `capacitor://localhost` になる。相対パスの `/api/` はアプリの中のファイルを指してしまい、Cookie と `Origin` の前提も成り立たない。API の宛先・CORS・ログインの作り直しは T-73。
- WKWebView では Web Push が使えない（Service Worker は動くが、プッシュは届かない）。プッシュは T-74 で APNs にする。
- `APPLE_TEAM_ID` は Sign in with Apple のために wrangler の `vars` にすでにある（本番は空。秘密ではない）。

## API
| メソッド | パス | 認証 | 入力 | 出力 | 主なエラー |
| --- | --- | --- | --- | --- | --- |
| GET・HEAD | `/.well-known/apple-app-site-association` | なし | なし | 200：下の JSON（`Content-Type: application/json`） | 404（`APPLE_TEAM_ID` が Team ID の形でないとき）、405（GET・HEAD 以外） |

- `/api/v1/` の外に置く例外：Apple が決めたパスで、Apple の CDN が取りに来るため（`api-conventions` のパスの決まりの対象外）。エラーの形も Apple のためのものではないので、本文のない 404・405 にする。
- 応答の本文（`<TEAM>` は `APPLE_TEAM_ID`）：
```json
{
  "applinks": {
    "details": [
      {
        "appIDs": ["<TEAM>.app.kokohima"],
        "components": [
          { "/": "/api/*", "exclude": true },
          { "/": "/auth/*", "exclude": true },
          { "/": "/landing*", "exclude": true },
          { "/": "/gacha", "exclude": true },
          { "/": "/gacha/*", "exclude": true },
          { "/": "/privacy", "exclude": true },
          { "/": "/terms", "exclude": true },
          { "/": "/.well-known/*", "exclude": true },
          { "/": "*" }
        ]
      }
    ]
  }
}
```
- `APPLE_TEAM_ID` は `^[A-Z0-9]{10}$` のときだけ使う。空や E2E の `e2e-unused` では 404。
- リダイレクトしない。`Cache-Control: public, max-age=3600`。セキュリティのヘッダーは画面の側と同じ共通のもの（`COMMON_HEADERS`）を付け、CSP は API と同じ `default-src 'none'; frame-ancestors 'none'`。
- 振り分け（`apps/api/src/worker.ts` の `routeRequest`）で、`ASSETS` の有無にかかわらず、静的アセットより先に返す。
- 本番の `vars` の `APPLE_TEAM_ID` に、持ち主が登録で得た Team ID を入れる（Sign in with Apple を戻す T-73 と同じ値）。

## データ
なし。マイグレーションなし。D1・outbox・Queue・秘密（`wrangler secret`）は変えない。

## 振る舞い

### 1. アプリのプロジェクト（`apps/ios`）
- `apps/ios` は pnpm のパッケージ `ios`。`capacitor.config.ts` と、`npx cap add ios` で作った Xcode のプロジェクト（`apps/ios/ios/`）を置く。Capacitor は実装の時点の最新のメジャーを使い、メジャーを固定する。
- `capacitor.config.ts`：
  - `appId: "app.kokohima"`、`appName: "ここ暇"`、`webDir: "../web/dist-app"`
  - `server` は `iosScheme` を含めて既定のまま（`capacitor://localhost`）。`server.url` を使わない。`server.allowNavigation` は空（WebView の中では同梱した画面以外を開かない）
  - `loggingBehavior: "none"`（URL に入る招待のトークンなどを端末のログに出さない）
  - `ios.webContentsDebuggingEnabled` は既定（デバッグのビルドだけ有効。TestFlight・App Store のビルドでは無効）
  - `plugins.CapacitorHttp.enabled: false`（`fetch` をネイティブに置き換えない。T-73 で CORS を前提にするため）
- 使うプラグインは `@capacitor/app`（Universal Links の受け取り）、`@capacitor/browser`（SFSafariViewController）、`@capacitor/app-launcher`（Safari・LINE に渡す）だけ。足すときは仕様書を直す。
- 対応する iOS は 17.4 以上（決めたこと5）。iPhone だけにし、iPad は対象外（iPad では iPhone のアプリとして動く）。画面の向きは縦だけ。開発の地域は日本語（`CFBundleDevelopmentRegion = ja`。SFSafariViewController の「完了」などの部品を日本語で出す）、要る機能は `arm64`。
- 署名の設定は自動（Automatic Signing）にし、Team ID はプロジェクトに書かずビルドのときに渡す。Associated Domains の entitlement（`applinks:kokohima.app`）は T-73 で入れる（決めたこと11）。プッシュの entitlement（`aps-environment`）は T-74 で入れる。
- アプリのアイコンは `apps/web/public/icon.svg` から作った 1024×1024 の透過なしの PNG（`apple-touch-icon.png` と同じ全面の黄色）。起動の画面は Capacitor の既定の storyboard のまま、その画像（`Splash.imageset`）を `#f8f7f6`（`--kh-bg`）の一色にする。スプラッシュのプラグインは使わない。作り方は `apps/ios/README.md` に残す。
- `Info.plist` に `ITSAppUsesNonExemptEncryption = false` を入れる（HTTPS のほかに暗号を使わないので、App Store Connect の輸出の確認を送るたびに聞かれないようにする）。
- `xcodebuild` が CI でスキームを見つけられるよう、共有のスキーム（`App.xcodeproj/xcshareddata/xcschemes/App.xcscheme`）をコミットする。送信の設定は `apps/ios/ios/ExportOptions.plist`（`teamID` は CI が足す）。
- 安全領域（ノッチ・ホームバー）は `ios.contentInset: "automatic"` で WebView の外に出す。見え方は実機で確かめる（「確認事項」）。
- バージョンは `1.0.0` で固定し、ビルド番号は CI の実行番号（`github.run_number`）。バージョンの付け方は T-52 で決める。

### 2. アプリ用の画面のビルド
- `apps/web` に `build:app`（`tsc --noEmit && vite build --mode app --outDir dist-app --emptyOutDir`。型の検査は Web の `build` と同じ）を足す。`apps/web/.env.app` に `VITE_API_ORIGIN=https://kokohima.app` を置く（秘密ではないのでコミットする）。
- `apps/ios` の `build` は `pnpm --filter web build:app && npx cap sync ios`。
- アプリ用のビルドの `index.html` には、Worker が付ける CSP と同じ中身の `<meta http-equiv="Content-Security-Policy">` を入れる（同梱したファイルには Worker のヘッダーが付かないため）。`vite.config.ts` が Worker の `PAGE_CSP` から作る（`apps/web/src/native/appCsp.ts`）ので、Worker の CSP を変えるとアプリにも入る。違いは `connect-src 'self' https://kokohima.app` と `img-src 'self' data: https://kokohima.app` だけ。`frame-ancestors` は meta では効かないので入れない。
- 紹介のページ（`landing.html`）はアプリに入れない。アプリは `index.html` から始まる。

### 3. アプリの中の画面の違い（`MODE === "app"` のときだけ）
| 場所 | Web（今のまま） | アプリ（T-73・T-74 が入るまで） |
| --- | --- | --- |
| 起動のときの更新（`/auth/refresh`） | 呼ぶ | 呼ばない。ログインしていない扱い |
| ログインの画面 | ログインのボタン | ボタンを出さず「アプリでのログインは、次の更新で使えるようになります」を出す（静かな表示。エラー色にしない） |
| Service Worker | 登録する | 登録しない |
| 設定の「アプリとして使う」（T-25） | 出す | 出さない（`/settings/install` を開いたら `/settings` に置き換える） |
| 通知の設定のプッシュ | 今のまま | 「アプリの通知は、次の更新で使えるようになります。メールでは届きます」を出し、購読の操作を出さない |
| 友達になった直後の画面（`/welcome`）の「お知らせを受け取る」 | 今のまま | 同じ一文を出し、ホーム画面に追加する案内と購読のボタンを出さない |
| `window.location.origin` で作って外に渡す URL（Google カレンダーの追加の `MeetupCalendarActions`、LINE の共有の `line.ts`） | 今のまま | 公開のオリジン（`VITE_API_ORIGIN`）で作る。アプリの中の遷移だけに使う `App.tsx`・`router.ts` は変えない |

- アプリの中から送る API の要求は、T-73 で `VITE_API_ORIGIN` を前に付ける。このタスクでは要求を送らないので、`apiFetch` の宛先は変えない。
- アプリかどうかは `apps/web/src/native/shell.ts` の `isAppShell()` で決める。Capacitor を読み込む所（`native/capacitor.ts` を動的に読み込む所）では、ビルドで分岐ごと落ちるよう `import.meta.env.MODE === "app"` をその場に書く。

### 4. 外のリンク
- アプリの中で `target="_blank"` のリンクを押したとき、`window.open` を呼んだとき、.ics の一時的な URL へ移るときは、次の1つの関数（`apps/web/src/native/openExternal.ts`）を通す。
  - `https://line.me/` で始まる URL：`AppLauncher.openUrl`（Safari 経由で LINE のアプリが開く）
  - そのほかの `https:` の URL：`Browser.open`（SFSafariViewController）
  - `https:` 以外（`http:`・`javascript:`・`data:` など）：何もしない
- Web では今までどおりブラウザに任せる（関数を通さない）。
- .ics を SFSafariViewController で開いたとき、iOS のカレンダーへの追加が開くかは実機で確かめる。開かなければ、.ics だけ `AppLauncher.openUrl` にする（「確認事項」）。

### 5. Universal Links の受け取り
- 受け取りのコードは T-72 で作るが、entitlement を入れる T-73 までは、リンクからアプリが開くことはない（決めたこと11）。
- `App.addListener("appUrlOpen")` と起動のときの `App.getLaunchUrl()` で URL を受け取る。起動のときの URL が `appUrlOpen` でも届いたら、1回目だけ捨てる（同じ画面を2回積まない）。
- `https://kokohima.app` とオリジンが完全に一致するときだけ、`pathname + search + hash` をアプリの中のルーターで開く（`router.ts` の `openFromOutside`。メール・プッシュから直接開いたのと同じく、アプリの中から開いた印（`inApp`・`behind`）を付けないので、閉じると戻り先の画面へ移る）。それ以外のオリジン、`/api/`・`/auth/` で始まるパスは捨てる。
- 受け取った URL（招待のトークンを含む）をログ・エラーの収集（T-18）に出さない。
- LINE のトーク画面から押したとき、LINE のアプリ内ブラウザで開いてアプリが開かないことがある。そのときは今の「外のブラウザで開き直す」の帯（T-28 決めたこと3）がそのまま出る。

### 6. ビルドと TestFlight への送信（`.github/workflows/ios.yml`）
- `workflow_dispatch`（`main` からだけ。Environment のブランチの制限で守る）：ジョブを2つに分ける。`bundle`（secret なし）で依存の取得 → `pnpm --filter ios build` を行い、`cap sync` が作ったもの（同梱する画面・Capacitor の設定・`Package.swift`）を成果物で渡す。`testflight`（Environment `ios-release`）は、依存をインストールのスクリプトなしで置き（`--ignore-scripts`。プラグインの Swift のソースのため）、成果物を受け取ってから鍵を書き、`xcodebuild archive`（自動の署名。`-allowProvisioningUpdates` と App Store Connect API キーで認証）→ `xcodebuild -exportArchive`（`ExportOptions.plist` の `method: app-store-connect`、`destination: upload`）で App Store Connect に送る。Environment `ios-release` で動かし、持ち主の承認を待つ。
- `pull_request`（`apps/ios/**` か `ios.yml` そのものを変えたときだけ。ワークフローの直しを PR で確かめるため）：署名なしで、シミュレーター向けに `xcodebuild build` するだけ。secret を使わない。必須のチェックにしない。
- secret（Environment `ios-release`）：`ASC_KEY_ID`、`ASC_ISSUER_ID`、`ASC_KEY_P8`（`.p8` の中身）。`APPLE_TEAM_ID` は Environment の変数（秘密ではない）。鍵はランナーの一時ファイルに書き、ジョブの最後に消す。ログに出さない。
- 鍵を持つジョブでは、依存のパッケージの JavaScript（ビルドの道具・インストールのスクリプト）を動かさない（乗っ取られた依存が、常駐したプロセスや `$GITHUB_ENV` への書き足しで鍵を読めないようにするため）。鍵の ID は、使うステップの env にだけ渡す。
- アクションは今の CI と同じく、コミットの SHA で固定する。`permissions: contents: read`。checkout は `persist-credentials: false`。`testflight` はジョブの `if` でも `main` に限る（Environment の制限との二重の守り）。
- `ci.yml` の型チェック・lint・単体テストは `apps/ios` の TypeScript（`capacitor.config.ts`）も対象にする。

### 7. Web の本番のビルドの検査
- `apps/api/scripts/check-web-dist.mjs` に、Web の本番のビルド（`apps/web/dist`）に `@capacitor` と `Capacitor` の文字列がないことを足す。`build:prod` と `deploy:prod` が今と同じく通す。

### 8. 技術検証（T-74 の仕様書の前に済ませる）
結果は `docs/decisions/0002-ios-app.md`（ADR）に、試したこと・結果・決めたことで残す。
- **Workers から APNs に直接送れるか。** Cloudflare に一時的に置いた Worker から、ES256 の JWT（`jose`）で本番の `api.push.apple.com` に、形だけ正しい架空の端末のトークンで送る。APNs は HTTP/2 だけを受けるので、`400` と `{"reason":"BadDeviceToken"}` が返れば、HTTP/2 と鍵の認証は通っている（`403 InvalidProviderToken` なら鍵、接続のエラーなら HTTP/2 が通っていない）。TestFlight・App Store のビルドは本番の APNs の環境なので、sandbox（`api.sandbox.push.apple.com`）では確かめない。実機に届くことは T-74 で TestFlight のビルドで確かめる。直接送れなければ、FCM の HTTP v1 を経由する案の手間（Firebase のプロジェクト、サービス アカウントの秘密）を書く。APNs の鍵（`.p8`）は、検証の Worker に人が `wrangler secret` で入れ、検証のあと Worker ごと消す。
- ASWebAuthenticationSession の https のコールバックでログインを終えられるか（Google・LINE・Apple、要る entitlement、Cookie が WebView と分かれること）は、T-73 の実装PRで実機で確かめる（決めたこと14）。

### 9. 文書を合わせる（実装PR）
- 要求定義書「形態」：「PWA（Web）と iOS アプリ（App Store）。Android はストアに出さない」。
- docs/roadmap.md「あとで」のストア公開の行を、iOS は T-72〜T-75 で進めていることに直す。
- docs/specs/T-12-release.md：「Apple Developer Program を使わない」に、T-72 で使うことにしたと追記する（Sign in with Apple を止めている決まりは T-73 で直す）。
- docs/specs/T-25-installable-pwa.md 決めたこと1：iOS は T-72 で進めると追記する。
- CLAUDE.md の「コマンド」に `pnpm --filter ios build` を足す。「セキュリティ」の「秘密情報は `wrangler secret` だけ」に、CI から Apple に送る鍵の例外を足す（決めたこと12）。

## 認可と秘匿
- 閲覧者IDの使い方：使わない。足す経路は Apple 向けの公開のファイルだけで、利用者のデータを読み書きしない。
- 他人のデータに届かないことの保証：apple-app-site-association は D1 を読まず、中身は Team ID と Bundle ID（どちらも App Store で公開される値）だけ。アプリはこのタスクでは API に要求を送らない。そのため「他人のIDでは取得できない」テストの対象外。
- 区別させない応答：該当なし（見せない相手・暇がない相手・募集の応答者を扱わない）。
- アクセストークンはメモリのみのまま。アプリは何も保存しない（Keychain・ファイル・WebView の localStorage に新しく書くものはない）。
- 秘密：App Store Connect の API キーは GitHub の Environment の secret だけ（決めたこと12）。リポジトリ・ログ・ビルドの成果物に入れない。Team ID は秘密ではない。
- WebView は同梱した画面だけを開き（`allowNavigation` は空）、外のリンクは https だけを Safari の画面で開く（「振る舞い 4.」）。リリースのビルドでは Web Inspector から WebView を調べられない。
- Universal Links はオリジンが完全に一致する URL だけを受け、`/api/`・`/auth/` を捨てる。受け取った URL はログに出さない。

## プライバシー ポリシーと利用規約
変えない。このタスクのアプリは API に要求を送らず、集める情報も端末に保存するものも増えない。App Store の「App のプライバシー」の表示と、端末のトークン（T-74）を書く改定は T-36 で行う。

## テスト計画

### 単体テスト（実装PRで必須）
- [ ] apple-app-site-association：`APPLE_TEAM_ID` が Team ID の形なら 200、`appIDs` が `<TEAM>.app.kokohima`、`components` が上の表のとおり（`/api/*`・`/auth/*` の除外を含む）、`Content-Type: application/json`、`Cache-Control`、共通のセキュリティのヘッダーと API の CSP
- [ ] apple-app-site-association：`APPLE_TEAM_ID` が空・`e2e-unused`・小文字・11文字では 404。POST は 405。`ASSETS` があってもなくても、静的アセットより先に返る。リダイレクトしない
- [ ] 外のリンク（`openExternal`）：`https://line.me/R/share?...` は `AppLauncher.openUrl`、ほかの `https:` は `Browser.open`、`http:`・`javascript:`・`data:`・相対パスでは何も呼ばない
- [ ] Universal Links（URL からパスを取る関数）：`https://kokohima.app/invite?t=...` は `/invite?t=...`、`/ring`・`/invites/...` も同じ。オリジンが違う（`http:`・`kokohima.app.evil.example`・ポートつき）、`/api/`・`/auth/` で始まるときは捨てる
- [ ] アプリのとき（`MODE === "app"`）：起動で `/auth/refresh` を呼ばない、Service Worker を登録しない、ログインの画面にボタンがなく案内の一文が出る（エラー色の要素がない）、設定に「アプリとして使う」がなく `/settings/install` は `/settings` になる、通知の設定に購読の操作がなく案内が出る、Google カレンダーの追加の URL が公開のオリジンで作られる
- [ ] アプリのとき：.ics は発行した URL を `Browser.open` で開き、画面遷移しない。`/welcome` の「お知らせを受け取る」に案内の一文だけが出る。起動のときに、外のリンクの押下の横取りと Universal Links の受け取りを登録し、届いた経路を開いた画面は閉じると戻り先へ移る（Web では何も登録しない）
- [ ] Web のとき：上のどれも今までどおり（今のテストが通る）
- [ ] `ios.yml`（`scripts/ci/workflows.test.ts`）：アクションの SHA の固定・`persist-credentials: false`・`contents: read`。`simulator` と `bundle` は secret と Environment を使わない。`testflight` だけが Environment `ios-release` で `main` に限る。`testflight` は依存の JavaScript を動かさない（`--ignore-scripts`、ビルドしない）。鍵は使うステップだけに渡し、最後のステップ（`if: always()`）で消す
- [ ] `check-web-dist.mjs`：`@capacitor`・`Capacitor` を含むファイルがあると失敗し、ないと通る
- [ ] 他人のIDでは取得・更新できない：利用者のデータを読み書きする API を足さないので対象外（上の「認可と秘匿」）

### E2Eテスト（対象にする利用者の流れ）
- 対象なし。Playwright は iOS のアプリを動かせず、アプリの中の流れは TestFlight の実機で確かめる（受け入れ条件）。Web の流れ（ログイン、誘い〜成立など）は変えないので、今の E2E がそのまま通ることを確かめる。apple-app-site-association は単体テストで確かめる。

## スコープ外
- アプリのログイン、API の宛先と CORS、`requireSameOrigin` の見直し、Keychain、Sign in with Apple を戻すこと（T-73）
- アプリのプッシュ（APNs）と通知の設定（T-74）
- TestFlight の外部テスター（友達）への配布、App Store への公開、「App のプライバシー」の表示（T-75・T-36）
- iPad 向けの画面、横向き、ウィジェット、Android
- オフラインで使えること（同梱した画面は開くが、データは今までどおりサーバーから読む）

## 確認事項（合意前に解消する）
- 持ち主の作業（実装PRの前）：Apple Developer Program に個人で登録する。App Store Connect で Bundle ID `app.kokohima` のアプリを作る。App Store Connect API のキー（Admin の役割）を発行し、GitHub の Environment `ios-release`（承認者は持ち主、デプロイできるブランチは `main` だけ）に置く。技術検証のために APNs の鍵（`.p8`）を発行する。
- 実機で確かめる（実装PRの中で）：安全領域の見え方（ライト・ダーク）、.ics を SFSafariViewController で開いたときにカレンダーへの追加が開くか、LINE のトーク画面からのリンクでアプリが開くか。

## 変更履歴
| 日付 | 変更内容 | 理由 |
| --- | --- | --- |
| 2026-11-29 | 初版 | iOS のアプリを App Store に出すと持ち主が決めた |
| 2026-11-29 | Associated Domains を T-73 へ、API キーを Admin・`main` だけに、APNs の検証を本番の環境に、ログインの検証を T-73 へ。T-73〜T-75 を台帳で予約 | #291 のレビュー |
| 2026-11-29 | 起動の画面の画像・輸出の確認・共有のスキーム・CSP の作り方・`isAppShell` を実装に合わせて書いた。実装PRを①（Apple の登録なしで作れるもの）と②に分けた | 実装PR① |
| 2026-11-29 | TestFlight への送信を `bundle` と `testflight` の2つのジョブに分け、鍵を持つジョブで依存の JavaScript を動かさない | 実装PR①のセキュリティレビュー |
| 2026-11-29 | Universal Links で開いた画面を外から開いた扱いに、`/welcome` の通知の欄、`ios.yml` の起動の条件と `main` の二重の守り、`build:app`、開発の地域と要る機能を書いた | 実装PR①の仕様レビュー |
| 2026-11-30 | Universal Links の対象から暇つぶしガチャ（`/gacha`・`/gacha/*`）を外した（アプリにガチャの画面を入れないため） | T-84 の実装PR |
