# T-101 仕様書：YouTube のアプリ内ブラウザでログインの画面を開いた人に、案内を出す

- 状態：実装済み（実装PR。ブランチ `feat/T-101-youtube-inapp`。オーナーの指示で、仕様書と実装を1つのPRにした）。実機の確認（確認事項1）はオーナー待ち
- タスク票：GitHub Issue #360（親 #357。UI/UX監査の P0）。この仕様書が兼ねる
- 関係する要件：F-01（認証）
- 関係する仕様書：T-82（docs/specs/T-82-landing-3sec.md 決めたこと4・「振る舞い 4.」。アプリ内ブラウザの見分けと帯）、T-28（docs/specs/T-28-line-share.md 決めたこと3。UA で見分ける例外）、T-32（ログインのボタンの並び。LINE が先）、T-85（docs/specs/T-85-signup-funnel.md 決めたこと3。ファネルのブラウザの種類）。T-82・T-85 と食い違うところは、この仕様書が正

## 概要
広告から来る人の多くは、YouTube アプリの中のブラウザで紹介のページとログインの画面を開く。Google はアプリに埋め込まれたブラウザからのログインを断ることがある（`disallowed_useragent`）のに、アプリ内ブラウザの見分けは LINE・TikTok・Instagram・Facebook・X だけで、YouTube のときは何も案内が出ない。
見分けに YouTube を足し、ログインのボタンの上に「右上の︙から［ブラウザで開く］」の案内を出す。ログインが実際に通るかは、オーナーが実機で確かめる（確認事項1）。結果で文と出す条件を直す。

## 決めたこと
1. **実機の確認を待たずに、案内を先に出す**（オーナーの指示）。外れても帯が出ない・余計に出るだけで害が小さい（T-28 決めたこと3と同じ考え）。実機の結果で、文（決めたこと3）と出す条件（決めたこと2）を直す。
2. **見分けは iOS の YouTube アプリだけ。目印は UA の「com.google.ios.youtube」**（`packages/shared/src/inAppBrowser.ts` の `inAppBrowserOf` が `"youtube"` を返す。大文字小文字を区別する）。
   - 根拠：「com.google.ios.youtube」は iOS の YouTube アプリの識別子で、アプリ自身の通信の UA（例：`com.google.ios.youtube/14.43.5 (iPhone10,4; U; CPU iOS 13_2 like Mac OS X; en_GB)`）に入っていることを、UA の一覧のサイトで確かめた。**アプリ内ブラウザ（WebView）の UA にも入るかは未確認**（確認事項2）。入っていなければ帯は出ないだけ。
   - 「YouTube」という文字だけでは見分けない（ほかのアプリや拡張にも入りうるため）。
   - **Android の YouTube は見分けない。** Android の YouTube アプリは、リンクを Chrome の Custom Tabs（または既定のブラウザ）で開くことが多く、UA はふつうの Chrome と同じで見分けられない。Custom Tabs は Google のログインを断られないので、案内がなくても止まらない見込み（確認事項1で確かめる）。
   - 順番：今の5つ（LINE・TikTok・Instagram・Facebook・X）のあとに見る。今の5つの見分けは変えない。
3. **帯の文**（YouTube のときだけ）：「YouTubeの中で開いています。Googleでログインできないときは、右上の︙から［ブラウザで開く］を選んでください。」の1文。
   - 帯の形・名前（`region`「ブラウザで開き直す」）・色（`bg-surface-sunken`。赤やエラー色を使わない）はほかのアプリの帯と同じ。開き直しのリンク（LINE の `openExternalBrowser=1` のような）はないので、ボタンは出さない。
   - 「右上の︙」「ブラウザで開く」は、Issue #360 の案のまま。YouTube の iOS のアプリ内ブラウザのメニューの場所と項目の名前は未確認（確認事項3）。
   - ほかのアプリ（X・Instagram・TikTok・Facebook）と LINE の帯は変えない。
4. **ファネルの数（T-85）でも YouTube を分ける。** `FUNNEL_BROWSERS` に `youtube` を足す（`line`・`x`・`instagram`・`tiktok`・`facebook`・`youtube`・`normal` の7つ）。`inAppBrowserOf` を共有しているため。列は TEXT なのでマイグレーションは足さない。プライバシー ポリシーは「アプリ内ブラウザの種類」と書いてあるので変えない。
5. **ログインのボタンの並びは今のまま**（LINE → Google → Apple。T-32）。モックの After（LINE が先頭）と同じなので、変えない。

## API
変えない。

## データ
変えない。マイグレーションなし（`login_funnel_daily_counts.browser` に入る値が1つ増えるだけ）。

## 振る舞い
- 出す場所：T-82「4.」と同じ4つ（ログインの画面・招待の受け口・輪の受け口・ここどう？の受け口）。どれも同じ部品（`apps/web/src/line/InAppBrowserNotice.tsx`）なので、それぞれ今と同じ条件で出る。ログインの画面では、ログインのボタンの上。
- iOS の YouTube（UA に「com.google.ios.youtube」）：決めたこと3の帯。
- Android の YouTube（ふつうの Chrome の UA）・Safari・Chrome：帯を出さない。
- LINE・X・Instagram・TikTok・Facebook：今のまま。

## 認可と秘匿
- 閲覧者IDの使い方：使わない（ログインの前の画面）。
- 他人のデータに届かないことの保証：新しい経路はない。
- 区別させない応答：変更なし。
- 画面の見分けは画面の中だけで行い、サーバーに送らない。ファネルの数（T-85）は今のまま、決めた値（`youtube` など）だけを残し、User-Agent そのものは残さない。

## テスト計画

### 単体テスト（実装PRで必須）
- [x] `inAppBrowserOf`：iOS の YouTube のアプリ自身の UA と、WKWebView の UA の後ろに目印が付いた形で `youtube`。Android の YouTube（Custom Tabs のふつうの Chrome の UA）・Google アプリ（GSA）で `null`。「YouTube/」の文字や Android の YouTube アプリの識別子では `null`。今の5つは今のまま（`packages/shared/src/inAppBrowser.test.ts`）
- [x] ログインの画面：iOS の YouTube の UA で、決めたこと3の1文の帯がログインのボタンの上に出て、開き直しのボタンはなく、帯にエラー色のクラスがなく、最初のボタンは「LINEでログイン」。Android の YouTube（ふつうの Chrome の UA）では帯がない（`apps/web/src/pages/login.test.tsx`）
- [x] ファネル：iOS の YouTube の UA は `youtube`。列に入る値は7つ（`apps/api/src/analytics/domain/loginFunnel.test.ts`）
- 他人のIDでは取得・更新できないテスト：API を変えないので対象外

### E2Eテスト（対象にする利用者の流れ）
- [x] UA を iOS の YouTube にしてログインの画面を開くと、決めたこと3の案内がログインのボタンの上に出て、開き直しのリンクはなく、最初のボタンは「LINEでログイン」（`e2e/auth.spec.ts`）。UA を変えただけで本物のアプリ内ブラウザではないので、ログインが通るかは確認事項1で確かめる

## スコープ外
- アプリ内ブラウザから外のブラウザへ自動で移すこと（T-82 のスコープ外と同じ）。
- 紹介のページ（`/`）の案内（静的な HTML で JavaScript を置かない。T-44）。
- 広告の流入元の数え方（T-83 の `?src=`）。

## 確認事項（合意前に解消する）
1. **実機の確認（オーナー）**：iPhone と Android の YouTube アプリから、広告のリンク（または説明欄の kokohima.app のリンク）を開き、「LINEでログイン」「Googleでログイン」「Appleでログイン」が最後まで通るかを見る。結果で次のように直す。
   - iPhone の YouTube で Google が通る → 帯の「Googleでログインできないときは」を外すか、帯ごと出さない（決めたこと2から YouTube を外す）。
   - iPhone の YouTube で LINE が通ると分かった → 帯に「『LINEでログイン』なら、このまま続けられます。」を足す（T-82「4.」と同じ）。
   - Android の YouTube で Google が断られる → Android の見分け方を探す（UA で見分けられなければ、紹介のページの `?src=youtube` を手がかりにするなど、別の仕様書で決める）。
2. **iOS の YouTube のアプリ内ブラウザの UA に「com.google.ios.youtube」が入るか**は未確認。実機の確認のときに、そのブラウザで UA を見る（例：UA を表示するページを開く）。入っていなければ、実際の UA の目印に直す。SFSafariViewController で開いている（UA が Safari と同じ）なら、見分けはできないが Google のログインも断られない見込み。
3. **YouTube の iOS のアプリ内ブラウザのメニューの場所と項目の名前**（「右上の︙」「ブラウザで開く」）は未確認。実機の確認のときに見て、違えば決めたこと3の文を直す。

## 変更履歴
| 日付 | 変更内容 | 理由 |
| --- | --- | --- |
| 2026-12-05 | 作成（実装と同じPR）。見分けに iOS の YouTube を足し、ログインの画面などに案内を出す。T-82「4.」・T-85 決めたこと3・T-28 のスコープ外を合わせて直した | Issue #360（UI/UX監査 P0）。オーナーの指示で、実機の確認を待たずに案内を先に出す |
