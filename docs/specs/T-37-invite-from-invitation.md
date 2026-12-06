# T-37 仕様書：誘いから始まる招待（使っていない友達に「ここどう？」）

- 状態：実装済み
- タスク票：docs/tasks/T-37-invite-from-invitation.md
- 関係する要件：要求定義書「形態」（アプリ未導入の友達も Web で閲覧・返答できる）、F-08 友達追加、F-10 個別の誘い、F-24 ブロック、「受容したリスク」、「悪用対策と運用」。docs/specs/T-02-friends.md・T-04-direct-invite.md・T-28-line-share.md・T-31-display-name-first-step.md・T-32-line-login.md・T-33-block-report.md・T-34-kokodou-entry.md・T-19-privacy-terms.md。pryusei/kokohima-app#185（親 #178）

## 概要
- 今は、アプリを使っていない友達を誘うには、先に招待リンクで友達になってもらう必要がある。要求定義書の「アプリ未導入の友達も Web で返答できる」が成り立っていない。
- 誘いそのものを招待にする。送り手は、まだ友達でない人への「ここどう？」を作り、1人だけが使えるリンク（誘いのリンク）を LINE などで送る。
- 受け手は、ログインの前に送り手の名前・日時・3つの返事だけを見る。返事を押す → ログイン（LINE が最初）→ 名前 → 送り手と友達になり、返事が届く。「行く」ならその場で成立する。
- 最初に返事した1人でリンクを使い切る。どの返事でも友達になる（断ったときだけ友達にならないと、断りが透けるため）。開いたことは送り手に知らせない。

## 決めたこと
issue #185 の持ち主の案（1〜5）、#178 の持ち主の決定（14）と、仕様書PR #253 のレビューで推奨の A のとおりに決まったもの（6〜13）。15 は推奨で、PR の「判断してほしいこと」に選択肢と一緒に書き、返事がなかったので推奨の A のとおりに決めた。

1. **リンクは1人だけが使える。** 最初に返事した1人で使い切る。そのあとは、期限切れ・無効化・送り手の退会・ブロックと同じ「このリンクは使えません」の1種類の表示（T-02 決定事項3 と同じ）。
2. **ログインの前に見えるのは、送り手の表示名とアイコン・「ここどう？」・日時・3つの返事だけ。** エリア・ひとこと・リンクは、ログインしたあとにだけ見える。友達になるまで、送り手のここ暇・行きたい・友達は見せない（今のとおり友達の条件で守られる）。
3. **どの返事でも友達になる。** 「行く」「今回は難しい」「別の時間なら」のどれでも、返事と同時に送り手と友達になる。
4. **開いたことを送り手に知らせない。** 開く（`lookup`）は何も書かない。送り手に見えるのは「返事待ち」か、返事が来たあとのふつうの誘いだけ。期限までに返事がなければ、リンクは静かに消える。
5. **共有は T-28 の作りを使う。** 「共有する」（Web Share API。インスタの DM などへも送れる）と「LINEで送る」。
6. **アイコンもログインの前に見せる。** T-02 の招待リンクの受け口と同じ（`getInviterProfile`）。T-02 とそろい、取り違えに気づきやすい。
7. **エリア・ひとこと・リンクは、ログインのあと、返事を確かめる画面で見せる。** 返事を確かめる前に中身を読めるようにするため。リンクはドメインだけ（プレビューのカードは返事のあと。T-08 の取得は返事のときに始める）。
8. **送り手は、返事が来る前ならリンクを無効にできる。** 間違った相手に送った・グループに貼ってしまったときのため。返事が来たあとはふつうの誘いで、取り下げはできない（T-04 決定事項5 のまま）。
9. **上限：誘い・募集とあわせて24時間に20件に数え、返事待ちのリンクは同時に5本まで。**
10. **リンクの期限は、返事の期限（1時間・3時間・24時間・開始まで。T-04）と同じで、最長7日。** 「開始まで」でも作ってから7日で切れる（招待リンクの最長と同じ。T-02）。
11. **入口は、誘いの作成の宛先と、友達が0人の「みんな」の2か所。** 作成画面の宛先に「まだ使っていない人（リンクで送る）」を足す。友達が0人の「みんな」には「友達を招待する」の下に「ここどう？とリンクで誘う」を足す（T-34 決めたこと3 の「ボタン1つだけ」を2つにする）。始めたばかりの人がいちばん使うため。
12. **返事のあとは誘いの詳細を開く。** 「行く」なら成立の演出（T-43）がそこで出る。名前を決めた新しい人にも、友達になった直後の画面（`/welcome`。T-31）は出さない（返事の結果がいちばん大事）。
13. **LINE の共有の本文は「ここどう？」とリンクだけ。** 名前・日時・ひとことは入れない（送る本人がトークで書ける。T-28 と同じ）。今の `lineShareHref`（`apps/web/src/line/line.ts`）は本文が招待リンクの文で固定なので、本文を渡す引数を足す（招待リンクの文は変えない。招待リンクの文は T-94 で変えたが、誘いのリンクは「ここどう？」のまま）。
14. **新しい友達への初期の公開は「見せる」のまま**（#178 の持ち主の決定）。リンクを転送されて知らない人が先に返事をすると、その人に送り手のここ暇が見える。リンクの1人だけ・期限・無効化と、友達追加のお知らせからの「見せない」（T-07）で担保し、要求定義書の受容したリスクに足す。
15. **全端末ログアウト（`logout-all`）で、その人の返事待ちの誘いのリンクもすべて止める。** T-02 の招待リンクと同じ（T-02「認可と秘匿」）。`logout` と `logout-all` は誘いのリンクの Cookie も消す（A。T-02 とそろい、端末をなくしたときに送ったリンクも止められる）。

## 前提
- コンテキスト：誘いのリンクは `invitation`（`apps/api/src/invitation/{domain,application,infra}`）。
  - 友達になる文は、T-38（輪のリンク。#269 で先に入った）が作った `social` の部品 `friendshipEstablishStatements(d1, { viewerId, otherId, now, guard })`（`social/infra/repository.ts`。閲覧者側の行 → `FriendshipEstablished` 2件 → 相手側の行。`guard` は各文の WHERE に入れる条件とその値 `{ sql, values }`）を使う。`invitation` は `friendships` に直接書かず、`social/application/friendships.ts` から受け取る（T-17 の `unfriendPurgeSharingStatements` と同じ渡し方）。
    - 誘いのリンクの `guard` は `changes()` を使わず、「この返事で使い切った（`claim_id` の `EXISTS`）かつ、送り手から閲覧者への `friendships` の行がまだない」にする（`invitation/infra/linkInviteRepository.ts` の `befriendGuard`。「振る舞い 3.」）。部品は相手側の行を最後に書くので、それまでの文ではこの条件は変わらず、すでに友達なら `FriendshipEstablished` も行も書かない。
    - 招待リンクの `accept` は、同じ部品に `changes() = 1` を渡す（T-38 が置き換えた）。
  - ブロックの確かめは、T-38 が作った `social` の SQL の部品 `noBlockBetween(a, b)`（どちらかの向きの `blocks` の行がないという条件の文字列。`a`・`b` は呼び出し側の文の中の式で、値は呼び出し側が bind する）と `isBlockedEitherWay` を使う（T-33）。返事の UPDATE は値に番号を振り、`noBlockBetween("?6", "?5")`（閲覧者・送り手）を入れる。
  - T-38 と共通の部品（T-38 が作り、T-37 が使う）：上の2つ、トークンの生成とハッシュ（`apps/api/src/shared/crypto.ts`）、リンクの Cookie の発行と消去（`apps/api/src/http/inviteCookie.ts`。名前だけ違い、`clearLinkCookies` が招待・輪・誘いのリンクの3つを消す）、使えないリンクの404の本文、`lookup` の Origin の確かめと回数の上限（`RATE_LIMIT_GROUPS` に種類を足す）、受け口のフラグメントの読み取り（`apps/web/src/pages/InvitePage.tsx` の `readAndClearInviteToken`）、「LINEで送る」の本文の文を渡す `lineShareHref(url, lead)`（`apps/web/src/line/line.ts`）。
    - 誘いのリンクの受け口は、ログインの確かめを待ってからアクセストークンを付けて `lookup` を送る処理を `apps/web/src/account/linkLookup.ts` の `useLinkLookup` にまとめて使う（招待リンク・輪のリンクの受け口と同じ手順）。送ったあとの「共有する」「LINEで送る」は `apps/web/src/line/ShareLinkActions.tsx`（招待リンクのシートと共通。本文の文は `lead`）。
  - 送り手の表示名とアイコンは `identity` の `getInviterProfile`（T-02・T-27）。渡すのは、トークンのハッシュで SQL から引いたリンクの送り手の ID だけ。アイコンの URL を返す相手（api-conventions・T-02・T-27 の「閲覧者自身と友達（と招待リンクの発行者）」）に、誘いのリンクの送り手（`lookup`）を足す。
- 状態は集約 `LinkInvite`（`invitation/domain/linkInvite.ts`）のメソッドで決め、D1 の更新は条件付きの UPDATE にする。返事でできる誘いは今の集約 `DirectInvite` の遷移で作る（domain は Cloudflare・D1 を import しない）。
- 用語（実装PRで `invitation-domain` スキルの用語表に足す）：

| 画面 | コード | 意味 |
| --- | --- | --- |
| リンクで誘う／誘いのリンク | LinkInvite | まだ友達でない1人への「ここどう？」。1人だけが使えるリンクで送る |
| （返事） | LinkInviteClaim | リンクを使い切って、送り手と友達になり、返事つきの誘い（DirectInvite）を作ること |

## API
`api-conventions` に従う。例外は下に理由を書く。スキーマは `packages/shared/src/schemas/invitation.ts`（どれも `.strict()`）。

| メソッド | パス | 認証 | 入力（Zodスキーマ名） | 出力 | 主なエラー |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/v1/link-invites` | Bearer（`requireActiveSession`） | JSON：`createLinkInviteRequestSchema` `{ startsAt, endsAt, area, message, url, expiresIn }` | 201：`createdLinkInviteSchema` `{ id, shareUrl, startsAt, endsAt, area, message, url, expiresAt, createdAt }` | 400、409 `invalid_state`（表示名が未設定）、429 `rate_limited`（`Retry-After`） |
| GET | `/api/v1/link-invites` | Bearer（`requireActiveSession`） | query：`limit`、`cursor` | 200：`{ items: linkInviteSchema[], nextCursor }`（返事待ちのものだけ。作成日時の新しい順。`shareUrl` は含まない） | 400 |
| POST | `/api/v1/link-invites/{id}/revoke` | Bearer（`requireActiveSession`） | なし | 204（自分の返事待ち・無効化済み・期限切れ） | 404（他人の・存在しない・掃除で消えた）、409 `invalid_state`（返事が来たあと） |
| POST | `/api/v1/link-invites/lookup` | なし（Origin）。Bearer があれば読む | JSON：`linkInviteLookupRequestSchema` `{ token? }`（省略時は Cookie のトークン） | 200：`linkInviteLookupResponseSchema`（下記。Cookie を発行） | 404 `not_found`、401（Origin 不一致）、429 `rate_limited` |
| POST | `/api/v1/link-invites/responses` | Bearer＋Origin（`requireActiveSession`） | JSON：`respondLinkInviteRequestSchema` `{ linkInviteId, response }`（下記） | 201：`directInviteSchema`（閲覧者から見て `received`）、`Location: /api/v1/direct-invites/{id}` | 400、404 `not_found`、409 `invalid_state`（自分のリンク、閲覧者の表示名が未設定） |

### 入力
- `createLinkInviteRequestSchema`：T-04 の `createDirectInviteRequestSchema` から `recipientId` を除いたもの。`startsAt`・`endsAt`・`area`・`message`・`url`・`expiresIn` の規則は T-04 と同じ（15分単位、30分以上24時間以下、60日以内、文字数、URL の形）。
- `respondLinkInviteRequestSchema`：`linkInviteId`（UUID）と、T-04 の `respondDirectInviteRequestSchema` と同じ `response`（`{ response: "accept" }`／`{ response: "decline" }`／`{ response: "counter", startsAt, endsAt }`。代わりの時間の規則も T-04 と同じ。元の時間と同じなら400）。断りの理由の欄はない。

### 出力
- `linkInviteSchema`：`{ id, startsAt, endsAt, area, message, url, expiresAt, createdAt }`（送り手の一覧用。返事待ちだけを返すので状態の項目は持たない）。
- `linkInviteLookupResponseSchema`：
  - `linkInviteId`、`inviter`：`{ displayName, avatarUrl }`（ID は返さない）、`startsAt`、`endsAt`
  - `details`：ログインしていて（Bearer が正しく、セッションが失効していない）、送り手との間にブロックがないときだけ `{ area, message, url }`。ほかは `null`（項目は省かない）
  - 送り手のここ暇・期限（`expiresAt`）・作成日時は返さない。
- 送り手のリンクの URL：`${APP_ORIGIN}/kokodou#t=<トークン>`。トークンはフラグメントに入れ、サーバーのログや Referer に残さない。作ったときの応答でだけ返す（T-02 と同じ）。

### 例外
- 使えないリンク（存在しない・期限切れ・返事が来た・無効化・送り手の退会・どちらかの向きのブロック）は、`lookup`・`responses` とも、すべて同じ404 `not_found`（本文も Cookie の消し方も同じ）。409 `expired` にしない（T-02 と同じ理由）。
- `lookup` は本文でトークンを受け取るので `POST`（データは変えず、Cookie を発行するだけ）。
- `responses` のトークンは本文ではなく Cookie のものを使う。`linkInviteId` は「画面に出したリンクと同じか」の照合にだけ使う（T-02 の `linkId` と同じ）。
- `Idempotency-Key` は、どの経路でも受け付けない（T-10 の対象外の理由と同じ。作成は応答にトークンが入る、無効化は何度送っても同じ、`lookup` は読み取り、`responses` は Cookie で結果が決まる）。`responses` は二重に送っても、2回目はリンクが使い切られているので404で、誘いは1つしかできない。
- 作成の201に `Location` を付けない（誘いのリンクの1件を取る経路がない）。`responses` の201は、できた誘いを指す。
- 上限（決めたこと9）は、どちらも時間がたつと解けるので429。`Retry-After` は、24時間の20件ならいちばん古い送信が24時間を過ぎるまで、同時5本なら返事待ちのリンクのいちばん早い期限まで。

## データ
マイグレーションを1つ足す（`apps/api/migrations/0024_link_invites.sql`。0022 は T-63（#265）、0023 は T-48（#271）が使うので、その次）。日時は Unix ミリ秒。

| テーブル | 列 | 備考 |
| --- | --- | --- |
| `link_invites`（新規） | `id`（UUID、PK）、`sender_id`（FK users、`ON DELETE CASCADE`）、`token_hash`（SHA-256、base64url、UNIQUE）、`starts_at`、`ends_at`、`area`・`message`・`url`（null可）、`expires_at`、`revoked_at`（null可）、`claimed_at`（null可）、`claim_id`（null可。使い切った遷移の値）、`direct_invite_id`（null可。返事でできた誘い。FK direct_invites、`ON DELETE SET NULL`）、`created_at` | INDEX(`sender_id`, `created_at`, `id`)（一覧・上限）、INDEX(`created_at`)（掃除。作ってから24時間で読む）、INDEX(`direct_invite_id`)（誘いを掃除で消すときの `SET NULL` の子の検索） |
| `direct_invites`（列を足す） | `from_link`（0／1、既定0） | 誘いのリンクの返事でできた誘いの印。送信の上限で二重に数えないため（下の「上限」） |

- トークンは32バイトのランダム値の base64url。D1 にはハッシュだけを保存する（api-conventions。T-01 の `apps/api/src/shared/crypto.ts`）。
- 返事が来た・無効にしたときは、`area`・`message`・`url` を `NULL` にする（中身は返事でできた誘いに移るか、要らなくなる）。無効化は同じ文で、返事は誘いに中身を写したあとの batch の最後の文で消す（「振る舞い 3.」）。期限が過ぎただけのリンクは、行ごと消すまで中身が残る。
- 保持（T-17「1.」に足す）：返事が来た・無効にした・期限が過ぎたリンクは、作ってから24時間（上限を数える窓）を過ぎたら、毎分の掃除で行ごと消す（1回に1000行。step の名前は `cleanup_link_invites`。T-12 の step の一覧と、T-13・手順書 1-3 の `cleanup_capped_minutely` に足す）。返事待ちのまま残るのは最長7日（決めたこと10）。返事でできた誘いは、今の誘いと同じ（時間の終わりから30日。T-17「2.」）。
- 退会（T-16 の入口を止める段）：`DELETE FROM link_invites WHERE sender_id = ?`（返事待ちのリンクも使えなくなる）。
- 招待 Cookie とは別の Cookie：`__Host-kh_link_invite=<トークン>`、HttpOnly、Secure、`SameSite=Lax`、Path=/、Max-Age=3600（T-02 の招待 Cookie と同じ作り）。T-01 の `logout`・`logout-all` でも消す（共有の端末で、次の人に前の人のリンクを引き継がないため。T-02 と同じ）。
- 全端末ログアウト（`logout-all`）は、セッションの失効のあと、その人の返事待ちの誘いのリンクをすべて無効にする（`revoked_at` と中身の `NULL`。決めたこと15）。
- ログの許可リスト（T-64）の定数：`RATE_LIMIT_GROUPS`（`apps/api/src/http/rateLimit.ts`）に `link_invite_lookup` を、`CRON_STEPS`（`apps/api/src/jobs/`）に `cleanup_link_invites` を足す。T-37 が T-64 より先に入るときは、T-64 の実装PRがこの2つを定数に含める。

## 振る舞い

### 1. 作る（送り手）
1. 入力の検証（400）→ 表示名があるか（409。受け手に名前を見せて確かめてもらうため。T-02 と同じ）→ 上限（429）。
2. 期限：`expiresAt` は「`expiresIn` を今に足したもの」「開始日時」「今から7日」のいちばん早いもの（決めたこと10）。
3. 上限（決めたこと9）：追加と同じ1つの文（`INSERT ... SELECT ... WHERE (直近24時間の送信の数) < 20 AND (返事待ちのリンクの数) < 5`）で数え、同時に送られても超えない。
   - 直近24時間の送信の数＝送った誘い（`from_link = 0`）＋募集＋作った誘いのリンク（状態によらない）。T-04・T-05 の今の上限の数え方も、`from_link = 0` の誘いだけを数えるように直す（返事でできた誘いは、リンクを作ったときに数えている）。
   - 返事待ちのリンク＝`claimed_at IS NULL AND revoked_at IS NULL AND expires_at > now`。
   - 0行なら読み直して、どちらの上限かで `Retry-After` を決める。
4. outbox には何も書かない（受け手はまだいない。リンクのプレビューの取得もしない）。

### 2. 開く（`lookup`。受け手）
1. 本文のトークン（なければ Cookie のトークン）のハッシュでリンクを引く。次のどれかなら404（Cookie も消す）：ない、返事が来た、無効化、期限切れ、送り手が退会、Bearer があって閲覧者と送り手の間にどちらかの向きのブロックがある。長すぎるトークンも400でなく404。
2. 有効なら Cookie を発行し、`linkInviteId`・送り手の名前とアイコン・日時を返す。`details` は Bearer が正しく、セッションが失効していないときだけ中身を入れる（`logout-all` のあとに残った古いアクセストークンでは中身を返さない）（決めたこと7）。
3. 何も書かない（開いた記録・回数を残さない。決めたこと4）。
4. 回数の上限：IP ごとに `RL_PUBLIC`（60秒に30回、拠点ごと、おおよそ）。まとまりの名前は `link_invite_lookup`（T-10 の表に足す。wrangler の設定は変えない）。
- 送り手本人が開いても、ほかの人と同じ応答にする（自分のリンクかは `responses` の409で分かる）。

### 3. 返事する（`responses`。受け手）
1. Cookie のトークンのハッシュでリンクを引く。Cookie がない・使えない（「2.」の1と同じ条件）なら404。
2. リンクの `id` が本文の `linkInviteId` と違えば404（Cookie は消さない。T-02 の手順2と同じ）。
3. 送り手が閲覧者自身なら409 `invalid_state`。続けて、閲覧者の表示名が未設定なら409 `invalid_state`（Cookie は消さない。名前を決めてからやり直すため。T-31 と同じ）。
4. `counter` の代わりの時間を、今の時刻で確かめる（未来、60日以内。だめなら400。Cookie は消さない）。
5. 次を1つの batch で行う。2から6の文はどれも、遷移ごとのランダムな `claim_id` を条件にした `EXISTS (SELECT 1 FROM link_invites WHERE id = ? AND claim_id = :cid)` で、1が効いたかを判定する（T-04 の `transition_id` と同じ書き方）。`changes()` は使わない。中身を消すのは最後にする（同じ batch の中では、前の文で消した値をあとの文が読むため）。
   1. `UPDATE link_invites SET claimed_at = :now, claim_id = :cid WHERE id = ? AND token_hash = ? AND claimed_at IS NULL AND revoked_at IS NULL AND expires_at > :now AND sender_id <> :viewer AND (送り手も閲覧者も退会していない) AND (どちらの向きの blocks の行もない)`。中身はまだ消さない。退会の条件は T-02 の `accept` と T-16（友達になるのは両方が退会していないときだけ）と同じ。
   2. `direct_invites` に1行：送り手＝`sender_id`、受け手＝閲覧者、`kind = 'kokodou'`、時間・エリア・ひとこと・リンク・`expires_at` はリンクのもの（`INSERT ... SELECT ... FROM link_invites WHERE id = ? AND claim_id = :cid` で中身を写す）、`from_link = 1`。状態は返事を `DirectInvite` の遷移に当てたもの：`accept` → `confirmed`、`decline` → `declined`、`counter` → `counter_proposed`（代わりの時間つき）。`responded_at`・`transition_id` も書く
   3. `accept` なら成立した予定と参加者2人（T-04 と同じ）
   4. 友達になる文（`friendshipEstablishStatements`。「前提」）：閲覧者から送り手への `friendships` → `FriendshipEstablished` を2件（送り手あて・閲覧者あて。T-02 決定事項7）→ 送り手から閲覧者への `friendships`（`INSERT OR IGNORE`）。どれも、使い切った `claim_id` の `EXISTS` かつ送り手から閲覧者への行がまだないときだけ書く
   5. outbox：`accept` は `MeetupConfirmed`（成立させた人でない方＝送り手に通知。T-07）、`decline` は `DirectInviteDeclined`（送り手あて。鳴らさない。T-35）、`counter` は `DirectInviteCounterProposed`（送り手あて）。`DirectInviteSent` は書かない（受け手は今その画面にいる）。リンクがあれば `LinkAttached`（T-08。payload は ID だけ）
   6. 最後に `UPDATE link_invites SET direct_invite_id = :inviteId, area = NULL, message = NULL, url = NULL WHERE id = ? AND claim_id = :cid`（`direct_invites` の行ができたあとなので外部キーで失敗しない）
6. 1が効けば201とできた誘い。効かなければ404（同時に別の人が返事した、無効化された、期限が過ぎた、どちらかが退会した）。どちらでも Cookie を消す。
- すでに送り手と友達の人が返事しても、ふつうに使い切って誘いができる（友達の行はそのまま。`FriendshipEstablished` は書かない）。
- 公開設定は書かない（行がなければ「見せる」。決めたこと14）。
- 返事でできた誘いは、そのあと今の誘いとまったく同じに扱う（「別の時間なら」への決める・見送る、「やっぱり難しい」、期限切れ、解除・ブロックしても残る。T-04・T-33）。

### 4. 無効にする（送り手）
- `UPDATE link_invites SET revoked_at = :now, area = NULL, message = NULL, url = NULL WHERE id = ? AND sender_id = :viewer AND claimed_at IS NULL`。
- 0行なら読み直す：自分のリンクで返事が来ていれば409 `invalid_state`、自分のリンクで無効化済み・期限切れなら204、ほかは404。

### 5. 画面：送り手
- 誘いの作成（`/invites/new`。T-04）の「相手」に、友達の並びの最後に「まだ使っていない人（リンクで送る）」を足す（`/invites/new?link=1` でもこの状態で開く）。
  - 選ぶと「あそぼ」／「ここどう？」の表示はいつも「ここどう？」（相手のここ暇はない）。期限の「開始まで」に「（最長7日）」を添える。
  - 説明の1行：「最初に返事した1人と友達になります。」
  - 送ると、同じシートの中身が共有の画面に変わり（共有の画面は URL を持たない）、1行「「ここどう？」のリンクを作りました」と日時、「共有する」「LINEで送る」（T-28 の `lineShareHref` に足す本文の引数で、本文は「ここどう？」と `withOpenExternalBrowser` を付けたリンク。招待リンクの本文は変えない。決めたこと13。「共有する」にも同じ文を渡す。T-94 決めたこと6）と、「返事の期限まで、最初に返事した1人が使えます。」（T-94 決めたこと8）。
  - 送れなかったときの文言（静かな灰色）：429は「たくさん誘ったので、少し時間をおくか、返事のないリンクを無効にしてください」。400 は T-04 と同じ。
- 友達が0人の「みんな」（T-34 決めたこと3）：主のボタン「友達にリンクを送る（LINEなど）」の下に文字のリンク「ここどう？とリンクで誘う」（`/invites/new?link=1` を開く。決めたこと11。ボタンから文字のリンクにしたのは T-93 決めたこと6）。
- 誘いタブの「送った」（T-115 で「送信」から変えた）：一番上に「リンクで送った誘い」の節（返事待ちのリンクがあるときだけ）。1件ずつ日時・「返事待ち」・「リンクを無効にする」（確認なし。押したら静かに消える）。開いたかどうかは出さない。返事が来たら、この節から消え、ふつうの送った誘いとして並ぶ。
- 返事が来たときのお知らせは、今の種類のまま（友達になった・成立・この時間なら・断り。T-07・T-35）。

### 6. 画面：受け手（`/kokodou`）
- `/invite` と同じく、ログインの振り分けと名前の画面（T-31）より前に描画する（フラグメントのトークンを失わないため）。開いたらトークンを読んで、すぐ `history.replaceState` で URL から消す。ブラウザのストレージに置かない。
- `lookup` は、ログインの確かめが終わってから、ログインしていればアクセストークンを付けて送る（T-33 と同じ）。
- 使えないリンク（404）：「このリンクは使えません」と「送った人に新しいリンクをもらってください」の1種類（赤を使わない）。429 と通信エラーは `/invite` と同じ文言。
- ログインの前（決めたこと2・6）：
  - 送り手のアイコンと名前（未設定はない。作るときに名前が要るため）、「ここどう？」、日時（「11/30（土） 19:00〜23:00」）。
  - 返事のボタン3つ：「行く」「今回は難しい」「別の時間なら」。押すと、ボタンの下にログインのボタン（`LoginButtons`。LINE が最初。T-32）と1行「返事をするにはログインしてください」。`returnTo` は `/kokodou?reply=<accept|decline|counter>`（返事の種類だけ。秘密ではない）。
  - LINE の中のブラウザの帯は T-28・T-32 と同じ条件で、返事を押して出るログインのボタンの上に出す（「ブラウザで開き直す」は `/kokodou?openExternalBrowser=1#t=<トークン>`）。
  - 画面の下に利用規約とプライバシー ポリシーへのリンクと同意の1行（T-19「4.」。ログイン画面と同じ）。
- ログインのあと（`reply` があってもなくても）：返事を確かめる画面。
  - 送り手のアイコンと名前、日時、エリア・ひとこと・リンクのドメイン（`details`。決めたこと7）。
  - 返事の3つ（`reply` のものを選んだ状態。変えられる）。「別の時間なら」は代わりの開始・終了を選ぶ（T-04 の詳細と同じ部品）。
  - 説明の1行：「返事をすると、〇〇さんと友達になります。」（T-02 決定事項8 の「誰と友達になるかを見せてから1回押す」）
  - 表示名がなければ、欄「あなたの表示名」を出す（T-31 の受け口と同じ。`PATCH /me` → `responses` を1回押すだけで行い、名前の保存に失敗したら `responses` を呼ばない）。
  - ボタン「返事する」。成功したら誘いの詳細（`/invites/{id}`）へ移る（履歴は置き換える。決めたこと12）。
  - 失敗：400（代わりの時間）は「返事できませんでした。これからの時間で、15分単位、30分以上24時間以内にしてください。」（その画面のままやり直せる）、404 は「返事できませんでした。リンクをもう一度開いてください。」、409（自分のリンク）は「これはあなたが送った誘いです。」、通信エラーは再送せず「誘いタブで確かめてください」と誘いタブへの導線（T-02 の `accept` と同じ考え方）。
- `/kokodou` を名前の画面（T-31）の対象から外すパスに足す。

## 認可と秘匿
- 閲覧者IDの使い方：
  - 作成・一覧・無効化は `requireAuth` の閲覧者だけ。`logout-all` は閲覧者の返事待ちのリンクだけを無効にする（`WHERE sender_id = :viewer AND claimed_at IS NULL`。決めたこと15）。一覧は `WHERE sender_id = :viewer`、無効化は `WHERE id = ? AND sender_id = :viewer`。
  - `lookup` はトークンのハッシュだけでリンクを引く（ID では引かない）。Bearer は `optionalActiveViewerId`（署名と期限に加えて、セッションが失効していないことを D1 で確かめる）で読み、ブロックの確かめと `details` にだけ使う。正しくなければ未ログインと同じ（401 にしない）。
  - `responses` は Cookie のトークンのハッシュと閲覧者 ID を UPDATE の条件に入れる。できる誘いの受け手は、いつも閲覧者（本文で受け手を指定できない）。
- 他人のデータに届かないことの保証：条件を SQL に入れ、取得後にアプリ側で絞り込まない。他人のリンクの無効化と、存在しないリンクは同じ404。返事でできた誘いは、今の誘いの条件（`sender_id`・`recipient_id`）で守られる。
- 区別させない応答：
  - 使えないリンクは、理由（期限切れ・返事が来た・無効化・送り手の退会・ブロック）によらず、`lookup`・`responses` とも同じ404（本文・Cookie の消し方も同じ）。
  - `details` は、未ログイン・ブロックがある（そのときは404）以外はいつも同じ形で返し、項目を省かない。
  - 送り手には、開いたか、何人が開いたか、断りの理由を返さない（決めたこと4）。
  - ブロックされた側が、未ログインでブロックした人の誘いのリンクを開くと名前と日時が見え、ログインすると使えないリンクになる。T-33 決めたこと3 の受け入れたリスクと同じ形で受け入れる（守りは `responses` の UPDATE の条件）。
- ログ：トークン・表示名・ひとこと・エリア・URL・時刻・利用者 ID を出さない。
- 外に渡すもの：「LINEで送る」はリンク（トークンを含む）が `line.me` の URL のクエリに入る（T-28 と同じく、本人が選んで送るものとして受け入れる。1人だけ・期限・無効化で担保）。LINE がプレビューのために `/kokodou` を取りに来ても、フラグメントは送られず、`index.html` の OGP は誰でも同じ（名前・日時は出ない）。

## プライバシー ポリシーと利用規約（T-19「9.」）
預かる情報・ほかの利用者に見えるもの・Cookie・保存期間が変わるので、実装PRで本文を直す。本格稼働までは予告なしで改定し、改定日と始める日はマージしてデプロイする日（T-19 決めたこと17。`apps/web/src/pages/legal.ts` の改定日、予告の行と「この改定で変わるところ」は `null`）。T-19 の6節の文案も同じに直す。T-38（#258）も同じ文を直すので、先に入った方の文に足す。
- 2.「あなたが入力するもの」：「誘いのリンク（日時・エリア・ひとこと・リンク。リンクの鍵は、元に戻せない形でだけ保存します）」を足す。
- 4.「ほかの利用者に見えるもの」：
  - 1つめの「友達になるのは、招待リンクを開いて『友達になる』を押したときだけです。」を「友達になるのは、招待リンクを開いて『友達になる』を押したときと、誘いのリンクで返事をしたときだけです。」にする。
  - 「（アイコンの画像は、友達どうしにだけ見えます）」（`PrivacyPage.tsx` の募集の項目）を「（アイコンの画像は、友達どうしと、招待リンク・誘いのリンクを開いた人にだけ見えます）」にする。
  - ブロックの項目の「どちらの招待リンクからも友達になれません」を「どちらの招待リンク・誘いのリンクからも友達になれません」にし、続く括弧に「誘いのリンクでは日時も見えます」を足す。
  - 足す：「誘いのリンクを開いた人には、ログインしていなくても、送った人の表示名とアイコンの画像と日時が見えます。ログインすると、エリア・ひとこと・リンクも見えます。」
  - 足す：「誘いのリンクで返事をすると、どの返事でも、送った人と友達になります。リンクは最初に返事した1人だけが使えます。開いたことは送った人に知らせません。」
- 8.「保存する期間」：「誘いのリンク：返事が来た・無効にしたら、中身をすぐ消します。返事が来た・無効にした・期限が過ぎたリンクは、作ってから24時間を過ぎたら記録ごと消します（返事を待つのは長くて7日）。返事でできた誘いは、ほかの誘いと同じです。」。「退会したとき」に「送った誘いのリンク」を足す。
- 9.「技術」の「ログインと招待リンクの鍵」を「ログイン・招待リンク・誘いのリンクの鍵」にする。
- 10.「Cookie」の招待の Cookie を「招待リンクや誘いのリンクを開いたあと、ログインをはさんでも続けるための Cookie（1時間）」にする。
- 利用規約：変えない（第6条の「してはいけないこと」で足りる）。
- 紹介のページ（`apps/web/landing.html`）：保存する情報の説明が変わるところがあれば合わせる。`packages/shared/src/retention.ts` に誘いのリンクの値（24時間・7日）を足す。

## 実装PRで直すもの
- `docs/requirements.md`：「形態」（Web で返答できる、の実現を注記）、F-08（誘いのリンクでも友達になる）、新しい F-25「誘いのリンク」、「状態遷移とビジネスルール」の友達関係の行、「悪用対策と運用」（上限）、「受容したリスク」（決めたこと14・転送されたリンク）
- `docs/specs/T-01-auth.md`：`logout`・`logout-all` で誘いのリンクの Cookie を消す、`logout-all` で返事待ちの誘いのリンクを止める
- `docs/specs/T-02-friends.md`：友達になる経路が増えたこと（`friendshipEstablishStatements` と `noBlockBetween` を共通にする）、アイコンの URL が入る相手に誘いのリンクの送り手、ログアウトで誘いのリンクの Cookie も消す・`logout-all` で誘いのリンクも止める
- `docs/specs/T-04-direct-invite.md`：`from_link`、作成画面の宛先、送信の一覧の節、上限の数え方
- `docs/specs/T-05-broadcast.md`：上限の数え方（`from_link = 0`）
- `docs/specs/T-10-idempotency-cache-ratelimit.md`：対象外の経路と、`link_invite_lookup` の行
- `docs/specs/T-12-data-growth.md`・`T-13-monitoring.md`・`docs/runbooks/monitoring.md`：step の一覧と `cleanup_capped_minutely` に `cleanup_link_invites`
- T-64 の定数との重なり（T-64 が先に入ったとき）：`RATE_LIMIT_GROUPS` に `link_invite_lookup`、`CRON_STEPS` に `cleanup_link_invites`（「データ」）
- `docs/specs/T-16-withdrawal.md`・`T-17-retention.md`：退会と保持
- `docs/specs/T-27-avatar-upload.md`・`.claude/skills/api-conventions/SKILL.md`：アイコンの URL が入る相手に誘いのリンクの送り手
- `docs/specs/T-19-privacy-terms.md`：上の文案と出典の表
- `docs/specs/T-28-line-share.md`・`T-31-display-name-first-step.md`・`T-34-kokodou-entry.md`：共有の本文（`lineShareHref` の本文の引数）、名前の画面の対象外のパス、友達0人の「みんな」
- `.claude/skills/invitation-domain/SKILL.md`：用語表と、`LinkInvite` の状態・不変条件・イベント（作成は書かない、返事で `MeetupConfirmed` などを書く）

## テスト計画

### 単体テスト（実装PRで必須）
- [x] domain：`LinkInvite` の期限（`expiresIn`・開始・7日のいちばん早いもの）、使えるかの判定（返事・無効化・期限）、返事から `DirectInvite` の状態を作る関数（`accept`・`decline`・`counter`）
- [x] 作成：201 で `shareUrl` は作ったときだけ。トークンは32バイトの base64url で、D1 にはハッシュだけ。一覧に `shareUrl` がない。outbox に何も書かれない
- [x] 作成の入力検証：T-04 と同じ規則（過去・60日先・15分単位・長さ・文字数・URL）。`recipientId` などの余分な項目は400
- [x] 作成：表示名が未設定なら409
- [x] 上限：誘い・募集・誘いのリンクをあわせて20件目まで作れて21件目が429と `Retry-After`。返事待ちのリンクが5本で6本目が429（無効にすると作れる）。同時に送っても超えない。返事でできた誘い（`from_link = 1`）は二重に数えない
- [x] 一覧：自分の返事待ちのリンクだけを新しい順で返す（返事が来た・無効化・期限切れは出ない）。カーソル
- [x] 無効化：自分の返事待ちは204、2回目・期限切れも204、返事が来たあとは409、他人の・存在しないは同じ404。無効化で中身が `NULL` になる
- [x] lookup：有効なら名前・アイコン・日時を返し、`details` は未ログインで `null`、ログインで中身。ID・期限・送り手のここ暇を返さない。Cookie を発行する（HttpOnly、Secure、`SameSite=Lax`、`__Host-`、1時間）
- [x] lookup：存在しない・期限切れ・返事が来た・無効化・送り手の退会・（ログインして）ブロックが、どれも同じ404（本文・Cookie の消し方も同じ）。長すぎるトークンも404。何も書かない（D1 の行数が変わらない）
- [x] responses：`accept` で誘いが `confirmed`、予定と参加者2人、両方向の友達の行、`FriendshipEstablished` 2件、`MeetupConfirmed` が1つの batch で書かれる。誘いにはリンクのエリア・ひとこと・リンクが写り（`NULL` でない）、そのあとでリンクの中身が消え、`direct_invite_id` が誘いを指す
- [x] responses：1の UPDATE が効かないとき（`claim_id` の `EXISTS` が偽）、2以降の文は何も書かない。batch の文に `changes()` がない
- [x] responses：`decline` でも友達になり、誘いは `declined`、`DirectInviteDeclined`。`counter` でも友達になり、`counter_proposed` と代わりの時間、`DirectInviteCounterProposed`。どれも `DirectInviteSent` を書かない。`reason` などの余分な項目は400
- [x] responses：すでに友達なら誘いだけができ、`FriendshipEstablished` を書かない
- [x] responses：2人が同時に返事すると1人だけ201で、誘いは1つ、もう1人は404。同じ人の二重送信も誘いは1つ
- [x] responses：本文の `linkInviteId` が Cookie のリンクと違えば404で何もできない（Cookie は消さない）。自分のリンクは409。表示名が未設定は409で Cookie を消さず、名前を決めると同じ Cookie で返事できる。Cookie がなければ404
- [x] responses：どちらかの向きのブロック・送り手の退会・閲覧者の退会・期限切れ・無効化のあとは、使えないリンクと同じ404で、友達にならない（閲覧者の退会は、Cookie を読んだあとに退会の印が付いた場合を UPDATE の条件で止める）
- [x] responses：batch の途中で失敗すると何も残らず、同じリンクでやり直せる
- [x] responses：Origin がない・違うと401。アクセストークンの失効（401）では Cookie を消さない
- [x] 返事でできた誘い：その後の「決める」「見送る」「やっぱり難しい」・期限切れが今の誘いと同じに動く
- [x] 他人のIDでは取得・更新できない：A のトークンで B のリンクの一覧・無効化に届かない（404）。C が A のリンクで返事したあと、B が同じリンクで開いても返事しても404。返事でできた A–C の誘いを B が読めない（404）。`responses` の本文で受け手や送り手を指定できない（strict で400）
- [x] 退会：送り手が退会すると、返事待ちのリンクが消え、開くと404
- [x] logout・logout-all：誘いのリンクの Cookie も消す。`logout-all` で自分の返事待ちのリンクが無効になり（中身が `NULL`）、他人のリンクは変わらない
- [x] 定数：`RATE_LIMIT_GROUPS` に `link_invite_lookup`、`CRON_STEPS` に `cleanup_link_invites` がある（T-64 が入っているとき）
- [x] lookup：送り手のアイコンの URL が入る（`getInviterProfile`）
- [x] 掃除：返事・無効化・期限切れのリンクを、作ってから24時間を過ぎたら消す。返事待ちで期限前のものは消さない
- [x] ログ：トークン・ひとこと・エリア・URL を出さない
- [x] フロント：受け口でトークンを URL から消し、ストレージに置かない。未ログインでも `/login` に移さず、名前の画面も出さない
- [x] フロント：ログインの前は名前・アイコン・「ここどう？」・日時・3つのボタンだけで、エリア・ひとことを出さない。返事を押すとログインのボタン（LINE が最初）が出て、`returnTo` が `/kokodou?reply=<種類>`
- [x] フロント：ログインのあと、`reply` の返事を選んだ状態で、エリア・ひとこと・ドメインと「〇〇さんと友達になります」の1行。名前がなければ欄が出て、`PATCH /me` → `responses` の順に呼ぶ（保存に失敗したら `responses` を呼ばない）。成功で誘いの詳細へ
- [x] フロント：使えないリンク・自分のリンク・通信エラーの静かな文言（赤を使わない）
- [x] フロント：作成画面の「まだ使っていない人（リンクで送る）」、送ったあとのシートの「共有する」「LINEで送る」（本文が「ここどう？」と `openExternalBrowser=1` 付きのリンク。招待リンクの `lineShareHref` の本文は招待リンクの文（T-94 決めたこと4）のまま）、429 の文言
- [x] フロント：送信の「リンクで送った誘い」の節と「リンクを無効にする」。友達が0人の「みんな」の「ここどう？とリンクで誘う」
- [x] プライバシー ポリシーの本文（2.、4. の1つめの文・アイコンの括弧・ブロックの項目・足す2文、8.・9.・10.。`legal.test.tsx`）

### E2Eテスト（対象にする利用者の流れ）
- [x] A が誘いのリンクを作る → ログインしていない B（別のブラウザコンテキスト）が開く → A の名前と日時が出て、エリア・ひとことは出ない → 「行く」を押すとログインのボタンが出る → 名前のないユーザーでテスト用ログインをして `/kokodou?reply=accept` を開く → ひとことが見え、名前を入れて「返事する」 → 誘いの詳細が「決まった」 → A と B の「決まった」に予定、双方の友達一覧に相手（`e2e/link-invites.spec.ts`）
- [x] B が返事したあとに、C が同じリンクを開くと「このリンクは使えません」
- [x] A が返事の前にリンクを無効にすると、B が開いて「このリンクは使えません」。A の送信の「リンクで送った誘い」から消える
- [x] 名前のある D が「今回は難しい」で返事すると友達になり、A の送信に「今回は難しいみたい」と静かに出る
- テスト用ログインは `returnTo` を通らないので、ログインのあとは `/kokodou?reply=...` を直接開く（Cookie が残っていることを確かめる。T-02 の E2E と同じ）。`returnTo` は単体テストで確かめる。
- LINE の中のブラウザの帯は T-28 の E2E の書き方で、UA を LINE にして1つ足す。WebKit（`@iphone`）では新しいテストを回さない。

## スコープ外
- 2人以上が使えるリンク、グループに貼る募集（T-39）、輪のリンク（T-38）
- 募集（Broadcast）をリンクで送ること
- 返事待ちの誘いのリンクの中身（日時・ひとこと）を作ったあとで変えること
- 開いた回数・既読の記録（決めたこと4）
- ログインしないままの返事（返事にはアカウントと名前が要る）
- 返事をしたが友達にはなりたくない人の選択肢（返事をしない・友達を解除する・ブロックするで足りる）
- 誘いのリンクの `openExternalBrowser=1` をやめること（T-32 確認事項1 と同じ判断で、招待リンクとあわせて別に決める）

## 確認事項（合意前に解消する）
- なし（決めたこと15 は、返事がなかったので推奨の A に決めた）

## 変更履歴
| 日付 | 変更内容 | 理由 |
| --- | --- | --- |
| 2026-11-28 | 初版 | T-37 の仕様書PR（pryusei/kokohima-app#185） |
| 2026-11-29 | 返事の batch を、`claim_id` の `EXISTS` でつなぎ `changes()` を使わず、中身を消して `direct_invite_id` を書くのを最後にする順に直した。閲覧者の退会を条件に足し、`FriendshipEstablished` を友達の行の追加より前に、まだ友達でないときだけ書くことにした。`friendshipEstablishStatements`・`noBlockBetween` は今の main にないので先に入る実装PRが切り出すと書き、T-38 と共通にする部品を書いた。プライバシー ポリシー4.の1つめの文などと8.の保存期間の文を直した。アイコンの URL を返す相手、T-64 の定数、掃除の step、ログアウトで Cookie を消すこと、`logout-all` で止めること（決めたこと15）、`lineShareHref` の本文の引数を足した。決めたこと6〜13を確定にした | 仕様書PR #253 のレビュー |
| 2026-11-29 | 実装に合わせた：状態を実装済みに、決めたこと15 を A に確定、共通の部品の置き場所、マイグレーションの番号（0024。0022 は T-63、0023 は T-48）と掃除のインデックス（`created_at`。`direct_invite_id` も）、送ったあとの共有は同じシートの中身を変える | T-37 実装PR |
| 2026-11-29 | 返事（`responses`）は、閲覧者と送り手の間にブロックがあれば、表示名・代わりの時間を確かめる前に404にする（409・400 で区別させない）。`lookup` の `details` は、セッションが失効していないときだけ返す | T-37 実装PR のセキュリティの見直し |
| 2026-11-29 | 先に main に入った T-38（#269）の共通の部品に合わせた：`friendshipEstablishStatements`・`noBlockBetween` は `social/infra/repository.ts` の形（`guard` は `{ sql, values }`、`noBlockBetween` は式を取る文字列）を使い、友達の文は閲覧者側の行から書く順にした（`FriendshipEstablished` を書かない条件は `guard` に入れる）。フラグメントの読み取りは `readAndClearInviteToken`、`lineShareHref` の引数は `lead`。Cookie・回数の上限・掃除の段・プライバシー ポリシーの文は輪のリンクと両方を扱う | T-37 実装PR（main の取り込み） |
| 2026-11-30 | 一覧（`GET /link-invites`）も `requireActiveSession` を通すことにした（認証の要る経路はすべて。T-48「振る舞い 4.」） | T-48 実装PR（main の取り込み。docs/specs/T-48-prelaunch-holes.md） |
| 2026-12-02 | 返事のボタンの名前「この時間なら」を「別の時間なら」にした | T-67 実装PR（docs/specs/T-67-first-time-copy.md「1.」） |
| 2026-12-02 | 未ログインの受け口のログインのボタンの下に「ここ暇って？」を足した | T-67 実装PR（docs/specs/T-67-first-time-copy.md「10.」） |
| 2026-12-05 | 友達が0人の「みんな」の「ここどう？とリンクで誘う」を、ボタンから文字のリンクにした | T-93（docs/specs/T-93-first-step.md 決めたこと6） |
| 2026-12-05 | 共有の画面の注意書きを「返事の期限まで、最初に返事した1人が使えます。」にし、「共有する」にも「ここどう？」を渡すことにした | T-94（docs/specs/T-94-invite-share-preview.md。Issue #359） |
| 2026-12-05 | 誘いタブの切り替えの名前を「送った」にした | T-115 実装PR（docs/specs/T-115-wording.md「3.」） |
