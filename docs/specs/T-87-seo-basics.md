# T-87 仕様書：検索とリンクの見え方の土台（robots.txt・sitemap.xml・404・OGP）

- 状態：実装済み（実装PR。ブランチ `feat/T-87-seo-basics`）
- タスク票：なし（この仕様書が兼ねる。司令塔のリレー・オーナーの指示。公開前チェックリストとの照合で、2026-12-01 に本番を curl で確かめた不具合）
- 関係する要件：NF（公開の準備）
- 関係する仕様書：T-12（docs/specs/T-12-release.md。振り分け・セキュリティのヘッダー）、T-44（紹介のページ）、T-82（docs/specs/T-82-landing-3sec.md 決めたこと6。紹介のページの OGP。この仕様書で実装する）、T-84・T-86（暇つぶしガチャ）、T-83（開いた回数）

## 概要
本番で次の4つを確かめた（2026-12-01）。`/robots.txt` と `/sitemap.xml` が SPA の `index.html`（`text/html`）を返す。ないパス（`/definitely-not-a-page-xyz`）も 200（ソフト404）。紹介のページ（`/`）の静的な HTML に OGP・`twitter:card`・canonical がない。
本物の robots.txt と sitemap.xml を出し、アプリの経路でも静的なファイルでもないパスには 404 を返し、紹介のページとガチャに OGP と canonical を入れる。

## 決めたこと
1. **robots.txt**（`text/plain`）：すべてのクローラーに公開ページを許し、`/api/` だけを止める。最後に `Sitemap: https://kokohima.app/sitemap.xml`。ビルドで作る（iOS のアプリ用のビルドには入れない）。
   ```
   User-agent: *
   Allow: /
   Disallow: /api/

   Sitemap: https://kokohima.app/sitemap.xml
   ```
   招待リンク・グループのリンク・誘いのリンクの受け口（`/invite`・`/group`・`/ring`・`/kokodou`）は止めない（X などのリンクのプレビューのクローラーは robots.txt を守るので、止めると貼ったときのカードが出なくなる）。
2. **sitemap.xml**（XML。sitemaps.org の `urlset`）：`https://kokohima.app/`・`/gacha`・`/gacha/r/<id>`（外した結果（`retired`）を除くすべて）・`/privacy`・`/terms`。ビルドで `items.json` から作る（中身を差し替えても手で直さない）。`lastmod` などは付けない（変わった日を正しく持っていないため）。ログインが要る画面と、リンクの受け口は入れない。
3. **ソフト404をやめる。** Worker の振り分けで、次のどれでもないパスは 404 と「ページが見つかりません」のページを返す。
   - `/api/`・`/.well-known/apple-app-site-association`・`/`・`/gacha`・`/gacha/r/...`（今のまま）
   - SPA の経路（`packages/shared` に表を置き、画面の振り分け（`App.tsx`）と同じにする）：`/availability`・`/invites`・`/friends`・`/login`・`/auth/complete`・`/invite`・`/kokodou`・`/ring`・`/group`・`/privacy`・`/terms`・`/welcome`・`/start`（T-93）・`/notifications`・`/settings` と `/settings/<1つ>`（設定の下の知らない経路は今のとおり設定のトップに移す。T-81）・`/invites/new`・`/broadcasts/new`・`/invites/<id>`・`/broadcasts/<id>`・`/meetups/<id>`・`/friends/<id>`・`/rings/<id>`
   - 静的なファイル（ビルドの `dist` にあるもの：`/assets/...`・`/sw.js`・`/manifest.webmanifest`・アイコン・`/landing/...`・`/gacha/og/...`・`/robots.txt`・`/sitemap.xml` など）
   SPA の経路は、Worker が `index.html` を返す（パスを `/` に置き換えて静的アセットから取る）。静的アセットの設定は `not_found_handling` を `single-page-application` から `none` にする（ないファイルを `index.html` で埋めない）。
4. **404 のページ**：ビルドの入口に `notfound.html` を足す（JavaScript なし・`noindex`）。ここ暇の見た目（T-11 のトークン）で、「ページが見つかりません」・短い説明・「ここ暇のトップへ」（`/`）・「暇つぶしガチャ」（`/gacha`）。断り・エラーの色は使わない（静かな表示）。`/notfound` を直接開いても 404。`HEAD` は本文なしの 404。iOS のアプリ用のビルドには入れない。
5. **OGP と canonical**（静的な HTML に書く。X・LINE などのクローラーは JavaScript を動かさない）：
   - 紹介のページ（`landing.html`。T-82 決めたこと6）：`og:type`「website」・`og:site_name`「ここ暇」・`og:locale`「ja_JP」・`og:title`「ここ暇」・`og:description`（`meta description` と同じ）・`og:image`「https://kokohima.app/landing/og.jpg」（1200×630 の JPEG。紹介のページの最初の1画面を撮ったもの。大きさを `og:image:width`・`og:image:height` でも書く）・`og:url`「https://kokohima.app/」・`twitter:card`「summary_large_image」・`<link rel="canonical" href="https://kokohima.app/">`。
   - 暇つぶしガチャ（`/gacha`・`/gacha/r/<id>`）：今の OGP はそのまま。`og:url` と同じ URL の `<link rel="canonical">` を足す。
   - SPA（`index.html`）は変えない（パスごとに canonical を静的に書けないため）。リンクの受け口（`/invite`・`/group`・`/ring`・`/kokodou`）だけは、Worker が固定の OGP を足す（docs/specs/T-94-invite-share-preview.md 決めたこと1）。
6. **壊さないもの**：`/gacha/r/<id>` の HTML と OGP・ない番号の `/gacha` へのリダイレクト（T-86）・リンクの受け口・API・`/` のログインの Cookie による振り分け（T-44）・開いた回数の数え方（T-83・T-85。404 は数えない）・WAF（このタスクでは触らない。`/wp-...` などは 404 になる）。

## 実装で決めたこと
- SPA の経路の表は `packages/shared/src/spaRoutes.ts`（`isSpaPath`）。`apps/web/src/spaRoutes.test.ts` が `App.tsx`・`router.ts` の経路の文字列と正規表現を読んで、表から漏れていないかを確かめる（画面に経路を足したら表にも足す。漏れると本番で 404 になる）。
- Worker（`apps/api/src/worker.ts`）：`/login` と SPA の経路はパスを `/` に置き換えて静的アセットから取る（クエリはそのまま）。それ以外は静的アセットに渡し、404 なら `/notfound` を取って 404 で返す（条件付きにせず、クエリを渡さない）。`/notfound` を直接開いても 404。
- robots.txt・sitemap.xml はビルドの Vite のプラグイン（`apps/web/seo/vitePlugin.ts`。中身は `apps/web/seo/files.ts`）で作る。静的アセットの `Content-Type` は、robots.txt が `text/plain; charset=utf-8`、sitemap.xml が `application/xml`（本番と同じ形のローカルで確かめた）。
- 404 のページの見た目は、紹介のページ・ガチャと同じ夜の見た目（`apps/web/src/notfound.css`）。
- `og.jpg` は、本番と同じ形で、ログインしていない `/` の最初の1画面を 1200×630・JPEG（品質 85）で撮ったもの（`apps/web/public/landing/README.md`）。
- ビルドの検査（`check-web-dist.mjs`）：外のオリジンを指す `href` の検査で、本番のオリジン（`https://kokohima.app/`）は外とみない（canonical のため）。`robots.txt`・`sitemap.xml`（外した結果を除くガチャの番号がすべてある）・`notfound.html`（script なし・`noindex`）を確かめる。`check-wrangler-config.mjs` は本番の `not_found_handling` が `none` かを確かめる。
- `/gacha/`（末尾のスラッシュ）は、静的アセットの `html_handling` で `/gacha` へ 307（今と同じ）。

## API
変えない。Worker の振り分け（`apps/api/src/worker.ts`）と静的アセットの設定（`apps/api/wrangler.jsonc` の `assets`）だけ。

## データ
変えない。

## 振る舞い
1. `GET /robots.txt` → 200、`Content-Type: text/plain`、決めたこと1の中身。
2. `GET /sitemap.xml` → 200、XML（`Content-Type` が `application/xml` か `text/xml`）、決めたこと2の URL。
3. `GET /definitely-not-a-page-xyz` → 404、404 のページ（`text/html`、セキュリティのヘッダー、`Cache-Control: no-cache`）。`/wp-login.php`・`/gacha/xyz`・`/invites/a/b` なども 404。
4. SPA の経路（`/login`・`/privacy`・`/invites/abc` など）を直接開く・再読み込みする → 200 で `index.html`（今と同じ）。
5. `/`（ログインの Cookie なし）→ 紹介のページに OGP と canonical。
6. 404 のときの数え方：数えない（`landing_daily_counts`・`login_funnel_daily_counts` に入れない）。

## 認可と秘匿
- 閲覧者IDの使い方：使わない（静的な配信と振り分けだけ）。
- 他人のデータに届かないことの保証：404 のページ・robots.txt・sitemap.xml は固定の中身で、利用者のデータを含まない。要求のパスやクエリを本文に入れない（反射しない）。
- 区別させない応答：SPA の経路は、ログインの有無・データの有無によらず 200 で同じ `index.html`（今と同じ。ID がある経路も形だけで決め、存在を確かめない）。
- sitemap.xml にログインが要る画面・リンクの受け口を入れない。

## テスト計画

### 単体テスト（実装PRで必須）
- [x] SPA の経路の表：`App.tsx` の振り分けにある経路（文字列と正規表現の形）がすべて表に当てはまる。表にないもの（`/x`・`/invites/a/b`・`/settingsx`・`/wp-login.php`）は当てはまらない
- [x] Worker：ないパスは 404 と 404 のページ（セキュリティのヘッダー・`no-cache`・`Set-Cookie` なし・パスを本文に入れない）。`HEAD` は本文なし。`/notfound` も 404。SPA の経路は `/` を取って 200。静的なファイルはそのまま。`/api/`・`/gacha`・`/gacha/r/<id>`・`/` の振り分けは今のまま。404 は数えない
- [x] ビルド：`robots.txt` と `sitemap.xml` の中身（ガチャの番号は外した結果を除くすべて、XML の文字を逃がす）。iOS のアプリ用のビルドに入らない。`notfound.html` に `noindex`、script がない
- [x] 紹介のページ：OGP・`twitter:card`・canonical があり、URL が `https://kokohima.app/` で始まる。`og:image` のファイルがあり 1200×630
- [x] ガチャのページ：canonical が `og:url` と同じ
- [x] ビルドの検査（`check-web-dist.mjs`）：`robots.txt`・`sitemap.xml`・`notfound.html` があること
- 他人のIDでは取得・更新できないテスト：API を足さないので対象外

### E2Eテスト（対象にする利用者の流れ）
- [x] 本番と同じ形（`e2e/release.spec.ts`）：`/robots.txt` が `text/plain`、`/sitemap.xml` が XML で `/gacha/r/1` を含む。`/definitely-not-a-page-xyz` が 404 で案内のページ（トップへのリンク）が出て CSP の違反がない。`/privacy`・`/login`・`/invites/abc` を直接開くと 200。`/` に OGP と canonical

## スコープ外
- SPA の画面ごとの OGP・canonical（リンクの受け口のカードは T-94 で足した）。
- WAF の規則（オーナーの判断待ち）。
- 構造化データ（JSON-LD）・検索エンジンへの登録。

## 確認事項（合意前に解消する）
- なし。

## 変更履歴
| 日付 | 変更内容 | 理由 |
| --- | --- | --- |
| 2026-12-01 | 実装：状態を実装済みに、テスト計画に印を付け、「実装で決めたこと」を足した。T-12 の `not_found_handling` の記述も直した | T-87 実装PR |
| 2026-12-01 | レビューの指摘を反映：iOS のアプリ用のビルドに入らないことのテスト（`apps/web/seo/appBuild.test.ts`）を足し、T-12・T-19・T-44・T-82・T-83・T-84 の古い記述（振り分け・`not_found_handling`・外のオリジンの検査・`/gacha/xyz`）を直した | 実装PRのレビュー |
| 2026-12-01 | 作成 | 司令塔のリレー（オーナーの指示・最優先。公開前チェックリストとの照合で見つかった robots.txt・sitemap.xml・ソフト404・OGP） |
| 2026-12-02 | SPA の経路にグループのリンクの受け口 `/group` を足した | T-68 実装PR（docs/specs/T-68-ring-group.md 決めたこと2） |
| 2026-12-05 | リンクの受け口に Worker で固定の OGP を足すことを、決めたこと5とスコープ外に書いた | T-94（docs/specs/T-94-invite-share-preview.md。Issue #359） |
