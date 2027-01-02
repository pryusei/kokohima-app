# T-92 仕様書：サインアップの流入元の保存と、初めて友達ができた時刻（C1+C2）

- 変更：T-125（docs/specs/T-125-signup-src-fix.md）で、掲載サイトの値・Cookie の7日・暇つぶしガチャの入口・リンクの Cookie からの `friend`・ログインの画面の `src` をログインの開始に写すことを足した。下の 1時間・入口・順の記述と食い違うところは T-125 が正
- 状態：実装済み（実装PR。ブランチ `feat/T-92-signup-src`。オーナーの指示で、仕様書と実装を1つのPRにした）。Issue #409 で決めたこと2の4（ログインのリンクと画面の URL に来た元を載せる）を足した（同じく仕様書と実装を1つのPR）
- タスク票：GitHub Issue #346（親 #345。転換改善の要件定義 v1.0 の C1・C2・C3。土曜のスコープ）。この仕様書が兼ねる
- 関係する仕様書：T-83（docs/specs/T-83-landing-source-count.md。流入元の扱い。この仕様書はその変更）、T-85（ログインまでの数）、T-01（ログイン）、T-02・T-38・T-37（友達になる：招待・グループ・誘いのリンク）、T-16（退会）、T-19（プライバシー ポリシー）、T-44（紹介のページは JavaScript なし）

## 概要
登録が伸びない理由を、来た元ごとに「登録 → 友達ができる」まで追えるようにする。今の登録の数は「手渡し／その他」の日ごとの数だけで、どこから来た人が友達とつながれたかが分からない。登録したときの来た元と、初めて友達ができた時刻を、利用者の行に1つずつ残す。

## 決めたこと
1. **残す来た元は、決めた種類だけ。** 紹介のページの URL の `?src=` の値が T-83 の種類（`tiktok`・`instagram`・`x`・`line`・`facebook`・`threads`・`youtube`・`producthunt`・`gacha`・`friend`）のときだけ。未指定・知らない値・空は NULL（集計では未分類）。Referer・IP・User-Agent は使わず、残さない。
2. **引き継ぎの経路（サーバーだけ。紹介のページに JavaScript を足さない。C3）：**
   1. Worker が、ログインしていない人に紹介のページ（`/`）を返すとき、`?src=` が決めた種類なら Cookie `__Host-kh_src=<種類>`（HttpOnly・Secure・SameSite=Lax・Path=/・1時間）を置く。すでに決めた種類の `__Host-kh_src` があれば上書きしない（ファーストタッチ）。ログインしている人（SPA）とほかの経路には置かない。
   2. `/api/v1/auth/{google|line|apple}/start` で、その Cookie の値（決めた種類だけ）をログインの開始の記録（`oauth_transactions.signup_src`）に写す。
   3. コールバック（Google・LINE は GET、Apple は POST）で、ログインの開始の記録を取り出し、新しく利用者を作ったときだけ `users.signup_src` に入れる。終わったら Cookie を消す。
   4. **アプリ内ブラウザから外のブラウザで開き直しても失わない（Issue #409）。** ログインの画面は、アプリ内ブラウザ（YouTube・X・TikTok・Instagram・Facebook・LINE）では「ブラウザで開き直す」案内を出す（T-28・T-82・T-101）。開き直すと Cookie は引き継がれないが、URL は引き継がれる。そこで：
      - Worker は、紹介のページを返すとき、引き継ぐ来た元（決めた種類の `__Host-kh_src` があればその値＝ファーストタッチ、なければ決めた種類の `?src=`）があれば、本文の `/login` へのリンク（`a[href^="/login"]`）に `src=<種類>` を足す（`HTMLRewriter`。紹介のページは JavaScript なしのまま。ほかのリンクは変えない）。どちらもなければ、リンクを変えない（推測で埋めない）。
      - Worker は、ログインの画面（`/login`）を GET の 200 で返すとき、ログインしていない人で、`?src=` が決めた種類で、決めた種類の `__Host-kh_src` がまだなければ、1. と同じ Cookie を置く（上書きしない）。ログインのボタン（`/auth/{provider}/start`）は今のとおり Cookie から読む。
      - 置く値・Cookie の形・時間は 1. と同じ（決めた種類の名前だけ）。ログインの画面を開いた数（T-85 の `login_view`）の数え方は変えない。
      - **ブラウザの再検証でも省かない。** 静的アセットは `If-None-Match` が合うと 304 を返し、304 では本文の書き換えも Cookie を置くこともできない。そのため、紹介のページは引き継ぐ来た元があるとき、ログインの画面は来た元の Cookie を置くとき、アセットを条件なし（`If-None-Match`・`If-Modified-Since` を外す）で取り、200 を返す。書き換えた紹介のページには、元のアセットの `ETag`・`Last-Modified` を付けない（次の再検証で書き換える前の本文を使わせない）。引き継ぐ来た元がない要求・Cookie を置かない要求は、今のとおり再検証を通す（304 のまま）。
3. **ファーストタッチ。** 既存の利用者・既存のログインには上書きしない。同時の初回ログインでは、先に作られた行の値が残る。
4. **データ：** マイグレーション `0029_signup_src_first_friend.sql`。`users.signup_src TEXT`・`oauth_transactions.signup_src TEXT`・`users.first_friend_at INTEGER`（どれも NULL を許す）。既存の行の `signup_src` は NULL のまま。
5. **初めて友達ができた時刻（C2）。** 招待・グループ・誘いのリンクが共通で使う「友達になる文」（`social/infra/repository.ts` の `friendshipEstablishStatements`）の最後に、`users.first_friend_at` を「まだ入っていない人にだけ」入れる文を足す（両方向の友達の行があるときだけ。同じ batch なので、2人に同じ時刻が入る）。解除・ブロックのあとも、もう一度友達になっても変えない。マイグレーションで、今ある友達の行の一番古い時刻から埋める（解除・ブロックで消えた友達は分からないので、計測はリリースの日から数える）。
6. **KPI「友達がいる新規」の定義。** 一度でも友達ができれば到達（解除・ブロックのあとも到達）。判定の窓は [登録の時刻, +168時間)（168時間ちょうどは窓の外）。コホートは登録の日本時間の日付。窓が閉じる前の人は「未到達」と決めない（pending）。人ごとに1回（両方向の行・複数の友達・再試行でも1人）。判定の関数は `analytics/domain/friendKpi.ts`。
7. **退会した人は集計から除く。** 退会のときに `signup_src` と `first_friend_at` を消す（ほかの個人の情報と同じく、すぐに消す）。集計は `withdrawn_at IS NULL` の人だけ。
8. **プライバシー ポリシー**（予告なし。改定日はマージしてデプロイする日。T-19 決めたこと17）：「2.」に「登録したときの来た元（決めた種類の名前だけ）と、初めて友達ができた日時」、「3.」の目的に「登録した人が友達とつながれているか」、「8.」の退会で消すものに2つを足す。「10.」に来た元の Cookie（1時間）を足す。「2.」の日ごとの数の行の「誰が開いたか・誰が登録したかが分かる情報は記録しません」は「これらの数には…入れません」にする（利用者の行の来た元と食い違わないように）。11. の英語の段落は Google の情報だけの要約なので変えない。保存期間は T-17「1. 保持期間の一覧」に2行（利用者の行の2つ：退会のとき。来た元の Cookie：1時間）を足し、Cookie の時間は `packages/shared/src/retention.ts` の `RETENTION.signupSrcCookieHours` に置く（API の Cookie とポリシーの文の両方がここから読む）。紹介のページ（`apps/web/landing.html`）には、集める情報・Cookie についての記載がない（ポリシーへのリンクだけ）ので変えない（T-19「9.」・T-44 の確認）。
9. **計測の開始日。** レポートには、このPRを本番にデプロイした日を計測の開始日として書く（それより前の登録は来た元が NULL）。

## API
変えない（経路・入力・出力は同じ）。`/auth/{provider}/start` が Cookie を読み、コールバックが Cookie を消すだけ。

## 読み方（運用者の SQL。R3 の土台）
R3 の SQL は docs/specs/T-100-kpi-cohort-sql.md と手順書 docs/runbooks/kpi-cohort.md が正（下は土台にした最初の形）。
```sql
-- 登録の日本時間の日付 × 来た元ごとの、登録の数・7日以内に友達ができた数・窓がまだ閉じていない数（退会した人を除く）
SELECT date(created_at / 1000, 'unixepoch', '+9 hours') AS day,
       COALESCE(signup_src, 'unknown') AS src,
       COUNT(*) AS signups,
       SUM(first_friend_at IS NOT NULL AND first_friend_at >= created_at AND first_friend_at < created_at + 604800000) AS reached,
       SUM((first_friend_at IS NULL OR first_friend_at >= created_at + 604800000) AND :now < created_at + 604800000) AS pending
FROM users
WHERE withdrawn_at IS NULL AND created_at >= :from AND created_at < :to
GROUP BY day, src ORDER BY day, src;
```

## 認可と秘匿
- 閲覧者IDの使い方：変えない。来た元・初めての時刻を読む API はない（運用者が D1 を SQL で読む）。
- 残すのは決めた種類の名前と時刻だけ。Cookie の値も決めた種類だけ（読むときに確かめ、知らない値は捨てる）。Referer・IP・User-Agent は残さない。ログに出さない。

## テスト計画
### 単体テスト
- [x] 来た元の読み方（決めた種類だけ・大文字や空は NULL）、Cookie の形と読み方（`analytics/domain/signupSrcKpi.test.ts`）
- [x] KPI の判定：日本時間の日付をまたぐ、168時間の直前・ちょうど、窓が閉じる前後（pending）、人ごとに1回、未分類、退会を除く（同上）
- [x] 紹介のページで Cookie を置く・置かない（知らない値・Referer だけ・すでにある・ログインしている・ほかの経路）（`test/signupSrcCookie.test.ts`）
- [x] 決めたこと2の4：ログインのリンクにだけ `src` を足す（`from` は残す・ほかのリンクと外のサイトは変えない）（`analytics/domain/signupSrcKpi.test.ts`）。紹介のページのログインのリンクに載る値（`?src=`・Cookie の値が先・どちらもなければ変えない・知らない値は変えない）、ログインの画面の `?src=` で Cookie を置く・置かない（未指定・知らない値・すでにある・ログインしている・HEAD）（`test/signupSrcCookie.test.ts`）。外のブラウザで開き直した流れで `/login?src=youtube` から登録すると `signup_src` に入る（`identity/signupSrc.test.ts`）。再検証（`If-None-Match` 付き）：紹介のページは `?src=` でも Cookie の来た元だけでも、条件なしで取って書き換えた 200 を返し、`ETag`・`Last-Modified` を付けない。ログインの画面は Cookie が切れたあとの `?src=` で、条件なしで取って Cookie を置き直す。引き継ぐ来た元がない・Cookie を置かない要求は 304 のまま（`test/signupSrcCookie.test.ts`）
- [x] ログインの引き継ぎ：Google・LINE（GET）と Apple（POST）で1回だけ入る、未指定・不正は NULL、既存の利用者に上書きしない、期限切れ、同時の初回ログイン（`identity/signupSrc.test.ts`）
- [x] 初めて友達ができた時刻：招待で2人に入る、2人めの友達・解除・もう一度友達でも変わらない、共通の文の条件（グループ・誘いのリンクの形）、退会で消す（`social/firstFriend.test.ts`）
- [x] プライバシー ポリシーの文（`apps/web/src/pages/legal.test.tsx`）
### E2Eテスト
- [x] 本番と同じ形（`e2e/release.spec.ts`）：JavaScript なしの紹介のページを `?src=instagram` で開くと、来た元の Cookie が置かれる（実際の Google・LINE のログインは E2E から通せないので、続きは単体テスト）
- [x] 決めたこと2の4（`e2e/release.spec.ts`）：JavaScript なしの紹介のページを `?src=youtube` で開くとログインのリンクに `src=youtube` が付き、`src` なしでは付かない。ログインの画面を `?src=youtube` で開くと来た元の Cookie が置かれる

## スコープ外
- R3 の日次の集計の表・画面（今の規模では SQL で足りる。#345 v1.0）。R2（招待の導線の文言）。

## 変更履歴
| 日付 | 変更内容 | 理由 |
| --- | --- | --- |
| 2026-12-05 | 作成（実装と同じPR） | Issue #346（転換改善 v1.0 の C1・C2・C3） |
| 2026-12-05 | 決めたこと8に、保存期間（T-17 の表・`retention.ts`）と紹介のページの扱いを足した | 実装PRのレビュー |
| 2026-12-05 | 「読み方」に、R3 の SQL の正（T-100・手順書）を書いた | T-100（Issue #347） |
| 2026-12-08 | 決めたこと2の4（アプリ内ブラウザから外のブラウザで開き直しても来た元を失わない：紹介のページのログインのリンクと、ログインの画面の URL に載せる）を足した。テスト計画を足した | Issue #409（本番で `signup_src` が1件も入っていない） |
| 2026-12-08 | 決めたこと2の4に、ブラウザの再検証（304）でもリンクの書き換えと Cookie を省かないこと（条件なしでアセットを取る・書き換えた本文に元の ETag を付けない）を足した。テスト計画を足した | PR #412 の Codex のレビュー（指摘1） |
| 2026-12-13 | 頭に、T-125 で変えたところ（T-125 が正）を書いた | T-125 実装PR（Issue #430） |
