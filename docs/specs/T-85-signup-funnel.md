# T-85 仕様書：登録までの間を数える（ファネル計測）

- 状態：実装済み（実装PR。ブランチ `feat/T-85-signup-funnel`）
- タスク票：なし（この仕様書が兼ねる）
- 関係する要件：NF-08（個人が特定されない集計）
- 関係する仕様書：T-83（docs/specs/T-83-landing-source-count.md。同じ形の日ごとの数）、T-82（docs/specs/T-82-landing-3sec.md 決めたこと4。アプリ内ブラウザの見分け `inAppBrowserOf`）、T-01（ログイン）、T-32（LINE ログイン）、T-19（プライバシー ポリシー）、T-64（ログの許可リスト）

## 概要
ランディングの表示（T-83）と登録（T-83）の間が数えられていない。ログインの画面の表示、Google・LINE への出発、戻ってきた結果を、T-83 と同じ日ごとの数で D1 に残し、どこで止まっているかを見る。アプリ内ブラウザの種類（LINE・X・Instagram・TikTok・Facebook・YouTube・通常）でも分ける。誰が開いたか・誰がログインしたかは残さない。

## 決めたこと
1. **数える段は3つ。** ① `GET /login` を返した（静的アセットの 200）、② `GET /api/v1/auth/{provider}/start` に来た、③ callback の結果（成功・失敗の理由）。登録は T-83 の `signup_daily_counts` のまま。
2. **ログインの画面は、どこから来たかを `from` で分ける。** ランディングのリンクに `?from=` を付ける：ヘッダーの「ログイン」＝`lp_header`、「はじめる」＝`lp_hero`、「灯りをつけにいく」＝`lp_end`。値はこの3つと `other`（決めた値にない・付いていない）だけを残す。
3. **アプリ内ブラウザの種類は、要求の User-Agent から `inAppBrowserOf`（T-82）で決める。** `line`・`x`・`instagram`・`tiktok`・`facebook`・`youtube`・`normal`（どれでもない）。`youtube` は T-101（docs/specs/T-101-youtube-inapp.md）で足した。User-Agent そのものは残さない。
4. **表は1つ、日ごとに1行。** T-83 と同じく、返事のあと（`ctx.waitUntil`）に足す。失敗しても返事とログインは変えない（`funnel_count_failed`。許可リストに足す）。ボットは数えない。同じ IP からの数え過ぎは T-83 と同じ回数の上限（`page_views`）で抑える。保存は400日（T-83 と同じ掃除）。
5. **プライバシー ポリシー**（予告なし。改定日はマージしてデプロイする日）：「2.」の T-83 の行に「ログインの画面を開いた回数と、ログインを始めた・終えた回数（紹介のページのどのリンクから来たか・ログインの方法・アプリ内ブラウザの種類・結果ごとの、日ごとの数だけ）」を足す。

## 実装で決めたこと
- マイグレーションは `apps/api/migrations/0027_login_funnel.sql`（0023・0025 はほかの開いているブランチが使う）。
- 置き場所は T-83 と同じ `analytics`：`domain/loginFunnel.ts`（`from` の読み方・アプリ内ブラウザの種類。`inAppBrowserOf` は `@kokohima/shared`）、`application/counts.ts` の `countFunnelStep`、`infra/repository.ts` の `addFunnelStep`。`login_view` は `worker.ts` の振り分け、`auth_start`・callback は `identity/routes.ts` から呼ぶ。
- `from` は1つめの値だけを見る（T-83 の `src` と同じ）。ボットの判定と、同じ IP の上限（`page_views:<IP>`。IP が読めなければ上限をかけない）は T-83 の `countPageView` と同じ。ボットは4つの段のどれでも数えない。
- `handleCallback` は `{ kind: "ok", loginCode, created }`・`{ kind: "failed", reason }`・`{ kind: "disabled" }` を返す。`created` は `findOrCreateUser` がその呼び出しで利用者を作ったか（同時の初回ログインで先を越されたら `existing`）。止めたログインの方法（`disabled`）は、`login_failed` のログを出さないので数えない。`callback_fail` の `detail` は `login_failed` の `reason` と同じ値（`LOGIN_FAILURE_REASONS` と、想定外の例外の `unexpected`）。
- `identity/routes.ts` は `ExecutionContext` がない呼び出し（単体テストの一部）では数えない。
- ランディングの検査（`landingProblems`）は、`/login` に `?` からのクエリが付いたリンクも入口とみる（T-44 決めたこと5に注記）。

## API
変えない。数えるのは Worker の振り分けと、`/auth/{provider}/start`・callback の中。

## データ
マイグレーションを1つ足す（番号は実装PRのときの空いている次の番号）。

```sql
CREATE TABLE login_funnel_daily_counts (
  day TEXT NOT NULL,       -- 日本時間の日付 'YYYY-MM-DD'
  step TEXT NOT NULL,      -- 'login_view' | 'auth_start' | 'callback_ok' | 'callback_fail'（T-128 で 'invite_created' | 'invite_view' を足した。適用済みの 0027 のコメントは4つのまま）
  provider TEXT NOT NULL,  -- login_view は ''。ほかは 'google' | 'line' | 'apple'
  detail TEXT NOT NULL,    -- login_view は from（決めたこと2）。callback_ok は 'new'（利用者を作った）か 'existing'。callback_fail は失敗の理由（LOGIN_FAILURE_REASONS のどれか）。auth_start は ''
  browser TEXT NOT NULL,   -- 決めたこと3の7つのどれか（youtube は T-101 で足した。適用済みの 0027 のコメントは6つのまま）
  count INTEGER NOT NULL,
  PRIMARY KEY (day, step, provider, detail, browser)
);
```
- 値はすべて決めた一覧のどれかなので、行の数は日ごとに限られる。利用者・セッション・端末に結び付く列はない。

## 振る舞い
1. `GET /login`：Worker が静的アセットで 200 を返したときだけ `login_view` を1つ。ログインに失敗して戻ってきた画面（クエリに `error` がある）は数えない。ログイン済みかどうかは見ない。
2. `/auth/{provider}/start`：回数の上限（`auth_start`）を通ったあと、止めたログインの方法でないときに `auth_start` を1つ（provider ごと）。
3. callback：`handleCallback` の結果で、成功なら `callback_ok`（利用者を新しく作ったら `new`、既存なら `existing`）、失敗なら `callback_fail`（理由。今ログ `login_failed` に出している理由と同じ）を1つ。
4. ランディングの3つのリンクに `?from=` を足す。`/login` の画面は `from` を読まない（数えるのは Worker だけ）。
5. 読み方（人が行う）：`SELECT day, step, provider, detail, browser, count FROM login_funnel_daily_counts WHERE day >= date('now', '+9 hours', '-14 days') ORDER BY day, step`。

## 認可と秘匿
- 閲覧者IDは使わない。表は利用者に結び付く列を持たず、読む API もない。
- 残さないもの：IP、Cookie、User-Agent、URL のクエリ（`from` の決めた値を除く）、利用者 ID。
- プライバシー ポリシー：決めたこと5。`retention.ts` は T-83 の400日に含める。

## テスト計画
### 単体テスト（実装PRで必須）
- [x] `from` の読み方（決めた3つ・`other`）、アプリ内ブラウザの種類（6つ）
- [x] Worker：`GET /login` の 200 で `login_view` が増える。HEAD・304・ボットは増えない。D1 が失敗しても返事が同じ
- [x] start：provider ごとに `auth_start` が増える。止めた provider・回数の上限では増えない
- [x] callback：成功（新規・既存）と失敗（理由）で、それぞれの行が増える。失敗してもログインの流れは変わらない
- [x] ランディングの3つのリンクに `from` がある。`landingProblems` を通る
- [x] 掃除：400日より前の行を消す。ログの許可リスト。プライバシー ポリシーの文
- 他人のIDでは取得・更新できないテスト：API を足さないので対象外

### E2Eテスト
- 対象なし（D1 の数は E2E から読めない）。`e2e/release.spec.ts`・ログインの E2E がそのまま通ることを確かめる。`e2e/release.spec.ts` の紹介のページのリンクの `href` と「はじめる」の移り先は、`?from=` つきに直した。

## スコープ外
- `/auth/complete`（コードの引き換え）の結果、数を見る画面。

## 変更履歴
| 日付 | 変更内容 | 理由 |
| --- | --- | --- |
| 2026-12-01 | 作成 | 司令塔の指示（ランディング88件・登録0件の切り分け。オーナー承認） |
| 2026-12-01 | 実装：状態を実装済みに、テスト計画に印を付け、「実装で決めたこと」（マイグレーションの番号 0027、置き場所、`handleCallback` の戻り値、`unexpected` も理由に含めること）を足した | T-85 実装PR |
| 2026-12-01 | プライバシー ポリシーの「8. 保存する期間」にも、ログインの画面から登録までの数（400日）を足した | 本文と実装を合わせる（実装PRのレビュー） |
| 2026-12-01 | ログインに失敗して戻ってきた `/login?error=` を数えないことにした。プライバシー ポリシーの文を、実際の分け方（どのリンクから来たか・結果）に合わせた | 実装PRのセキュリティのレビュー |
| 2026-12-05 | 決めたこと3の値に `youtube` を足した（7つ）。マイグレーションは足さない（列は TEXT のまま） | T-101 実装PR（docs/specs/T-101-youtube-inapp.md 決めたこと4） |
