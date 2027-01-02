# T-128 仕様書：招待の段を数える（招待を作った・招待のリンクが開かれた）

- 状態：実装済み（実装PR。ブランチ `feat/T-128-invite-funnel`）
- タスク票：pryusei/roadmap-2027-management#26（W1 招待→最初の友達の、どこで止まるかを計測する）。関係：#441・#440
- 関係する要件：NF-08（個人が特定されない集計）
- 関係する仕様書：T-85（docs/specs/T-85-signup-funnel.md。同じ表 `login_funnel_daily_counts` と同じ数え方）、T-83（ボットの判定・回数の上限・400日の掃除）、T-94（リンクの受け口 `/invite`・`/group`・`/ring`・`/kokodou`）、T-100（コホート集計の手順書）、T-19（プライバシー ポリシー）

## 概要
「招待を送る→登録→最初の友達」のうち、招待の側が数えられていない。招待リンク（`invite_links`）は30日、誘いのリンク（`link_invites`）は期限の24時間後に消えるので、あとから「何本作ったか」を数え直せない。招待のリンクが開かれたかは、どこにも残っていない。2026-12-01〜12-30 に登録した10人は全員友達0人で、招待リンクを作ったのは2人（3本、使われたのは0本）。送られなかったのか、開かれたが登録されなかったのかを分けられない。そこで、T-85 の表に「招待を作った」「招待のリンクを開いた」の2つの段を足し、日ごとの数だけを残す。新しい機能・画面は作らない。

## 決めたこと
1. **段を2つ足す。** T-85 の `login_funnel_daily_counts` に、`step` の値を2つ足す（マイグレーションなし。列の意味は次のとおり）。
   | step | いつ1つ足すか | provider | detail |
   | --- | --- | --- | --- |
   | `invite_created` | 招待のリンクを作れた（応答 201）とき | `''` | `friend`（招待リンク `POST /api/v1/invite-links`）・`group`（グループ `POST /api/v1/rings` と、リンクの作り直し `POST /api/v1/rings/{id}/link`）・`kokodou`（誘いのリンク `POST /api/v1/link-invites`） |
   | `invite_view` | リンクの受け口の画面を GET の 200 で返したとき | `''` | `friend`（`/invite`）・`group`（`/group` と前の `/ring`）・`kokodou`（`/kokodou`） |
   - `browser` は T-85 決めたこと3と同じ（要求の User-Agent からアプリ内ブラウザの種類）。招待は LINE で届くことが多いので、LINE の中のブラウザで開かれたかが分かる。
2. **数え方は T-85 と同じ。** 返事のあと（`ctx.waitUntil`）に足し、失敗しても返事を変えない（`funnel_count_failed`）。ボット（T-83 決めたこと7。LINE・X などのリンクのカードを取りに来る要求を含む）は数えない。同じ IP からの数え過ぎは、受け口の画面（`invite_view`）だけ `page_views` の上限で抑える（画面の表示と同じ）。`invite_created` は作る経路に回数の上限があるので抑えない（T-127 決めたこと4の認証開始と同じ扱い）。保存は400日（T-83 と同じ掃除）。
3. **受け口の画面の数は、開いた回数。** リンクの鍵（`#` のあと）は Worker に届かないので、どのリンクか・有効か・ログイン済みかは見ない。同じ人が開き直すと2回になる。アプリの中の移動（SPA の画面の切り替え）では Worker に届かないので数えない。
4. **管理画面（T-118・T-120）は変えない。** 管理画面の読み取りは、T-85 の4つの段だけを読む（新しい段で、ログインの方法の表に空の行が出ないように）。新しい段は手順書の SQL で読む。
5. **プライバシー ポリシー**（予告なし。改定日はマージしてデプロイする日。T-19 決めたこと17）：「2.」の T-85 の文に「招待のリンクを作った回数と、招待のリンクを開いた回数（リンクの種類・アプリ内ブラウザの種類ごとの、日ごとの数だけ）」を足す。「保存期間」の日ごとの数の行にも同じものを足す。

## API
変えない。数えるのは Worker の振り分け（受け口の画面）と、招待のリンクを作る4つの経路の成功のときだけ。応答の形・項目・エラーは変えない。

## データ
マイグレーションなし。`login_funnel_daily_counts` の `step` に値を2つ足す（T-85「データ」の列の説明を直す）。行の数は日ごとに「段2×種類3×ブラウザ7」で限られる。利用者・セッション・端末・リンクに結び付く列はない。

## 振る舞い
1. `GET /invite`・`/group`・`/ring`・`/kokodou`：Worker が 200 を返したときだけ `invite_view` を1つ（detail は決めたこと1）。HEAD・304・ボットは数えない。
2. `POST /api/v1/invite-links`・`/rings`・`/rings/{id}/link`・`/link-invites`：201 を返したときだけ `invite_created` を1つ。検証の失敗・回数の上限・表示名がない・見つからないときは数えない。
3. 読み方（人が行う。手順書 docs/runbooks/kpi-cohort.md に足す）：
   ```sql
   SELECT step, detail, browser, SUM(count) AS n FROM login_funnel_daily_counts
   WHERE day BETWEEN '@FROM@' AND '@TO@' AND step IN ('invite_created', 'invite_view')
   GROUP BY step, detail, browser ORDER BY step, detail, browser;
   ```
   招待から登録した数は、今の `signup_daily_counts` の `route = 'handoff'`、最初の友達は `users.first_friend_at`（T-100）で読む。

## 認可と秘匿
- 閲覧者IDの使い方：数える行に閲覧者IDを入れない。作る経路の認可（`requireAuth`・`requireActiveSession`）は変えない。
- 他人のデータに届かないことの保証：表は利用者・リンクに結び付く列を持たず、読む API もない。残さないもの：IP、Cookie、User-Agent、URL、リンクの鍵、利用者 ID。
- 区別させない応答：受け口の画面の応答は、数えるかどうかで変えない（返事のあとに足す）。

## テスト計画

### 単体テスト（実装PRで必須）
- [x] 受け口の種類の決め方（`/invite`→friend、`/group`・`/ring`→group、`/kokodou`→kokodou、ほかは数えない）
- [x] Worker：`GET /invite` などの 200 で `invite_view` が増える（ブラウザの種類ごと）。HEAD・ボット（リンクのカードを取りに来る要求）は増えない。D1 が失敗しても応答が同じ
- [x] `POST /api/v1/invite-links`・`/rings`・`/rings/{id}/link`・`/link-invites` の 201 で `invite_created` が種類ごとに1つ増える。検証の失敗・回数の上限では増えない
- [x] 表に利用者 ID・リンクに結び付く値が入らない（行は日・段・種類・ブラウザと数だけ）
- [x] 管理画面：新しい段の行があっても、ログインの方法の表・日ごとの数が変わらない
- [x] プライバシー ポリシーの文と改定日
- [x] 他人のIDでは取得・更新できない：新しい経路はない（既存のテストのまま）

### E2Eテスト（対象にする利用者の流れ）
- 対象なし。画面と利用者の操作は変えず、数えるのは返事のあとのため。単体テストで Worker と API の経路を確かめる。

## 実装で決めたこと
- 段と種類は `analytics/domain/loginFunnel.ts`（`INVITE_STEPS`・`INVITE_KINDS`・`inviteViewKind`）。受け口の数は `worker.ts` の `countInviteView`、作った数は各経路から `analytics/http/countStep.ts` の `countStep`（T-85 で `identity/routes.ts` にあったものを移した）。
- 管理画面の読み取り（`admin/infra/queries.ts`）は `step IN ('login_view', 'auth_start', 'callback_ok', 'callback_fail')` で絞る。
- 単体テストで作る利用者の要求は User-Agent がない（ボット扱い）ので、既存のテストの表には行が増えない。

## スコープ外
- 招待のシートで「LINEで送る」「共有する」を押した回数（端末の中の操作で、送ったかは確かめられないため）。
- 受け口の「私もひま」を押した回数、受け口からログインへ進んだ回数（T-85 の `login_view` の `from` を受け口ごとに分けるのは別のタスク）。
- 管理画面に招待の段を出すこと。

## 確認事項（合意前に解消する）
- なし。

## 変更履歴
| 日付 | 変更内容 | 理由 |
| --- | --- | --- |
| 2027-01-02 | 作成 | roadmap #26 の計測で、招待の側の段が残っていないと分かったため |
| 2027-01-02 | 決めたこと2：回数の上限は受け口の画面だけ。実装で決めたことを足した | 作る経路には別の上限があり、ページ閲覧の上限で落とさないため |
