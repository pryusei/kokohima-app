# T-87 仕様書：検索とリンクの見え方の土台（robots.txt・sitemap.xml・404・OGP）

- 状態：合意済み（仕様書PR）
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
   招待リンク・輪のリンク・誘いのリンクの受け口（`/invite`・`/ring`・`/kokodou`）は止めない（X などのリンクのプレビューのクローラーは robots.txt を守るので、止めると貼ったときのカードが出なくなる）。
2. **sitemap.xml**（XML。sitemaps.org の `urlset`）：`https://kokohima.app/`・`/gacha`・`/gacha/r/<id>`（外した結果（`retired`）を除くすべて）・`/privacy`・`/terms`。ビルドで `items.json` から作る（中身を差し替えても手で直さない）。`lastmod` などは付けない（変わった日を正しく持っていないため）。ログインが要る画面と、リンクの受け口は入れない。
3. **ソフト404をやめる。** Worker の振り分けで、次のどれでもないパスは 404 と「ページが見つかりません」のページを返す。
   - `/api/`・`/.well-known/apple-app-site-association`・`/`・`/gacha`・`/gacha/r/...`（今のまま）
   - SPA の経路（`packages/shared` に表を置き、画面の振り分け（`App.tsx`）と同じにする）：`/availability`・`/invites`・`/friends`・`/login`・`/auth/complete`・`/invite`・`/kokodou`・`/ring`・`/privacy`・`/terms`・`/welcome`・`/notifications`・`/settings` と `/settings/<1つ>`（設定の下の知らない経路は今のとおり設定のトップに移す。T-81）・`/invites/new`・`/broadcasts/new`・`/invites/<id>`・`/broadcasts/<id>`・`/meetups/<id>`・`/friends/<id>`・`/rings/<id>`
   - 静的なファイル（ビルドの `dist` にあるもの：`/assets/...`・`/sw.js`・`/manifest.webmanifest`・アイコン・`/landing/...`・`/gacha/og/...`・`/robots.txt`・`/sitemap.xml` など）
   SPA の経路は、Worker が `index.html` を返す（パスを `/` に置き換えて静的アセットから取る）。静的アセットの設定は `not_found_handling` を `single-page-application` から `none` にする（ないファイルを `index.html` で埋めない）。
4. **404 のページ**：ビルドの入口に `notfound.html` を足す（JavaScript なし・`noindex`）。ここ暇の見た目（T-11 のトークン）で、「ページが見つかりません」・短い説明・「ここ暇のトップへ」（`/`）・「暇つぶしガチャ」（`/gacha`）。断り・エラーの色は使わない（静かな表示）。`/notfound` を直接開いても 404。`HEAD` は本文なしの 404。iOS のアプリ用のビルドには入れない。
5. **OGP と canonical**（静的な HTML に書く。X・LINE などのクローラーは JavaScript を動かさない）：
   - 紹介のページ（`landing.html`。T-82 決めたこと6）：`og:type`「website」・`og:site_name`「ここ暇」・`og:locale`「ja_JP」・`og:title`「ここ暇」・`og:description`（`meta description` と同じ）・`og:image`「https://kokohima.app/landing/og.jpg」（1200×630 の JPEG。紹介のページの最初の1画面を撮ったもの）・`og:url`「https://kokohima.app/」・`twitter:card`「summary_large_image」・`<link rel="canonical" href="https://kokohima.app/">`。
   - 暇つぶしガチャ（`/gacha`・`/gacha/r/<id>`）：今の OGP はそのまま。`og:url` と同じ URL の `<link rel="canonical">` を足す。
   - SPA（`index.html`）は変えない（パスごとに canonical を静的に書けないため）。
6. **壊さないもの**：`/gacha/r/<id>` の HTML と OGP・ない番号の `/gacha` へのリダイレクト（T-86）・リンクの受け口・API・`/` のログインの Cookie による振り分け（T-44）・開いた回数の数え方（T-83・T-85。404 は数えない）・WAF（このタスクでは触らない。`/wp-...` などは 404 になる）。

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
- [ ] SPA の経路の表：`App.tsx` の振り分けにある経路（文字列と正規表現の形）がすべて表に当てはまる。表にないもの（`/x`・`/invites/a/b`・`/settingsx`・`/wp-login.php`）は当てはまらない
- [ ] Worker：ないパスは 404 と 404 のページ（セキュリティのヘッダー・`no-cache`・`Set-Cookie` なし・パスを本文に入れない）。`HEAD` は本文なし。`/notfound` も 404。SPA の経路は `/` を取って 200。静的なファイルはそのまま。`/api/`・`/gacha`・`/gacha/r/<id>`・`/` の振り分けは今のまま。404 は数えない
- [ ] ビルド：`robots.txt` と `sitemap.xml` の中身（ガチャの番号は外した結果を除くすべて、XML の文字を逃がす）。iOS のアプリ用のビルドに入らない。`notfound.html` に `noindex`、script がない
- [ ] 紹介のページ：OGP・`twitter:card`・canonical があり、URL が `https://kokohima.app/` で始まる。`og:image` のファイルがあり 1200×630
- [ ] ガチャのページ：canonical が `og:url` と同じ
- [ ] ビルドの検査（`check-web-dist.mjs`）：`robots.txt`・`sitemap.xml`・`notfound.html` があること
- 他人のIDでは取得・更新できないテスト：API を足さないので対象外

### E2Eテスト（対象にする利用者の流れ）
- [ ] 本番と同じ形（`e2e/release.spec.ts`）：`/robots.txt` が `text/plain`、`/sitemap.xml` が XML で `/gacha/r/1` を含む。`/definitely-not-a-page-xyz` が 404 で案内のページ（トップへのリンク）が出て CSP の違反がない。`/privacy`・`/login`・`/invites/abc` を直接開くと 200。`/` に OGP と canonical

## スコープ外
- SPA の画面ごとの OGP・canonical（招待リンクなどのプレビューのカード）。
- WAF の規則（オーナーの判断待ち）。
- 構造化データ（JSON-LD）・検索エンジンへの登録。

## 確認事項（合意前に解消する）
- なし。

## 変更履歴
| 日付 | 変更内容 | 理由 |
| --- | --- | --- |
| 2026-12-01 | 作成 | 司令塔のリレー（オーナーの指示・最優先。公開前チェックリストとの照合で見つかった robots.txt・sitemap.xml・ソフト404・OGP） |
