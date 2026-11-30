# T-72 iOS アプリの土台（Capacitor・TestFlight・Universal Links）

## 目的
今の Web の画面を Capacitor で同梱した iOS アプリの土台を作り、開発者本人が TestFlight で入れて確かめられるところまで進める。Universal Links のサーバーの側とアプリの受け取りを作る（リンクでアプリが開くのは T-73 から）。アプリのプッシュ（T-74）の仕様を決める前に、Workers から APNs に送れるかを確かめる。

## 関係する要件
- 要求定義書「形態」（PWA 先行。ストア公開は需要が出てから → iOS アプリを足す）、F-01（認証）、F-13（成立。カレンダーに追加）、F-16（通知）
- docs/specs/T-12-release.md（Apple Developer Program を使わない → 使う）、docs/specs/T-25-installable-pwa.md 決めたこと1、docs/roadmap.md「あとで」のストア公開

## スコープ
- やること：
  - `apps/ios`（Capacitor の iOS のプロジェクト）と、画面のアプリ用のビルド（`vite build --mode app`）
  - アプリの中の画面の違い（起動のときの更新を送らない、Service Worker を登録しない、外に渡す URL のオリジン、外のリンクの開き方、ログイン・プッシュの「次の更新で使えるようになります」）。API の宛先は T-73
  - Universal Links（`/.well-known/apple-app-site-association` を Worker から出す）とアプリでの受け取りのコード（Associated Domains の entitlement は T-73）
  - GitHub Actions の macOS でのビルドと TestFlight への送信（手動で起動）
  - 技術検証（Workers から本番の APNs へ直接送れるか）と、その結果の決定記録 `docs/decisions/0002-ios-app.md`。ログインの検証は T-73 の実装PRで行う
  - 要求定義書・roadmap・T-12・T-25・CLAUDE.md（コマンドと、秘密の置き場の例外）を合わせる
- やらないこと（スコープ外）：
  - アプリのログイン・CORS・Keychain・Sign in with Apple を戻すこと、Associated Domains の entitlement（T-73）
  - アプリのプッシュ（APNs）（T-74）
  - 友達への TestFlight の配布（外部テスター）と App Store への公開（T-75）
  - プライバシー ポリシーと利用規約の改定（T-36。このタスクでは集める情報が増えない）
  - Android

## 受け入れ条件
- [ ] `pnpm --filter ios build` で画面をアプリ用にビルドし、Xcode のプロジェクトに入れられる
- [ ] CI（`ios.yml`）を手動で起動すると、署名したビルドが TestFlight の内部テストに届く
- [ ] TestFlight で入れたアプリで、ログインの画面と紹介の一文が出て、外のリンクが Safari の画面で開く
- [ ] 本番の `https://kokohima.app/.well-known/apple-app-site-association` が仕様のとおりの JSON を返す
- [ ] TestFlight のアプリを入れた端末でも、招待・メールのリンクは今までどおり Safari で開く
- [ ] Web の本番のビルドにアプリ用のコード（Capacitor）が入っていない
- [ ] 技術検証の結果が `docs/decisions/0002-ios-app.md` にある
- [ ] 単体テストが追加され、通る
- [ ] 仕様書とコードに齟齬がない（仕様の変更は仕様書に反映済み）
- [ ] typecheck・lint・関係するテストが通る

## 仕様書
- docs/specs/T-72-ios-app.md（仕様書PRとして先に追加し、マージ後に実装PRを作る）

## 参考
- 関係するスキル：api-conventions、data-fetching、infra-change、vercel-react-best-practices
- 人の作業：Apple Developer Program への登録（個人）、App Store Connect でアプリの作成、App Store Connect API のキー（Admin）の発行、GitHub の Environment `ios-release`（承認者は持ち主、`main` だけ）に秘密を置く、検証のための APNs の鍵の発行
