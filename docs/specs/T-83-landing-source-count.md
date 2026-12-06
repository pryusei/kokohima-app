# T-83 仕様書：紹介のページの流入元を日ごとに数える

- 状態：実装済み（実装PR #317）
- 変更：T-92（docs/specs/T-92-signup-src-first-friend.md）で、紹介のページの `?src=` を登録した利用者の行（`users.signup_src`）にも残すようにした（Cookie → ログインの開始の記録 → 利用者）。日ごとの数はこのまま
- タスク票：なし（この仕様書が兼ねる。司令塔の割り振り「流入元計測（Referer ホスト日次集計）。2週目の判定の前提」。番号は T-82 の仕様書PRで台帳 docs/tasks/REGISTRY.md に足した）
- 関係する要件：NF-08（個人が特定されない集計）、要求定義書「収益の方針」
- 関係する仕様書：T-44（docs/specs/T-44-landing.md。決めたこと9「解析・追跡はしない。Worker も `/` の要求を数えたり記録したりしない」をこの仕様書で変える）、T-12（docs/specs/T-12-release.md「振り分け」）、T-19（プライバシー ポリシー）、T-17（保存期間）、T-64（docs/specs/T-64-log-allowlist.md）、T-82（docs/specs/T-82-landing-3sec.md）

## 概要
TikTok・Instagram などからの流入が、紹介のページ（`/`）にどれだけ来ているかを、来た元の種類ごと・日ごとの数だけで数える。あわせて、登録した人の数を、招待リンク・輪のリンク・誘いのリンクから来たか（手渡し）どうかで分けて、日ごとの数だけで数える。2週目の判定（どの SNS からの流入を続けるか、手渡しと SNS のどちらが伸びているか）の前提にする。
誰が開いたかは記録しない（IP アドレス・Cookie・端末の情報・来た元の URL の全体は残さない）。外のアクセス解析のツールは使わない。

## 決めたこと（2026-11-30、司令塔の回答で、すべて推奨の A に決めた）
1. **T-44 決めたこと9を変える。** 「Worker は `/` の要求を数えたり記録したりしない」を、「紹介のページを返したときだけ、来た元の種類ごと・日ごとの数を1つ増やす。誰が開いたかは記録しない」にする。解析のスクリプト・ピクセル・外のツールを入れないことは変えない。
2. **来た元は、決めた種類にまとめて数える。`other` のときだけ、来たサイトのドメインも残す。** 来た元のホストを、`tiktok`・`instagram`・`x`・`line`・`facebook`・`threads`・`youtube`・`producthunt`・`search`（Google・Yahoo!・Bing）・`internal`（kokohima.app 自身）・`other`・`none`（Referer がない）のどれかにまとめる。`other` のときは、ホスト（小文字、末尾の `.` と先頭の `www.` を除く、100文字まで、英数字・`.`・`-` だけ）を列 `host` に残す。個人や端末の名前が入りやすいものは残さない：IPv4 の形（`^\d+(\.\d+){3}$`）、ドットを含まない1語、最後のラベルが数字だけ、末尾が `.local`・`.localhost`・`.internal`・`.lan`・`.home.arpa`・`.test`・`.invalid`・`.example` のものは `host` を空にする。個人の名前が入りやすい共有サービスの下のホストは、接尾辞だけにまとめる（`github.io`・`hatenablog.com`・`hatenablog.jp`・`hateblo.jp`・`hatenadiary.com`・`vercel.app`・`netlify.app`・`pages.dev`・`workers.dev`・`notion.site`・`blogspot.com`・`substack.com`・`wordpress.com`・`fc2.com`・`livedoor.blog`・`note.jp`。`taro.github.io` → `github.io`）。ほかの種類では `host` は空。URL のパス・クエリ・全体は残さない。（2026-11-30 に直した：掲載サイト8件の公開と Product Hunt のローンチ（12/1）で、どの掲載サイトから何人来たかを見る必要が出たため。種類にまとめるだけでは、掲載サイトがすべて `other` になり見分けられない。サイトのドメインは個人を特定しない）
3. **`?src=` を Referer より先に見る。** アプリ内ブラウザは Referer を送らないことが多い（TikTok のプロフィールのリンクなど）。紹介のページの URL に `?src=tiktok` のように付けて貼り、その値が決めた種類（決めたこと2の `tiktok`〜`producthunt`、と `gacha`・`friend`）のどれかなら、それを来た元にする。種類にない値は無視して Referer を見る。オーナーが SNS に貼る URL は `https://kokohima.app/?src=<種類>` にする。
4. **登録した数は、SNS の来た元に結び付けない。経路は「手渡し」と「それ以外」の2つにだけ分ける。** 登録した数を日ごとに、経路 `handoff`（招待リンク・輪のリンク・誘いのリンクのどれかを開いてから登録した）と `other`（それ以外。紹介のページ・SNS から来た人を含む）に分けて数える。経路は、新しい利用者を作るときに、要求に招待の Cookie（`__Host-kh_invite`）・輪の Cookie（`__Host-kh_ring`）・誘いのリンクの Cookie（`__Host-kh_link_invite`）のどれかがあるかだけで決める（T-02・T-38・T-37 の今の Cookie。1時間）。来た元の種類（tiktok など）はログインの途中に運ばない。戦略の KPI の経路別（手渡し経由／SNS 経由）と並べて見るため（司令塔の回答）。（A＝来た元に結び付けない／B＝来た元をログインまで運ぶ、のうち A に決め、経路の2分けを足した）Apple のログイン（form_post。クロスサイトの POST）では、SameSite=Lax の招待・輪の Cookie が届かず `other` になる。Apple のログインを有効にするとき見直す。
5. **数は D1 に、日ごとに1行で置く。** 表 `landing_daily_counts` に `(日, ページ, 来た元, ホスト)` ごとの開いた数を、表 `signup_daily_counts` に `(日, 経路)` ごとの登録した数を足していく。（A＝D1 の表／B＝ログ（`logEvent`）で数える、のうち A に決めた。ログは数日で消え、2週目の判定に足りないため）
6. **残す期間は400日。** 1年前の同じ時期と比べられるようにする。毎日の掃除で、400日より古い日の行を消す。
7. **ボットは数えない。** User-Agent に `bot`・`crawler`・`spider`・`facebookexternalhit`・`WhatsApp`・`HeadlessChrome` を含む要求は数えない（大文字小文字を区別しない。`Slackbot`・`Discordbot`・`TelegramBot`・`Twitterbot` は `bot` で当たる）。User-Agent が空の要求も数えない。LINE のアプリ内ブラウザ（UA に「 Line/」）は本物の人なので数える。User-Agent は判定にだけ使い、残さない。
8. **数えたことで、ページの返事を遅らせない。** 足す処理は `ctx.waitUntil` で返事のあとに行う。失敗しても紹介のページはそのまま返す。
9. **ページは「紹介のページ」と「暇つぶしガチャ」。** 列 `page` は `landing`（`/` で紹介のページを返したとき）か `gacha`（T-84。`/gacha` と `/gacha/r/<番号>` を返したとき）。ガチャのページを数える呼び出しは、T-84 の実装（#316）が先に main に入ったので、T-83 の実装PRで `apps/api/src/worker.ts` の振り分けに足した（数える関数は `countPageView(page, request, …)`）。ガチャはログインと関係がないので、ログイン済みかどうかは見ない。

## API
変えない（新しい経路はない）。数を読む画面も作らない。読み方は「振る舞い 5.」。

## データ
新しい表（マイグレーション `apps/api/migrations/0026_landing_counts.sql`。0026（0023〜0025 は開いているほかのブランチが使っていたため））。

```sql
CREATE TABLE landing_daily_counts (
  day TEXT NOT NULL,              -- 日本時間の日付 'YYYY-MM-DD'
  page TEXT NOT NULL,             -- 'landing' か 'gacha'（決めたこと9）
  source TEXT NOT NULL,           -- 決めたこと2・3の種類のどれか
  host TEXT NOT NULL DEFAULT '',  -- source が 'other' のときだけ、来たサイトのドメイン。ほかは ''
  views INTEGER NOT NULL,         -- ページを返した数
  PRIMARY KEY (day, page, source, host)
);

CREATE TABLE signup_daily_counts (
  day TEXT NOT NULL,        -- 日本時間の日付 'YYYY-MM-DD'
  route TEXT NOT NULL,      -- 'handoff'（招待リンク・輪のリンク・誘いのリンクから）か 'other'
  signups INTEGER NOT NULL, -- 新しく作った利用者の数
  PRIMARY KEY (day, route)
);
```
- 利用者・セッション・端末に結び付く列を持たない。
- どちらの表も、掃除は `day < ?`（主キーの先頭が `day` なので、インデックスを足さずに済む）。

## 振る舞い

### 1. 数える要求
- 紹介のページ：`apps/api/src/worker.ts` の `fetchHome` で、ログインの Cookie がなく、紹介のページを返すときだけ `page='landing'` で数える（ログイン済みの人の `/` は数えない）。
- ガチャ：`/gacha` と、番号が正しい `/gacha/r/<番号>` を返すとき、ログインの Cookie によらず `page='gacha'` で数える（決めたこと9。404 は数えない）。
- `GET` だけ（`HEAD` は数えない）。返事の状態が 200 のときだけ。
- `ASSETS` がない環境（ローカル・E2E・単体テスト）では、今と同じく紹介のページを返さないので数えない。

### 2. 来た元の決め方（純粋な関数。`domain` に置く）
- 置き場所：新しいコンテキスト `analytics`（`apps/api/src/analytics/`）。来た元・ボット・ホストの形・日本時間の日付・経路は `domain/landingSource.ts`、数える・掃除の処理は `application/counts.ts`（`countPageView`・`countSignup`・`cleanupLandingCounts`）、SQL は `infra/repository.ts`。
1. URL の `src` の値（1つめ）が決めたこと3の種類なら、それ。
2. なければ Referer のホストを小文字にし、次の順で当てる。`tiktok.com` とその下（`www.`・`vm.`・`vt.` など）→ `tiktok`、`instagram.com`・`l.instagram.com` → `instagram`、`t.co`・`x.com`・`twitter.com` → `x`、`line.me` とその下 → `line`、`facebook.com`・`l.facebook.com`・`m.facebook.com` → `facebook`、`threads.net`・`threads.com` → `threads`、`youtube.com`・`youtu.be`・`m.youtube.com` → `youtube`、`producthunt.com` とその下 → `producthunt`、`google.` で始まるか `.google.` を含む・`search.yahoo.co.jp`・`bing.com` → `search`、`kokohima.app` → `internal`、それ以外 → `other`（このときだけ、決めたこと2の形に直したホストを `host` に入れる。形に合わなければ `host` は空）。
3. Referer がない・読めない（URL として読めない、`http:`・`https:` でない）→ `none`。
4. ボット（決めたこと7）は、来た元を決める前に外す。

### 3. 足し方
- `INSERT INTO landing_daily_counts (day, page, source, host, views) SELECT ?day, ?page, ?source, CASE WHEN ?host = '' OR (その行がある) OR (その日・そのページの source='other' で host<>'' の行の数) < 100 THEN ?host ELSE '' END, 1 WHERE true ON CONFLICT (day, page, source, host) DO UPDATE SET views = views + 1`（1つの文。`apps/api/src/analytics/infra/repository.ts`）
- 上限（書き込みの悪用への耐性）：
  - `other` のドメインの行は、日・ページごとに100まで（`OTHER_HOSTS_PER_DAY_PAGE`）。超えた新しいドメインは `host=''` の行に寄せて数える（すでにある行はそのまま増える）。
  - 足す前に、`waitUntil` の中で既存の回数の上限（`RL_PUBLIC`、60秒に30回。キーは `page_views:<IP>`。IP は `http/rateLimit.ts` の `clientKeyOf` で作る。IPv6 は /64）で、同じ IP からの数え過ぎを抑える。超えたら足さない。返事は変えず、ログも出さない。IP は判定のキーにだけ使い、残さない。IP が読めないときは上限をかけない（既存の回数の上限と同じ）。判定そのものが失敗したら足さずに `landing_count_failed`。
- `day` は要求を受けた時刻の日本時間の日付。
- 失敗したら `logEvent("landing_count_failed", { name })`（`name` はエラーの名前だけ。許可リスト docs/specs/T-64-log-allowlist.md に足す）。返事は変えない。

### 4. 登録した数
- identity の新しい利用者を作るところ（`apps/api/src/identity/infra/repository.ts` の `users` への INSERT と同じ処理の中）で、`signup_daily_counts` の `(日, 経路)` を1つ足す（`INSERT ... ON CONFLICT (day, route) DO UPDATE SET signups = signups + 1`）。
- 経路：要求に `__Host-kh_invite`・`__Host-kh_ring`・`__Host-kh_link_invite` のどれかの Cookie（値が空でない）があれば `handoff`、なければ `other`。Cookie の値は読まない・残さない。
- 数えるのに失敗しても、ログインは止めない（`logEvent("signup_count_failed", { name })`。許可リストに足す）。
- 既存の利用者のログインは数えない。退会しても数は減らさない。

### 5. 掃除
- 毎分の掃除（`apps/api/src/jobs/dispatch.ts` の `cleanupExpired`。お知らせの日ごとの数と同じ）に `cleanup_landing_counts` を足す（`CRON_STEPS`。`runStep`）。日本時間で400日より前の `day` の行を、2つの表から消す。日ごとの行なので、日が変わった最初の実行で消え、ほかの実行では何も消さない（主キーの範囲で読むだけ）。

### 6. 読み方（人が行う）
オーナーが手元で、次のように読む（画面は作らない）。
```bash
pnpm --filter api exec wrangler d1 execute DB --remote --env prod --command "SELECT day, page, source, host, views FROM landing_daily_counts WHERE day >= date('now', '+9 hours', '-14 days') ORDER BY day, page, views DESC"
```
登録した数（日ごと・経路ごと）：
```bash
pnpm --filter api exec wrangler d1 execute DB --remote --env prod --command "SELECT day, route, signups FROM signup_daily_counts WHERE day >= date('now', '+9 hours', '-14 days') ORDER BY day, route"
```
2週目の判定では、戦略の KPI の経路別に、手渡し経由＝`signup_daily_counts` の `handoff`、SNS 経由＝`landing_daily_counts` の SNS の種類（`tiktok`〜`youtube`）の開いた数と、`signup_daily_counts` の `other` を並べて見る。

## 認可と秘匿
- 閲覧者IDの使い方：使わない（ログインの前の要求だけを数える）。
- 他人のデータに届かないことの保証：2つの表は利用者に結び付く列を持たない。読む API もない。
- 区別させない応答：紹介のページの返事は、数えたかどうか・失敗したかどうかで変わらない。
- 残さないもの：IP アドレス、Cookie、User-Agent、Referer の URL（パス・クエリ）、`other` 以外のときのホスト、`src` の種類にない値。`other` のときのホスト（サイトのドメイン）だけは残す（決めたこと2）。
- プライバシー ポリシーを直す（T-19 決めたこと17。予告なし、改定日はマージしてデプロイする日）：
  - 「集める情報」に「紹介のページと暇つぶしガチャを開いた回数（来た元の種類ごと・日ごとの数だけ。決めた種類にないサイトから来たときは、そのサイトのドメインも）と、登録した人の数（招待リンク・グループのリンク・誘いのリンクから来たかどうかで分けた、日ごとの数だけ）。誰が開いたか・誰が登録したかが分かる情報は記録しません」を足す。
  - 「3. 使う目的」に「どこから来た人が多いかを日ごとの数で知り、紹介のしかたを良くするため」を1項目足す。
  - 冒頭の「アクセス解析のツールも使いません。」は「外のアクセス解析のツールは使いません。」にする。
  - 「10. Cookie と、端末に置くもの」：新しい Cookie は使わない。招待リンク・グループのリンク・誘いのリンクの Cookie の行に「登録した人の数を、招待リンク・グループのリンク・誘いのリンクから来たかどうかで分けて数えるときにも、この Cookie があるかだけを見ます（値は残しません）」を足す（決めたこと4で、この Cookie の有無を経路に使うため）。
  - 「8. 保存する期間」に「紹介のページと暇つぶしガチャを開いた回数、ログインの画面を開いた回数とログインを始めた・終えた回数、登録した人の数（日ごとの数だけ）：その日から400日を過ぎたら消します。」を足す（日数は `RETENTION.landingCountsDays` から出す）。
  - `packages/shared/src/retention.ts` に400日（`landingCountsDays`）を足す。T-17「1.」の表にも足す。

## テスト計画

### 単体テスト（実装PRで必須）
- [x] 来た元の関数（`apps/api/src/analytics/domain/landingSource.test.ts`）：`producthunt.com` は `producthunt`、`src=gacha`・`src=friend` はそのまま。`other` のときだけ `host` に形を直したドメイン（`www.` を除く・小文字・100文字まで・英数字と `.`・`-` だけ。合わなければ空）、ほかの種類では空。`src` の種類が Referer より先、種類にない `src` は無視、決めたこと2の各ホストの例（`vm.tiktok.com`・`l.instagram.com`・`t.co`・`www.google.co.jp` など）、`kokohima.app` は `internal`、知らないホストは `other`、Referer なしは `none`、壊れた Referer は `none`
- [x] ボットの判定：決めたこと7の例は数えない、LINE のアプリ内ブラウザ・Safari・Chrome は数える
- [x] `countPageView`：`page='gacha'` でも数え、ログインの Cookie があっても数える
- [x] `fetchHome`：Cookie なしの `GET /` で `page='landing'` の行が1つ増える（`waitUntil` に渡る）。Cookie ありの `/`・`HEAD`・`/login` では増えない。同じ日・同じ来た元は1行で数が増える。D1 が失敗しても紹介のページが 200 で返り、`landing_count_failed` が出る
- [x] 日付：日本時間の0時の前後で日が分かれる
- [x] 登録した数：新しい利用者を作ると、招待の Cookie か輪の Cookie があれば `handoff`、なければ `other` が1つ増える。既存の利用者のログインでは増えない。D1 の失敗でもログインは通り、`signup_count_failed` が出る
- [x] 掃除：2つの表の、400日より前の行だけを消す
- [x] ログ：`landing_count_failed`・`signup_count_failed` が許可リストにあり、`name` 以外の項目を出さない
- [x] プライバシー ポリシー：足した文と直した文がある（`legal.test.tsx`。「2.」「3.」「8.」「10.」）。`retention.ts` の400日
- [x] ホストの形：末尾の `.`、IPv4（10進の `http://3232235778/` を含む）・`localhost`・`.local` などは空、共有サービスの下は接尾辞（`taro.github.io` → `github.io`）
- [x] 上限：101個めの新しいドメインは `host=''` に入る。同じ IP の数え過ぎは `page_views:<IP>`（`RL_PUBLIC`）で止まり、返事は変わらない
- [x] ガチャ：`/gacha` と番号の正しい `/gacha/r/<番号>` を数え、404・HEAD・ない `/gacha/xyz`（T-87 から 404）は数えない（`apps/api/src/worker.test.ts`）
- 他人のIDでは取得・更新できないテスト：読む API がなく、表が利用者に結び付かないので対象外

### E2Eテスト（対象にする利用者の流れ）
- 対象なし。紹介のページの見た目と返事は変わらず、数は本番と同じ形の E2E の環境では D1 の中身を外から読めないため、Worker の単体テストで確かめる。`e2e/release.spec.ts` の今のテスト（`/` が紹介のページで、CSP の違反がない）がそのまま通ることを確かめる。→ 2026-11-30、実装PRのブランチで release の15件がすべて通った。

## スコープ外
- SNS の来た元ごとの登録した数（決めたこと4の B）。
- 数を見る画面・ダッシュボード。
- `/` 以外のページ（招待・輪の受け口など）の流入元。
- 外のアクセス解析のツール（Cloudflare Web Analytics を含む）。

## 確認事項（合意前に解消する）
1. ~~「2週目の判定」で何を見るか~~ → 「来た元ごとの開いた数＋登録した数」で足りる（2026-11-30、司令塔）。戦略の KPI の経路別（手渡し経由／SNS 経由）に合わせ、登録した数を経路で2つに分けた（決めたこと4）。
2. オーナーが SNS に貼る URL を `https://kokohima.app/?src=tiktok` などにできるか（決めたこと3）。

## 変更履歴
| 日付 | 変更内容 | 理由 |
| --- | --- | --- |
| 2026-11-30 | 作成。決めたこと1〜8（推奨つき）。T-44 決めたこと9を変える | 司令塔の割り振り（2週目の判定の前提） |
| 2026-11-30 | 決めたこと2を直し、`other` のときだけ来たサイトのドメインを残す形にした。種類に `producthunt` を、`src` に `gacha`・`friend` を、表に `page`（紹介のページ／ガチャ）と `host` を足した（決めたこと9） | 掲載サイト8件の公開と Product Hunt のローンチ（司令塔の優先の指示）、T-84 |
| 2026-11-30 | 決めたこと1〜8を A に決めた。登録した数を、経路（手渡し／それ以外）ごとの日ごとの数で数える形にした（表 `signup_daily_counts`）。確認事項1を閉じた | 司令塔の回答（戦略の KPI の経路別と合わせる） |
| 2026-11-30 | 置き場所（コンテキスト `analytics`）、http(s) でない Referer は `none`、掃除は毎分の `cleanupExpired` で行うこと、プライバシー ポリシーの「8.」の1行を書いた | T-83 実装PR |
| 2026-11-30 | ガチャ（T-84）が先に main に入ったので、`/gacha` と番号の正しい `/gacha/r/<番号>` を返したときに `page='gacha'` で数える呼び出しを、この実装PRで足した | T-84 の実装PR（#316）のマージ |
| 2026-11-30 | セキュリティのレビューで、`other` のドメインの上限（日・ページごとに100）、同じ IP の数え過ぎの上限（`RL_PUBLIC`）、残すホストの形（IP・端末の名前・共有サービス）を足した。プライバシー ポリシーの「3.」「10.」の文を足した。Apple のログインの注記、マイグレーションの番号、用語（輪のリンク）、状態とテスト計画を実装に合わせた | 実装PR（#317）のレビュー |
| 2026-11-30 | main（T-37。#272）を取り込み、誘いのリンクの Cookie（`__Host-kh_link_invite`）も経路 `handoff` に含めた。ポリシーの文を「招待リンク・輪のリンク・誘いのリンク」にした | T-37 のマージ |
| 2026-11-30 | プライバシー ポリシーの文の「輪」を「グループ」にした（画面の言葉の言い換え） | T-68 実装PR（docs/specs/T-68-ring-group.md 決めたこと2） |
| 2026-12-01 | プライバシー ポリシーの「2.」の T-83 の行に、T-85 のログインの画面を開いた回数と、ログインを始めた・終えた回数の文を足した。掃除（400日）に `login_funnel_daily_counts` を含めた。`page_views` の回数の上限を T-85 の数にも使う | T-85 実装PR（docs/specs/T-85-signup-funnel.md 決めたこと4・5） |
| 2026-12-05 | 登録の来た元を利用者の行にも残す変更は T-92、と頭に書いた | T-92 |
