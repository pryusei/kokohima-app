# T-83 仕様書：紹介のページの流入元を日ごとに数える

- 状態：下書き（仕様書PR）
- タスク票：なし（この仕様書が兼ねる。司令塔の割り振り「流入元計測（Referer ホスト日次集計）。2週目の判定の前提」。番号は T-82 の仕様書PRで台帳 docs/tasks/REGISTRY.md に足した）
- 関係する要件：NF-08（個人が特定されない集計）、要求定義書「収益の方針」
- 関係する仕様書：T-44（docs/specs/T-44-landing.md。決めたこと9「解析・追跡はしない。Worker も `/` の要求を数えたり記録したりしない」をこの仕様書で変える）、T-12（docs/specs/T-12-release.md「振り分け」）、T-19（プライバシー ポリシー）、T-17（保存期間）、T-64（docs/specs/T-64-log-allowlist.md）、T-82（docs/specs/T-82-landing-3sec.md）

## 概要
TikTok・Instagram などからの流入が、紹介のページ（`/`）にどれだけ来ているかを、来た元の種類ごと・日ごとの数だけで数える。2週目の判定（どの SNS からの流入を続けるか）の前提にする。
誰が開いたかは記録しない（IP アドレス・Cookie・端末の情報・来た元の URL の全体は残さない）。外のアクセス解析のツールは使わない。

## 決めたこと（判断してほしいこと。返事がなければ A で進める）
1. **T-44 決めたこと9を変える。** 「Worker は `/` の要求を数えたり記録したりしない」を、「紹介のページを返したときだけ、来た元の種類ごと・日ごとの数を1つ増やす。誰が開いたかは記録しない」にする。解析のスクリプト・ピクセル・外のツールを入れないことは変えない。
2. **来た元は、決めた種類にまとめて数える。** 案：A＝来た元のホストを、`tiktok`・`instagram`・`x`・`line`・`facebook`・`threads`・`youtube`・`search`（Google・Yahoo!・Bing）・`internal`（kokohima.app 自身）・`other`・`none`（Referer がない）のどれかにまとめ、ホストそのものは残さない（推奨。数える値が増えず、思わぬサイト名が残らない）／B＝ホスト（`www.` を除いたもの）をそのまま残す（細かく分かるが、個人のブログなどの名前も残る）。**推奨 A**
3. **`?src=` を Referer より先に見る。** アプリ内ブラウザは Referer を送らないことが多い（TikTok のプロフィールのリンクなど）。紹介のページの URL に `?src=tiktok` のように付けて貼り、その値が決めた種類（決めたこと2の `tiktok`〜`youtube`）のどれかなら、それを来た元にする。種類にない値は無視して Referer を見る。オーナーが SNS に貼る URL は `https://kokohima.app/?src=<種類>` にする。
4. **登録した数は、来た元に結び付けない。** 案：A＝来た元ごとの数は紹介のページを開いた数だけにする。登録した数は日ごとの合計だけを、今ある `users.created_at` から数える（推奨。ログインの流れと Cookie を変えずに済む。2週目は「どこから来たか」と「その週に何人登録したか」を並べて見る）／B＝来た元をログインの途中まで運び、登録した数も来た元ごとに数える（どの SNS が登録につながったかまで分かるが、OAuth の state と Cookie を変え、T-01・T-32・プライバシー ポリシーの Cookie の節も直す）。**推奨 A**
5. **数は D1 に、日ごとに1行で置く。** 案：A＝表 `landing_daily_counts` に `(日, 来た元)` ごとの数を足していく（推奨。今の構成のまま読める。2週間以上前の数も残る）／B＝ログ（`logEvent`）に出して Workers Logs で数える（表は要らないが、ログは数日で消えるので2週目の判定に足りない）。**推奨 A**
6. **残す期間は400日。** 1年前の同じ時期と比べられるようにする。毎日の掃除で、400日より古い日の行を消す。
7. **ボットは数えない。** User-Agent に `bot`・`crawler`・`spider`・`facebookexternalhit`・`WhatsApp`・`HeadlessChrome` を含む要求は数えない（大文字小文字を区別しない。`Slackbot`・`Discordbot`・`TelegramBot`・`Twitterbot` は `bot` で当たる）。User-Agent が空の要求も数えない。LINE のアプリ内ブラウザ（UA に「 Line/」）は本物の人なので数える。User-Agent は判定にだけ使い、残さない。
8. **数えたことで、ページの返事を遅らせない。** 足す処理は `ctx.waitUntil` で返事のあとに行う。失敗しても紹介のページはそのまま返す。

## API
変えない（新しい経路はない）。数を読む画面も作らない。読み方は「振る舞い 5.」。

## データ
新しい表（マイグレーションを1つ足す。番号は実装PRのときの main の次の番号）。

```sql
CREATE TABLE landing_daily_counts (
  day TEXT NOT NULL,        -- 日本時間の日付 'YYYY-MM-DD'
  source TEXT NOT NULL,     -- 決めたこと2の種類のどれか
  views INTEGER NOT NULL,   -- 紹介のページを返した数
  PRIMARY KEY (day, source)
);
```
- 利用者・セッション・端末に結び付く列を持たない。
- 掃除は `day < ?`（主キーの先頭が `day` なので、インデックスを足さずに済む）。

## 振る舞い

### 1. 数える要求
- `apps/api/src/worker.ts` の `fetchHome` で、ログインの Cookie がなく、紹介のページを返すときだけ数える（ログイン済みの人の `/` は数えない）。
- `GET` だけ（`HEAD` は数えない）。返事の状態が 200 のときだけ。
- `ASSETS` がない環境（ローカル・E2E・単体テスト）では、今と同じく紹介のページを返さないので数えない。

### 2. 来た元の決め方（純粋な関数。`domain` に置く）
1. URL の `src` の値（1つめ）が決めたこと3の種類なら、それ。
2. なければ Referer のホストを小文字にし、次の順で当てる。`tiktok.com` とその下（`www.`・`vm.`・`vt.` など）→ `tiktok`、`instagram.com`・`l.instagram.com` → `instagram`、`t.co`・`x.com`・`twitter.com` → `x`、`line.me` とその下 → `line`、`facebook.com`・`l.facebook.com`・`m.facebook.com` → `facebook`、`threads.net`・`threads.com` → `threads`、`youtube.com`・`youtu.be`・`m.youtube.com` → `youtube`、`google.` で始まるか `.google.` を含む・`search.yahoo.co.jp`・`bing.com` → `search`、`kokohima.app` → `internal`、それ以外 → `other`。
3. Referer がない・読めない → `none`。
4. ボット（決めたこと7）は、来た元を決める前に外す。

### 3. 足し方
- `INSERT INTO landing_daily_counts (day, source, views) VALUES (?, ?, 1) ON CONFLICT (day, source) DO UPDATE SET views = views + 1`
- `day` は要求を受けた時刻の日本時間の日付。
- 失敗したら `logEvent("landing_count_failed", { name })`（`name` はエラーの名前だけ。許可リスト docs/specs/T-64-log-allowlist.md に足す）。返事は変えない。

### 4. 掃除
- 毎日の掃除に `cleanup_landing_counts` を足す（`CRON_STEPS`）。日本時間で400日より前の `day` の行を消す。

### 5. 読み方（人が行う）
オーナーが手元で、次のように読む（画面は作らない）。
```bash
pnpm --filter api exec wrangler d1 execute DB --remote --env prod --command "SELECT day, source, views FROM landing_daily_counts WHERE day >= date('now', '+9 hours', '-14 days') ORDER BY day, views DESC"
```
登録した数（日ごと、日本時間）：
```bash
pnpm --filter api exec wrangler d1 execute DB --remote --env prod --command "SELECT date(created_at / 1000, 'unixepoch', '+9 hours') AS day, count(*) AS signups FROM users GROUP BY day ORDER BY day DESC LIMIT 14"
```
（退会した人は `users` から消えるので、登録した数には入らない。2週目の判定には足りるとして受け入れる）

## 認可と秘匿
- 閲覧者IDの使い方：使わない（ログインの前の要求だけを数える）。
- 他人のデータに届かないことの保証：表は利用者に結び付く列を持たない。読む API もない。
- 区別させない応答：紹介のページの返事は、数えたかどうか・失敗したかどうかで変わらない。
- 残さないもの：IP アドレス、Cookie、User-Agent、Referer の URL とホスト、`src` の種類にない値。
- プライバシー ポリシーを直す（T-19 決めたこと17。予告なし、改定日はマージしてデプロイする日）：
  - 「集める情報」に「紹介のページを開いた回数（来た元の種類ごと・日ごとの数だけ。TikTok などのどこから来たかの種類のほかは、誰が開いたかが分かる情報を記録しません）」を足す。
  - 冒頭の「アクセス解析のツールも使いません。」は「外のアクセス解析のツールは使いません。」にする。
  - 「10. Cookie と、端末に置くもの」は変えない（Cookie を使わないため）。
  - `packages/shared/src/retention.ts` に400日を足す。

## テスト計画

### 単体テスト（実装PRで必須）
- [ ] 来た元の関数：`src` の種類が Referer より先、種類にない `src` は無視、決めたこと2の各ホストの例（`vm.tiktok.com`・`l.instagram.com`・`t.co`・`www.google.co.jp` など）、`kokohima.app` は `internal`、知らないホストは `other`、Referer なしは `none`、壊れた Referer は `none`
- [ ] ボットの判定：決めたこと7の例は数えない、LINE のアプリ内ブラウザ・Safari・Chrome は数える
- [ ] `fetchHome`：Cookie なしの `GET /` で1つ増える（`waitUntil` に渡る）。Cookie ありの `/`・`HEAD`・`/login` では増えない。同じ日・同じ来た元は1行で数が増える。D1 が失敗しても紹介のページが 200 で返り、`landing_count_failed` が出る
- [ ] 日付：日本時間の0時の前後で日が分かれる
- [ ] 掃除：400日より前の行だけを消す
- [ ] ログ：`landing_count_failed` が許可リストにあり、`name` 以外の項目を出さない
- [ ] プライバシー ポリシー：足した文と直した文がある（`legal.test.tsx`）。`retention.ts` の400日
- 他人のIDでは取得・更新できないテスト：読む API がなく、表が利用者に結び付かないので対象外

### E2Eテスト（対象にする利用者の流れ）
- 対象なし。紹介のページの見た目と返事は変わらず、数は本番と同じ形の E2E の環境では D1 の中身を外から読めないため、Worker の単体テストで確かめる。`e2e/release.spec.ts` の今のテスト（`/` が紹介のページで、CSP の違反がない）がそのまま通ることを確かめる。

## スコープ外
- 来た元ごとの登録した数（決めたこと4の B）。
- 数を見る画面・ダッシュボード。
- `/` 以外のページ（招待・輪の受け口など）の流入元。
- 外のアクセス解析のツール（Cloudflare Web Analytics を含む）。

## 確認事項（合意前に解消する）
1. 「2週目の判定」で何を見るか（司令塔の基準）。この仕様書は「来た元ごとの、紹介のページを開いた数（日ごと）」と「登録した数（日ごとの合計）」を出す。ほかに要る数（たとえば「はじめる」を押した数）があれば、合意の前に足す。
2. オーナーが SNS に貼る URL を `https://kokohima.app/?src=tiktok` などにできるか（決めたこと3）。

## 変更履歴
| 日付 | 変更内容 | 理由 |
| --- | --- | --- |
| 2026-11-30 | 作成。決めたこと1〜8（推奨つき）。T-44 決めたこと9を変える | 司令塔の割り振り（2週目の判定の前提） |
