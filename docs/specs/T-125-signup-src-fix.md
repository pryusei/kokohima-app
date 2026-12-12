# T-125 仕様書：登録の来た元（signup_src）の切れ目を塞ぐ

- 状態：実装済み（実装PR。ブランチ `feat/T-125-signup-src-fix`）
- タスク票：docs/tasks/REGISTRY.md の T-125（Issue #430）
- 関係する要件・仕様書：T-92（docs/specs/T-92-signup-src-first-friend.md。この仕様書はその変更）、T-83（流入元の数）、T-84（暇つぶしガチャ）、T-01・T-32（ログインの開始）、T-02・T-38・T-37（招待・グループ・誘いのリンク）、T-17（保存期間）、T-19（プライバシー ポリシー）、T-124（ログインの開始の `retry`）

## 概要
T-92 で登録の来た元（`users.signup_src`）を残し始めたが、2026-12-05 以降に登録した5人がすべて NULL だった。外に貼るリンクに `?src=` がないこと（人の作業。付与リストは docs/runbooks/signup-src-links.md）に加え、コードに4つの切れ目がある：掲載サイトの値がない、Cookie が1時間で切れる、入口が紹介のページとログインの画面だけ、ログインの画面の `?src=` がログインの開始に届かない。この仕様書で4つを塞ぐ。

## 決めたこと
1. **掲載サイトの値を足す。** `?src=` で受ける種類（T-83 の `SRC_SOURCES`）に `tsukutta`・`neoapp`・`tamago`・`listing` の4つを足す。`listing` は、名前を持たないほかの掲載サイト・紹介サイト（まとめて1つ）。値は小文字の英字だけで、大文字・空・知らない値は今までどおり NULL（`?src=NeoApp` は NULL）。足した値は紹介のページ・ガチャの日ごとの数（`landing_daily_counts.source`）にもそのまま入る（列の型・制約は変えない。マイグレーションなし）。名前を持たせたい掲載サイトが増えたら、この仕様書の変更として足す。
2. **来た元の Cookie を7日にする。** `__Host-kh_src` の Max-Age を1時間から7日（604800秒）にする。紹介のページを見てから日をまたいで登録する人を拾うため。7日は KPI「友達がいる新規」の窓（T-92 決めたこと6。168時間）と同じ長さ。形（HttpOnly・Secure・SameSite=Lax・Path=/）と、上書きしない（ファーストタッチ）、登録・ログインが終わったら消す、は変えない。
   - 保存期間の数は `packages/shared/src/retention.ts` の `RETENTION.signupSrcCookieHours`（1）を `RETENTION.signupSrcCookieDays`（7）に置き換える。API の Cookie とプライバシー ポリシーの文の両方がここから読む。
   - プライバシー ポリシーと T-17「1. 保持期間の一覧」を同じ実装PRで直す（決めたこと6）。
3. **暇つぶしガチャも入口にする。** Worker は、ログインしていない人の `GET /gacha` と、番号が正しい `GET /gacha/r/<番号>` を 200 で返すとき、`?src=` が決めた種類で、決めた種類の `__Host-kh_src` がまだなければ、紹介のページと同じ Cookie を置く（上書きしない）。
   - これで `/gacha?src=youtube` から来てガチャの「暇が合う日を見つける」（`/?src=gacha`）に進んだ人は、ファーストタッチで `youtube` のまま残る。ガチャから入った人（`?src=` なし）は、今までどおり紹介のページで `gacha` になる。
   - 再検証（304）で省かないよう、Cookie を置く要求だけはアセットを条件なし（`If-None-Match`・`If-Modified-Since` を外す）で取る（T-92 決めたこと2の4 と同じ）。Cookie を置かない要求は今のとおり再検証を通す。
   - ない番号のリダイレクト（302）・HEAD・ログインしている人には置かない。ガチャのページの JavaScript は Cookie を読まない・作らないまま（置くのは Worker の応答だけ）。ガチャを開いた数（T-83 決めたこと9）の数え方は変えない。
   - T-84「セキュリティの要件」の「ガチャのページは Cookie を読まない・作らない・消さない」を、「ガチャのページ（画面）は Cookie を読まない・作らない・消さない。Worker の応答が来た元の Cookie を置くことだけは T-125 による」に直す。
4. **招待・グループ・誘いのリンクから登録した人は `friend` にする。** ログインの開始（`/api/v1/auth/{provider}/start`）で、ほかに来た元がなく、招待・輪・誘いのリンクの Cookie（`__Host-kh_invite`・`__Host-kh_ring`・`__Host-kh_link_invite`。T-83 決めたこと4 の経路 `handoff` と同じ判定。値は読まない）のどれかがあれば、ログインの開始の記録（`oauth_transactions.signup_src`）に `friend` を入れる。
   - コールバックではなく開始で決める。開始は同じサイトの GET なので、Apple のログイン（クロスサイトの POST）でもリンクの Cookie が届く。
   - `/invite`・`/group`・`/ring`・`/kokodou` の Worker の応答には、新しく Cookie を置かない（リンクの Cookie は今までどおり、受け口の画面が API を呼んだときに置かれる）。
5. **ログインの画面の `?src=` をログインの開始に写す。** ログインの画面（`/login?src=…`）のログインのボタンは、開始の URL に `src=<値>` を足す（値が小文字の英字と数字だけ、32文字までのときだけ。ほかは足さない）。開始は `src` を決めた種類のときだけ使い、知らない値・空・長すぎる値は捨てる（ログインは止めず、`returnTo` などほかの値はそのまま使う）。
   - Cookie が置けない・切れた・アプリ内ブラウザから開き直した直後の要求でも、ログインの画面の URL に来た元があれば残る。
   - 招待・グループ・誘いのリンクの受け口のログインのボタンには足さない（URL に `src` がない）。
6. **ログインの開始で写す来た元の順（ファーストタッチ）。** 1. 決めた種類の `__Host-kh_src`（いちばん先に来た元）、2. 開始の URL の `src`（決めた種類のとき）、3. リンクの Cookie があれば `friend`、4. どれもなければ NULL。新しく利用者を作ったときだけ `users.signup_src` に入れ、既存の利用者には上書きしない（T-92 決めたこと3 のまま）。推測では埋めない（Referer・IP・User-Agent は今までどおり使わない）。
7. **プライバシー ポリシー**（予告なし。改定日はマージしてデプロイする日。T-19 決めたこと17。利用者に不利になる変更ではない）：
   - 「2.」の来た元の行を「登録したときの来た元（紹介のページ・暇つぶしガチャ・ログインの画面のリンクに付いた、決めた種類の名前だけ。例：instagram。招待リンク・グループのリンク・誘いのリンクから登録したときは friend。どれもなければ記録しません）と、初めて友達ができた日時。…」にする。
   - 「10.」の来た元の Cookie の行を「紹介のページ・暇つぶしガチャ・ログインの画面のリンクから来たとき、どこから来たか（決めた種類の名前だけ）を、ログインをはさんで登録まで引き継ぐための Cookie（7日。登録・ログインが終わったら消します）」にする。日数は `RETENTION.signupSrcCookieDays` から読む。
   - 改定日（`REVISION_DATE_LINE`）はマージしてデプロイする日にする（実装PRでは仮に 2026年12月14日。デプロイの日に合わせ直す）。T-77 の予告の間（2026-12-05〜12-12）は終わっているので、予告の行と「この改定で変わるところ」（`REVISION_NOTICE_LINE`・`PRIVACY_REVISION_CHANGES`・`TERMS_REVISION_CHANGES`）は null に戻す（T-19「8.」の5）。
   - 「10.」の招待リンク・グループのリンク・誘いのリンクの Cookie の行の「登録した人の数を…分けて数えるときにも、この Cookie があるかだけを見ます」を「…分けて数えるときと、登録したときの来た元を friend にするときにも、…」にする（決めたこと4で、この Cookie の有無を来た元にも使うため）。
   - 11. の英語の段落（Google の情報だけの要約）、紹介のページ（`apps/web/landing.html`。集める情報・Cookie の記載がない）は変えない。
8. **計測の開始日。** レポート・手順書には、この実装PRを本番にデプロイした日を「掲載サイトの値・ガチャの入口・friend・7日の Cookie の開始日」として書く（それより前の登録は T-92 の範囲のまま）。

## API
経路・出力は変えない。入力を1つ足す。

| メソッド | パス | 認証 | 入力（Zodスキーマ名） | 出力 | 主なエラー |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/auth/{google\|line\|apple}/start` | なし | `authStartQuerySchema` に `src`（任意。文字列。形が合わなければ無視し、要求全体は失敗にしない） | 今のまま（302） | 今のまま |

- `src` は保存の前に決めた種類かを確かめる（決めたこと5・6）。応答の形は `src` の有無・値で変わらない。

## データ
- マイグレーションなし。`users.signup_src`・`oauth_transactions.signup_src`・`landing_daily_counts.source` に入りうる値が、決めたこと1の4つと `friend`（リンクの Cookie から）で増えるだけ。
- Cookie：`__Host-kh_src` の Max-Age を 3600 → 604800。

## 振る舞い
- 紹介のページ（`/`）・ログインの画面（`/login`）：T-92 決めたこと2 のまま（Cookie の時間だけ7日）。
- ガチャ（`/gacha`・`/gacha/r/<番号>`）：決めたこと3。
- ログインの開始：決めたこと5・6 の順で1つ選んで、ログインの開始の記録に写す。
- コールバック：T-92 決めたこと2の3 のまま（新しく利用者を作ったときだけ入れる。終わったら Cookie を消す）。
- 退会：T-92 決めたこと7 のまま（`signup_src` を消す）。

## 認可と秘匿
- 閲覧者IDの使い方：変えない。来た元を読む API はない（運用者が D1 を SQL で、または管理画面 T-118 の数で読む）。
- 他人のデータに届かないことの保証：新しく読むのは要求の Cookie と URL だけで、他人の行を読まない。
- 残すのは決めた種類の名前だけ。リンクの Cookie は「あるか」だけを見て、値（トークン）は読まない・残さない。`src` の値・Cookie の値・トークンはログに出さない（`logEvent` の許可リストに足さない）。
- 区別させない応答：ログインの開始の応答は、`src` や来た元の有無で形を変えない。ガチャ・紹介のページの本文は、Cookie を置くかどうかで変えない（紹介のページのログインのリンクの `src` は T-92 のまま）。

## テスト計画

### 単体テスト（実装PRで必須）
- [x] 来た元の読み方：足した4つ（`tsukutta`・`neoapp`・`tamago`・`listing`）を受け、大文字（`NeoApp`）・空・知らない値は NULL。紹介のページの数の種類にも入る（`analytics/domain/signupSrcKpi.test.ts`・`landingSource.test.ts`）
- [x] Cookie の形が7日（`Max-Age=604800`）。`RETENTION.signupSrcCookieDays` が7（`signupSrcKpi.test.ts`・`retention.test.ts`）
- [x] 開始で写す順：Cookie > 開始の `src` > リンクの Cookie の `friend` > NULL。知らない・長すぎる `src` は捨て、`returnTo` は残る（`analytics/domain/signupSrcKpi.test.ts`）
- [x] ガチャ：`/gacha?src=youtube`・`/gacha/r/<正しい番号>?src=x` で Cookie を置く。未指定・知らない値・すでにある・ログインしている・HEAD・ない番号（302）では置かない。再検証で Cookie を置くときは条件なしで取り、置かないときは 304 のまま（`test/signupSrcCookie.test.ts`）
- [x] ログインの流れ：`/gacha?src=youtube` で置いた Cookie で登録すると `youtube`。ログインの画面の `?src=tsukutta` を開始の URL に載せると、Cookie がなくても `tsukutta`。招待の Cookie だけで登録すると `friend`（Google・LINE・Apple）。Cookie の来た元があれば招待の Cookie があってもそちら。src もリンクの Cookie もなければ NULL。既存の利用者には上書きしない（`identity/signupSrc.test.ts`）
- [x] ログインの画面：ボタンの開始の URL に `src` が付く（形が合わない値は付かない）。`src` がなければ今のまま（`apps/web/src/pages/login.test.tsx`）
- [x] プライバシー ポリシーの文（「2.」「10.」の7日）（`apps/web/src/pages/legal.test.tsx`。T-77 の予告の行を外したことも）
- [x] 他人のIDでは取得できない：新しい API がないので対象外（読むのは要求の Cookie と URL だけ）

### E2Eテスト（対象にする利用者の流れ）
- [x] 本番と同じ形（`e2e/release.spec.ts`）：来た元の Cookie が7日（`Max-Age=604800`）。JavaScript なしで `/gacha?src=youtube` を開くと来た元の Cookie が置かれ、`/gacha`（`src` なし）では置かれない
（実際の Google・LINE のログインは E2E から通せないので、登録までの続きは単体テスト）

## スコープ外
- 外に貼るリンクの貼り替え（人の作業。docs/runbooks/signup-src-links.md）。
- 既存の利用者の `signup_src` の埋め直し（推測になるのでしない）。
- 管理画面（T-118）の表示の変更（値が増えるだけで、表の形は変えない）。

## 確認事項（合意前に解消する）
- なし

## 変更履歴
| 日付 | 変更内容 | 理由 |
| --- | --- | --- |
| 2026-12-13 | 作成 | Issue #430（本番で 12/05 以降の登録5人の `signup_src` がすべて NULL） |
| 2026-12-13 | 実装した。決めたこと7に、リンクの Cookie の行の直しと仮の改定日を足した。ガチャの結果のページの既存のテスト（`test/gacha.test.ts`）は src のないクエリで Set-Cookie がないことを見る形にした | T-125 実装PR |
