# T-104 仕様書：プッシュを押したら、その誘いの画面を開く

- 状態：実装済み（実装PR。オーナーの指示で、仕様書と実装を1つのPRにした）
- タスク票：GitHub Issue #374（親 #369。登録後の使いやすさ監査の P1・改善）。この仕様書が兼ねる
- 関係する要件：F-16
- 関係する仕様書：T-07（通知。「プッシュの購読と Service Worker」「お知らせ一覧」）、T-35（プッシュの中身と Service Worker）、T-72「振る舞い 5.」（外から開いた扱いの `openFromOutside`）。T-07・T-35 と食い違うところは、同じPRで直した

## 概要
プッシュを押すと、毎回新しい窓で「お知らせ」一覧が開く。開いている窓には移らず、誘いの画面にも直接行かないので、返事までに一覧の行をもう1回押し、窓が2つになる。プッシュの中身に行き先のパス（お知らせ一覧の行と同じもの。対象の ID だけ）を入れ、押したら開いている窓を前に出して、その窓の中で行き先へ移る。窓がなければ行き先を新しく開く。

## API
変えない。プッシュの中身（暗号化して送る JSON）に項目を1つ足す。

| 項目 | 今 | これから |
| --- | --- | --- |
| Service Worker に渡す中身 | `{ v: 1, id, body }` | `{ v: 1, id, body, path }` |

- `v` は1のまま（項目を足しただけ。`path` を読まない古い Service Worker はそのまま動き、`path` のない中身は新しい Service Worker がお知らせ一覧にする）。

## データ
変えない（マイグレーションなし）。行き先はお知らせの行の `kind` と `subject_id` から作る。

## 振る舞い

### 1. 行き先を決める（API と画面で共有する）
- お知らせ一覧の行の行き先（今の `apps/web/src/notifications/text.ts` の `linkOf`）を、`packages/shared/src/notificationPath.ts` の `notificationPathOf({ kind, subjectId })` に移す。一覧の行（`linkOf`）とプッシュの中身（API の `pushPayloadOf`）は、どちらもこの関数を使う。対応は T-07「お知らせ一覧」のまま。

| 種類 | 行き先（対象の ID がないとき） |
| --- | --- |
| 誘い（`invite_*`） | `/invites/{id}`（`/invites`） |
| 募集（`broadcast_*`） | `/broadcasts/{id}`（`/invites`） |
| 予定（`meetup_*`） | `/meetups/{id}`（`/invites`） |
| 友達（`friend_added`） | `/friends/{id}`（`/friends`） |
| 自動取り消し | `/availability` |
| 連携の失効 | `/settings/calendar` |
| 新端末のログイン | `/settings/account?from=new_login`（プッシュにはしない。T-35） |

- パスに入れるのは対象の ID（UUID）だけ。名前・ひとこと・エリア・リンク・端末の名前は入れない。
- 中身は今までどおり暗号化して送り（T-35「暗号化」）、長さはいつも同じ。行き先は最長でも50字ほどで、詰め物の長さ（1024バイト）に入らないときに種類だけの文にする今の決まり（T-35）でも、行き先は入れる。
- ログには出さない（ログの項目は変えない。T-64）。

### 2. 押したとき（`apps/web/public/sw.js` の `notificationclick`）
- `push` で、中身の `path` が「開いてよい形」なら、`showNotification` の `data: { path }` に持たせる。ない・形が違う・中身が読めないときは `data: { path: "/notifications" }`。
- `notificationclick` で通知を閉じ、`data.path` を（もう一度形を確かめて）開く。`data` のない通知（この変更より前に出た通知）と形が違う行き先は `/notifications`。
  1. `clients.matchAll({ type: "window", includeUncontrolled: true })` で、同じ origin の窓を探す。前に出ている窓（`focused`）があればそれ、なければ最初の窓（ブラウザが最近使った順に返す）。
  2. 見つけた窓のそれぞれに `postMessage({ type: "kokohima:ping" }, [MessagePort])` で、知らせを受け取れるかを聞く。アプリの画面（`pushOpen.ts` が聞いている窓）だけが、渡された口に答える。紹介のページ（`/landing`、JavaScript なし）・ガチャ（`/gacha`、別の入口）・この変更より前に読み込んだ画面は答えない。返事は300ミリ秒まで待つ（押してから窓を前に出す・開くまでの許しの時間に収める。Firefox は1秒）。
  3. 答えた窓のうち、前に出ている窓、なければ最初の窓を `focus()` で前に出し、その窓に `postMessage({ type: "kokohima:open", path })` を送る。
  4. 答えた窓がない・前に出せない（`focus()` が失敗した）ときは、`clients.openWindow(path)` で新しく開く。
- 開いてよい形（`packages/shared` の `isNotificationPath`。Service Worker は import できないので、`sw.js` に同じ表を持ち、単体テストで答えが同じことを確かめる）：`/notifications`、`/invites`・`/friends`・`/availability`、`/settings/calendar`、`/settings/account?from=new_login`、`/invites|broadcasts|meetups|friends/{ID}`（ID は英数字とハイフンの1〜64字）。ほかの origin・`//` で始まるもの・決めていない画面・区切りやクエリの多いものは開かない。
- 窓の側（`apps/web/src/notifications/pushOpen.ts`。`main.tsx` で起動のときに聞き始める）：`navigator.serviceWorker` の `message` で、`kokohima:ping` には渡された口に答え、`type` が `kokohima:open` の知らせを受け、`path` が開いてよい形なら `openFromOutside(path)`（T-72「振る舞い 5.」と同じ、外から開いた扱い。閉じると `goBack` の fallback へ移る）で移る。今と同じ画面（パスとクエリ）なら何もしない。iOS のアプリの中では Service Worker を登録しないので聞かない。
- ログインしていない窓では、今の振り分けのとおりログインの画面へ移り、ログインのあとに行き先へ戻る（`returnTo`）。
- 窓を移す方法は `postMessage` にする。`WindowClient.navigate()` は使わない。理由：
  - `navigate()` は、この Service Worker が制御している窓でしか使えない。`sw.js` は `clients.claim()` をしないので、初めて開いたときの窓（登録より前に読み込んだ窓）は制御されておらず、`includeUncontrolled` で見つけても `navigate()` は失敗する。
  - `navigate()` は窓を読み込み直す。アクセストークンはメモリだけにある（CLAUDE.md）ので、読み込み直すとログインの確認がやり直しになり、開いていた画面の状態も消える。Issue の「ログインの確認がやり直し」が残る。
  - `postMessage` は制御の有無によらず届き、画面の中の移動（Universal Links と同じ `openFromOutside`）で済む。
- この変更より前に読み込んだ画面（デプロイの前から開いたままの窓）は答えないので、その窓は使わず、行き先を新しい窓で開く。

### 3. 既読
- 変えない。プッシュから対象の画面を直接開いても、そのお知らせは既読にしない（今までどおり、お知らせ一覧を開いたときに既読にする）。

### 4. プライバシー ポリシー
- 変えない。理由：足すのはアプリの中の画面のパス（対象の ID だけ）で、今の中身の `id`（お知らせの ID）と同じく、事業者が読めないように暗号化して送る。ポリシーの「5.」が書く「事業者が読めないように暗号化した通知の中身」「ひとこと・エリア・リンクは入れません」は変わらない。また、今は T-77 の予告の間で、本文を変えるほかのPRを出さない（docs/specs/T-77-legal-revision.md「3.」）。

## 認可と秘匿
- 閲覧者IDの使い方：変えない。行き先は受け取り手あてのお知らせの行（`user_id = 受け取り手`）の `kind` と `subject_id` だけから作る。
- 他人のデータに届かないことの保証：行き先の画面の中身は、今までどおり押した先の画面が閲覧者の権限で読む（T-07）。パスを知っても、ほかの人は読めない。中身は購読ごとにその購読の鍵で暗号化するので、ほかの人の端末では読めない（T-35）。
- 区別させない応答：変えない。断り・見送りなどはプッシュにしない（T-35）ので、行き先が増えても見せない相手・暇がない相手の区別は今までと同じ。募集の行き先は募集の ID だけで、応答者は入らない。
- 開く先の制限：Service Worker と窓の両方で、決めた形の同じ origin のパスだけを開く（ほかのサイトへ移す・`javascript:` を開くことはない）。

## テスト計画

### 単体テスト（実装PRで必須）
- [x] 行き先：種類ごとの行き先、対象の ID がないときの一覧、どの行き先も開いてよい形、決めた形以外は開かない（`packages/shared/src/notificationPath.test.ts`）
- [x] 中身：`v`・`id`・`body`・`path` だけで、種類ごとの `path` が一覧の行と同じ（`apps/api/src/notification/domain/push-message.test.ts`）
- [x] 届いたプッシュを復号した `path` が、同じお知らせの一覧の行（`GET /api/v1/notifications`）の行き先と同じ（友達・誘い・別の時間・予定・募集）。名前・ひとこと・エリア・リンクが入らない。種類だけの文にしたときも入る（`apps/api/src/notification/visibility.test.ts`）
- [x] Service Worker：`push` で行き先を `data` に持つ・形の違う行き先はお知らせ一覧。`notificationclick` で、開いている窓があれば前に出して知らせを送る（前に出ている窓を選ぶ）、なければ新しく開く、ほかの origin の窓には移らない、答えない窓（紹介のページ・ガチャ）は使わず答えたアプリの窓で開く・どれも答えなければ新しく開く、前に出せなければ新しく開く、行き先がない・形が違うときは `/notifications`、`isNotificationPath` と同じ答え（`apps/web/src/pages/notifications.test.tsx`）
- [x] 窓の側：知らせで行き先へ移る（外から開いた扱い）、形が違う・知らない知らせでは移らない、同じ画面なら履歴を増やさない、聞かれたら（ping）答える、iOS のアプリでは聞かない（`apps/web/src/notifications/pushOpen.test.ts`）
- [x] 他人のIDでは取得できない：API の追加・変更なし（今の T-07・T-35 のテストのまま。行き先は受け取り手あての行だけから作ることを上の復号のテストで確かめる）

### E2Eテスト（対象にする利用者の流れ）
- 足さない。プッシュの表示と押す操作は OS とブラウザの通知の仕組みで起こり、Playwright からは Service Worker の `notificationclick` を起こせない（ヘッドレスのブラウザには押す通知がなく、E2E ではプッシュのサービスも偽物に差し替えている）。押したときの振る舞いは上の単体テストで確かめる。
- 今の通知の E2E（`e2e/notifications.spec.ts`。一覧の行を押すと誘いの詳細が開く）が通ることを確かめる（一覧の行き先を `packages/shared` に移したため）。

## スコープ外
- iOS のアプリの通知（T-74）。
- プッシュから開いたお知らせを、その1件だけ既読にすること。
- Service Worker の `clients.claim()`・オフライン対応（T-07 のまま、しない）。

## 確認事項（合意前に解消する）
- なし

## 変更履歴
| 日付 | 変更内容 | 理由 |
| --- | --- | --- |
| 2026-12-05 | 作成（実装と同じPR） | Issue #374（登録後の使いやすさ監査 P1） |
| 2026-12-05 | 「2.」窓に受け取れるかを聞き、答えた窓だけを使う | 紹介のページ・ガチャの窓を選ぶと行き先へ移れない（PR #394 のレビュー） |
