# T-28 仕様書：LINEで送る

- 状態：実装済み（実装PR）
- タスク票：docs/tasks/T-28-line-share.md
- 関係する要件：F-08、F-01、要求定義書「リスクと対策」（友達が使わない）、docs/specs/T-02-friends.md、docs/specs/T-25-installable-pwa.md

## 概要
招待リンクを、LINEのトークにそのまま送れるようにする。LINEで開いた友達が、Googleのログインを断られるLINEのアプリ内ブラウザで止まらないよう、送るURLに `openExternalBrowser=1` を付けて外のブラウザで開かせ、それでもLINEの中で開いてしまった人には、開き直す案内の帯を出す。LINEのAPIは呼ばず、サーバーは変えない（画面だけ）。

## 決めたこと
1. **このタスクは「LINEで送る」だけにする**（利用者の回答。設計の見直しの議論）。LINEの公式アカウントからお知らせを受け取る機能（T-28b）は、友達との運用で、プッシュとメールに気づかない人が実際にいるとわかってから、別のタスクにする。設計の下書きは pryusei/kokohima-app#168 の最初のコミット（`docs/specs/T-28-line.md`）に残っている。
2. **実装の前に、実機で開き直しの動きを確かめる。** 結果によって、この仕様書の「LINEで送る」の節を見直す（下の「実装の前に確かめること」）。
3. **LINEのアプリ内ブラウザだけは、UA で見分ける。** T-25 の「アプリ内のブラウザかどうかの判定はしない（UA の判定は壊れやすいため）」の例外にする。LINEの中でGoogleのログインが断られるのは、友達を増やす入口でいちばん痛い詰まりどころで、見分けを外しても帯が出ない・余計に出るだけで害が小さいため。
4. **LINEのAPIもロゴも使わない。** 共有は `https://line.me/R/share?text=...` を開くだけ。ボタンは文字だけで、LINEのロゴや緑色は使わない（ブランドの使い方の決まりに沿わせる手間を省くため）。

## 実装の前に確かめること（実装PRの最初に人が行い、結果をPRに書く）
1. 自分で招待リンクを作り（1日・1人）、URL の `#` の前に `?openExternalBrowser=1` を入れて、LINEの自分だけのトーク（Keep メモなど）に送る。
2. iPhone と Android のLINEで、そのURLを押す。
3. 次を記録する。
   - 外のブラウザ（Safari・Chrome）で開いたか。
   - 招待の受け口に、発行者の名前が出たか（出れば `#t=` のトークンが残っている。「このリンクは使えません」なら消えている）。
4. トークンが消える場合は、この仕様書を直してから実装する（確認事項1）。

### 実機の確認の結果（2026-11-23）
- iPhone（LINE）：Keep メモに送った `?openExternalBrowser=1#t=…` を押すと、Safari で開き、発行者の名前が出た（トークンが残る）。仕様書のまま実装した。
- Android：まだ確かめていない。手元に端末がないので、実装PRでは確かめずに進めると決めた（タスク票の受け入れ条件1・決めたこと2の Android の分を、マージのあとに回す。Android でトークンが消えるとわかったら、確認事項1の案（`openExternalBrowser` をやめて帯だけ）で直す）。
- LINEのメニューの名前は記録していない。帯の文言は、確認事項2の案（端末で分けずに「ブラウザで開く」）のまま出す。

## 画面

### 招待リンクの発行のシート（`InviteLinkSheet`。T-02・T-11）
- 招待リンクを作ったあとの「共有する」の下に、「LINEで送る」（副ボタン）を足す。シートを開くと既定で1本作るので、開いてすぐ押せる（T-65「4.」。「設定を変える」で作り直すと、新しいリンクの URL で送る）。
- 押すと、新しいタブ（`target="_blank"`、`rel="noopener noreferrer"`）で次を開く。`<a href>` で作り、JS で画面遷移しない。
  - `https://line.me/R/share?text=<encodeURIComponent(本文)>`
  - 本文：`暇な時間だけ見せ合えるアプリ入れてみた。予定の中身は見えないよ。ここから友達になれる↓\n<LINE用の招待リンク>`（T-94 決めたこと4。`INVITE_SHARE_LEAD`）。名前・ひとことは入れない（送る本人がトークで書ける）。
  - 誘いのリンク（T-37 決めたこと13）は、同じ `lineShareHref(url, lead)` に本文の固定の文「ここどう？」を渡す（名前・日時・ひとことは入れない）。招待リンクは引数を省く。「共有する」「LINEで送る」と注意書きの1行は、招待リンクと誘いのリンクで共通の部品（`apps/web/src/line/ShareLinkActions.tsx`。注意書きの文は呼ぶ側が渡す。T-94 決めたこと7・8）。決まった予定（T-116）も同じ部品を、リンクの代わりに文だけを渡して使う（「予定をLINEで送る」が副ボタン、「共有する」が文字だけ。注意書きは出さない）
- LINE用の招待リンク：API の応答の `url`（`${APP_ORIGIN}/invite#t=<トークン>`）の、`#` の前に `?openExternalBrowser=1` を入れたもの。フロントで作る（`withOpenExternalBrowser(url)`。`URL` で解析し、`searchParams.set("openExternalBrowser", "1")` を足す。`hash` はそのまま。共有の行き先は `lineShareHref(url)`。どちらも `apps/web/src/line/line.ts`。開き直しのリンクにも `withOpenExternalBrowser` を使う）。API の `url` の形は変えない。
- 「共有する」（Web Share API）は「LINEで送る」と同じ文を `text` に、リンクを `url` に渡す。注意書きは「あとで作り直せます。」（T-94 決めたこと4・7）。
- グループのリンクのシート（T-38・T-68）も同じ形で「LINEで送る」を出す。本文は `暇な時間だけ見せ合えるアプリでグループ作った。予定の中身は見えないよ。ここから入れる↓\n<LINE用のグループのリンク>`（`lineShareHref(url, RING_SHARE_LEAD)`。T-94 決めたこと5）。受け口 `/ring` の「ブラウザで開き直す」は `/ring?openExternalBrowser=1#t=<トークン>`。

### LINEのアプリ内ブラウザ向けの案内の帯
- 出す画面：招待の受け口（`/invite`）と、ログインの画面。ほかの画面には出さない。
- 出す条件：`navigator.userAgent` に ` Line/`（前に空白、大文字小文字を区別する）が入っているとき（`isLineInAppBrowser()`。決めたこと3）。
  - 招待の受け口では、状態が「ready」（発行者が出ている）で、ログインしていなくて、URL からトークンを読めて、「友達になる」を押したあと（T-80「2.」。docs/specs/T-80-guest-preview.md）だけ出す。ログイン済みなら、そのまま「友達になる」を押せるので出さない。トークンがない（ログインから戻った）ときは、開き直した先のブラウザに招待 Cookie がなく使えないリンクになるので出さない（実装PRで足した）。
- 文言（仮。実機で LINE のメニューの名前を確かめて直す）：「LINEの中で開いています。「LINEではじめる」なら、このまま続けられます。Googleでログインするときは、ブラウザで開き直してください。」（T-32 で LINE ログインを足したので直した。ボタンの名前は T-117 で「LINEではじめる」にした）
- 操作：「ブラウザで開き直す」（副ボタン。`<a href>`。主の操作は、帯の下の「LINEではじめる」。T-32・T-117）。
  - 招待の受け口：`/invite?openExternalBrowser=1#t=<トークン>`。トークンは、受け口が URL から読んで消したもの（`readAndClearInviteToken`）を、画面のメモリ（state）にだけ持って使う。localStorage・sessionStorage・Cookie に置かない。
  - ログインの画面：今のパスとクエリに `openExternalBrowser=1` を足したもの。
- 帯の下に小さく「開き直せないときは、右上のメニューから［ブラウザで開く］を選んでください」（`ink-muted`。メニューの名前は実機で確かめて直す）。
- 色は `surface-sunken` と `ink`（静かな案内。赤やエラー色・警告の印を使わない）。部品は `apps/web/src/ui/` のもの。

### `openExternalBrowser` のクエリの扱い
- 受け口は今のとおり、トークンを読んだら `history.replaceState(null, "", location.pathname)` でクエリとフラグメントを消す（クエリも消えてよい）。
- ほかの画面は、このクエリを読まず、消さない。

## API
変えない（画面だけ）。

## データ
変えない。ブラウザにも何も保存しない。

## 認可と秘匿
- 閲覧者IDの使い方：API を足さないので、該当しない。
- 他人のデータに届かないことの保証：該当しない。
- 区別させない応答：該当しない（帯は UA だけで決め、ログインの状態とリンクの状態は今の受け口のとおり）。
- 外に渡すもの：
  - 「LINEで送る」を押すと、招待リンク（トークンを含む）が `line.me` のURLのクエリに入る。フラグメントでないので、LINEの側に残る。本人がLINEで送ると選んだものなので受け入れる。リンクの期限・人数上限・無効化（T-02）で担保する。
  - LINEのトークに貼られたURLは、LINEがプレビューのために取りに来る。フラグメントはサーバーに送られないので、トークンは渡らない。`index.html` の OGP（T-12）は誰が開いても同じで、発行者の名前は出ない（今のまま）。
  - 「ブラウザで開き直す」のURLにはトークンが入る（フラグメント。サーバーのログに残らない）。
- プライバシー ポリシー：「LINEで送るを押したとき、招待リンクがLINEに渡る」は足さない（実装PRで T-19「9.」に照らして決めた。本人が選んで送るもので、運営が預かる情報・外部に渡す情報・委託先・Cookie・保存期間のどれも変わらないため。今の「共有する」（Web Share API）と同じ扱い）。

## テスト計画

### 単体テスト（実装PRで必須）
- [x] 正常系：`withOpenExternalBrowser` が `https://example.test/invite#t=abc` を `https://example.test/invite?openExternalBrowser=1#t=abc` にする。すでにクエリがあっても壊さない
- [x] 正常系：「LINEで送る」の `href` が `https://line.me/R/share?text=` で始まり、本文を戻すと T-94 決めたこと4の文と LINE用の招待リンクの2行になる。`target="_blank"`・`rel="noopener noreferrer"`
- [x] 正常系：`isLineInAppBrowser` が、LINEの iOS・Android の UA の例で真、Safari・Chrome・ほかのアプリ内ブラウザの例で偽
- [x] 正常系：招待の受け口で、LINEの UA・ready・未ログインで「友達になる」を押したあとだけ帯が出る（T-80）。「ブラウザで開き直す」の `href` が `/invite?openExternalBrowser=1#t=<読んだトークン>`
- [x] 正常系：ログインの画面で、LINEの UA のときだけ帯が出る。`href` に `openExternalBrowser=1` が足されている
- [x] 境界値：受け口でトークンがない・使えないリンクのときは帯を出さない（「このリンクは使えません」のまま）。ログイン済みなら出さない
- [x] 秘匿：トークンを localStorage・sessionStorage に書かない（今の受け口のテストに足す）
- [x] 帯が赤やエラー色のトークンを使わない（`colors.test.ts` の検査の対象に入れる）
- 他人のIDでは取得・更新できないテスト：API を足さないので対象外

### E2Eテスト（対象にする利用者の流れ）
- [x] 招待リンクを作ったシートの「LINEで送る」のリンク先が、`openExternalBrowser=1` 付きの招待リンクを本文に持つ（LINEは開かない）
- [x] UA をLINEにしたブラウザ（Playwright の `userAgent`）で招待リンクを開くと、発行者の名前と案内の帯が出て、「ブラウザで開き直す」の `href` にトークンが入っている
- LINEのアプリ内ブラウザから外のブラウザに開き直す動きは、E2E では確かめられないので、「実装の前に確かめること」の実機の確認で代える。

## 実装PRで直すもの
- docs/specs/T-02-friends.md：招待リンクの発行の画面に「LINEで送る」、受け口に案内の帯
- docs/specs/T-25-installable-pwa.md：「アプリ内のブラウザかどうかの判定はしない」に、LINEの帯の例外（この仕様書の決めたこと3）を注記
- docs/roadmap.md の「あとで」：T-28b（LINEの公式アカウントからお知らせを受け取る）と、判断のきっかけ（プッシュとメールに気づかない人がいる）

## スコープ外
- LINEの公式アカウントからお知らせを受け取ること（T-28b）
- LINEでのログイン、LINEのAPI、LIFF、リッチメニュー
- 誘い・募集・予定のURLをLINEで送るボタン（宛先はアプリの友達で、お知らせで届くため）。決まった予定は、URL を付けずに日時とエリアだけの文を送る「予定をLINEで送る」を T-116 で足した（docs/specs/T-116-meetup-share-line.md。`ShareLinkActions` に文だけを送る形と `lineTextShareHref` を足した）
- LINE以外のアプリ内ブラウザ（Instagram・X など）の見分けと帯（T-82 で、X・Instagram・TikTok・Facebook に広げた。docs/specs/T-82-landing-3sec.md「振る舞い 4.」。YouTube は T-101。docs/specs/T-101-youtube-inapp.md）

## 確認事項（合意前に解消する）
1. **（解消。iPhone で残ることを確かめた）開き直したときにトークンが消える場合**：実機の確認でフラグメントが消えるとわかったら、どうするか。案は、`openExternalBrowser=1` を付けるのをやめ、案内の帯（右上のメニューから開き直す）だけにする。LINE用のURLだけトークンをクエリに入れる案は、T-02 の「サーバーのログやRefererに残さない」に反するので取らない。
2. **（解消。分けない）帯の文言**：LINEのメニューの名前（iPhone：「Safariで開く」、Android：「他のアプリで開く」など）を実機で確かめ、端末ごとに文言を分けるか。案は分けずに「ブラウザで開く」とする。

## 変更履歴
| 日付 | 変更内容 | 理由 |
| --- | --- | --- |
| 2026-11-23 | 下書き（LINEで送る＋LINEで受け取る） | 新機能の候補の壁打ちから |
| 2026-11-23 | 「LINEで送る」だけに絞った。LINEで受け取るは T-28b として需要が見えてから。実機の確認を実装の前に置き、LINEのアプリ内ブラウザ向けの案内の帯を足した | 設計の見直しの議論（利用者の回答） |
| 2026-11-23 | 実装した。iPhone の実機でトークンが残ることを確かめた。受け口の帯は、トークンを読めたときだけ出すことにした。Android の確認はマージのあとに回した。プライバシー ポリシーは変えない。帯の文言は端末で分けない。共有と見分けの関数は `apps/web/src/line/line.ts`、帯は `apps/web/src/line/LineBrowserNotice.tsx` | 実装PR |
| 2026-11-24 | LINE ログインを足したので、帯の文を直し、「ブラウザで開き直す」を副ボタンにした | T-32 実装PR（docs/specs/T-32-line-login.md 決めたこと9） |
| 2026-11-29 | `lineShareHref` に本文の固定の文を渡す引数を足し（誘いのリンクは「ここどう？」）、共有の部品を招待リンクと誘いのリンクで共通にした | T-37 実装PR（docs/specs/T-37-invite-from-invitation.md） |
| 2026-11-29 | 「LINEで送る」は、シートを開いたときに作るリンクですぐ押せることを書き足した | T-65 実装PR（docs/specs/T-65-review-small-fixes.md「4.」） |
| 2026-11-29 | 輪のリンクの共有の本文と、`/ring` の開き直しのリンクを足した | T-38 実装PR（docs/specs/T-38-ring-link.md） |
| 2026-11-30 | 招待の受け口の帯は「友達になる」を押したあとに出すことにした | T-80 実装PR①a（docs/specs/T-80-guest-preview.md「2.」） |
| 2026-12-01 | 見分けを `packages/shared` の `inAppBrowserOf` に移し（`isLineInAppBrowser` はそれを使う）、帯を出す場所で X・Instagram・TikTok・Facebook の帯も出すようにした | T-82 実装PR（docs/specs/T-82-landing-3sec.md 決めたこと4） |
| 2026-12-05 | 招待リンク・グループのリンクの本文の文と、「共有する」に同じ文を渡すこと、注意書きを T-94 に合わせた | T-94（docs/specs/T-94-invite-share-preview.md。Issue #359） |
| 2026-12-05 | 招待リンクのシートで「共有する」「LINEで送る」を押したあとに、友達が来たらお知らせを受け取るかを聞くようにした | T-97（docs/specs/T-97-notify-inviter.md） |
| 2026-12-05 | スコープ外の行に、YouTube の帯（T-101）を書き足した | T-101 実装PR（docs/specs/T-101-youtube-inapp.md） |
| 2026-12-05 | 決まった予定の「予定をLINEで送る」（URL なしの文だけ）を、同じ部品で出せるようにした。スコープ外の「予定のURLを送るボタン」に注記 | T-116 実装PR（docs/specs/T-116-meetup-share-line.md） |
