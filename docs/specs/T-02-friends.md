# T-02 仕様書：友達と招待リンク

- 状態：実装済み
- タスク票：docs/tasks/T-02-friends.md
- 関係する要件：F-07、F-08、F-09、要求定義書「受容したリスク」「残りの論点」（招待リンクのデフォルト値・トークン設計）

## 概要
招待リンクを開いてログインした人と発行者が、その場で友達になる。友達は静かに解除でき、友達ごとに「自分の暇を見せる」を切り替えられる。
友達関係と公開設定は、以降のここ暇・誘いのAPIが「閲覧者に見せてよいか」をSQLで判定するための土台になる。

## 前提
- コンテキスト：友達関係と招待リンクは `social`（`apps/api/src/social/`）、公開設定は `availability`（`apps/api/src/availability/`）に置く。公開設定の保存と切り替えのAPIは今回作り、ここ暇への適用はT-03で行う
  - `/friends` のルートと application 層（一覧の組み立て、`PATCH` の流れ）は `social` が持つ
  - `sharing_policies` の読み書きは `availability` の application 層の関数（`getSharingFor(ownerId, targetIds)`、`setSharing(ownerId, targetId, visible)`）だけが行う。`social` は表を直接読まず、これらの関数を呼ぶ
  - 例外（T-03）：ここ暇を友達に見せてよいかの判定では、`availability` のSQLが `friendships` を読み取りだけで使う。条件を取得後に絞り込まず、SQLに入れるため（docs/specs/T-03-availability.md「前提」）
  - 友達かどうかの確認は `social` が先に行い、友達のときだけ `setSharing` を呼ぶ
  - 一覧は、`social` が友達を1ページ分取得したあと、その相手IDの範囲で `getSharingFor` を1回呼んで合わせる（SQLのJOINはしない）
  - 他人の表示名とアイコンは、`identity` の `getPublicProfiles(ids)` で取る。この関数は閲覧者の条件を持たないので、閲覧者で絞ったSQLの結果のID（友達一覧の相手、招待リンクの発行者）だけを渡す。パスやbodyのIDをそのまま渡さない（「データ取得は閲覧者IDを引数に取る」の例外。users を読むのは identity だけにするため）
  - 友達関係の確認は、閲覧者側の行（`user_id = 閲覧者`）で行う。両方向の行は `accept` の1つのバッチで一緒に書かれ、解除も1つのバッチで一緒に消すので、片方向の行は残らない。それでもT-03で「ここ暇を見せてよいか」を判定するときは、防御として両方向の行がそろっていることを条件にする
- 認証は T-01 の `requireAuth` を使い、閲覧者IDは `c.var.viewer.userId` からだけ得る
- 他人の情報は公開プロフィール（`id`、`displayName`、`avatarUrl`）だけを返す（api-conventions）。`avatarUrl` は署名つきの URL で、閲覧者自身・友達・招待リンクの発行者（`lookup`・`accept`）・誘いのリンクの送り手（`lookup`。T-37）にだけ入り、それ以外は `null`（T-27）。そのため `getPublicProfiles`・`getHistoryProfiles` は閲覧者 ID を取り、招待の受け口は `getInviterProfile` を使う。履歴の相手（誘い・募集・予定・お知らせ）には、退会したかの `withdrawn` を足した `historyProfileSchema` を使う（T-16）。友達に関わる応答には `withdrawn` を出さない

## API
`api-conventions` スキルに従う。例外は「例外」の欄に書く。

| メソッド | パス | 認証 | 入力（Zodスキーマ名） | 出力 | 主なエラー |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/v1/invite-links` | Bearer | JSON：`createInviteLinkRequestSchema` `{ expiresInDays: 1 \| 3 \| 7, maxUses: 1〜10 }` | 201：`createdInviteLinkSchema` `{ id, url, expiresAt, maxUses, uses, createdAt }` | 400 `validation_failed`、409 `invalid_state`（表示名が未設定）、429 `rate_limited` |
| GET | `/api/v1/invite-links` | Bearer | query：`limit`、`cursor` | 200：`{ items: inviteLinkSchema[], nextCursor }`（`url` は含まない） | 400 |
| POST | `/api/v1/invite-links/{id}/revoke` | Bearer | なし | 204（自分のリンクなら、無効化済み・期限切れでも204。期限から30日を過ぎて掃除で消えたリンクは404。T-17） | 404 `not_found`（他人のリンク・存在しない・掃除で消えた） |
| POST | `/api/v1/invite-links/lookup` | なし（Origin） | JSON：`inviteLookupRequestSchema` `{ token? }`（省略時は招待Cookieのトークン。`token` 以外の項目は400。T-80） | 200：`inviteLookupResponseSchema` `{ linkId, inviter: { displayName, avatarUrl } }`（招待Cookieを発行） | 400（余分な項目）、404 `not_found`、401（Origin不一致） |
| POST | `/api/v1/invite-links/accept` | Bearer＋Origin | JSON：`acceptInviteRequestSchema` `{ linkId }`（`lookup` で表示したリンク。トークンは招待Cookieのものを使う） | 201（友達になった）／200（すでに友達）：`acceptInviteResponseSchema` `{ friend: publicProfile, alreadyFriends }` | 404 `not_found`、409 `invalid_state`（自分のリンク、閲覧者の表示名が未設定。T-31） |
| PATCH | `/api/v1/me` | Bearer | JSON：`updateMeRequestSchema` `{ displayName }`（1〜20文字） | 200：`meResponseSchema` | 400 |
| GET | `/api/v1/friends` | Bearer | query：`limit`、`cursor` | 200：`{ items: friendSchema[], nextCursor }` | 400 |
| PATCH | `/api/v1/friends/{friendId}` | Bearer | JSON：`updateFriendRequestSchema` `{ sharesMyAvailability: boolean }` | 200：`friendSchema` | 400、404 `not_found` |
| DELETE | `/api/v1/friends/{friendId}` | Bearer | なし | 204 | 404 `not_found` |

- スキーマは `packages/shared/src/schemas/social.ts`
- `inviteLinkSchema`：`{ id, expiresAt, maxUses, uses, createdAt }`。一覧は有効なリンク（無効化されておらず、期限内で、上限に達していない）だけを返す
- `friendSchema`：`{ id, displayName, avatarUrl, sharesMyAvailability, friendsSince }`。`id` は相手のユーザーID。`sharesMyAvailability` は「自分のここ暇をこの友達に見せるか」
- 一覧の並び順：招待リンクは作成日時の新しい順、友達は友達になった日時の新しい順。同じなら `id` の降順（api-conventions の既定）。カーソルは並び順のキーと `id` を base64url にしたもの
- 招待リンクのURL：`${APP_ORIGIN}/invite#t=<トークン>`。トークンはフラグメントに入れ、サーバーのログやRefererに残さない。発行時の応答でだけ返し、あとから取得する方法はない（D1にはハッシュだけを保存するため）
- 例外：
  - 使えないリンク（存在しない・期限切れ・人数上限・無効化）は、`lookup`・`accept` とも、すべて404 `not_found` にする。409 `expired` と区別しない。リンクを持っている人に、発行者が無効化したのか期限が切れたのかを推測させないため。画面では「このリンクは使えません。発行した人に新しいリンクをもらってください」と1種類だけ表示する
  - `lookup` はトークンを本文で受け取るため `POST` にする（パスやqueryに入れるとログに残る）。データは変えず、招待Cookieを発行するだけ
  - `accept` のトークンは本文ではなく招待Cookieのものを使う。本文の `linkId` は「画面に表示したリンクと同じか」の照合にだけ使う
  - 招待リンクの無効化は、行を消さずに `revoked_at` を入れる状態遷移なので、規約どおり動詞のサブリソースへの `POST /invite-links/{id}/revoke` にする（何度送っても204）
  - 作成の201に `Location` を付けない。招待リンクにも友達にも1件を取得するAPIがないため（指す先がない）
  - 作成・状態遷移の `POST` で `Idempotency-Key` を受け付ける規約は、この仕様書の経路では受け付けない（決定事項6。T-10 で、`POST /invite-links` は応答に招待トークンが入るため、`accept` は招待 Cookie で結果が決まるため、`revoke` は何度送っても同じため、対象外にした）。代わりに次のように扱う
    - `accept`：同じ人が同時に2回送っても、友達関係の行で1回分だけが人数を消費する（「友達になる」の手順）。成功の応答が届かずに再送した場合は、招待Cookieが消えているので404になる。フロントは「友達になる」を送信中は押せなくし、通信エラーのときは再送せず「友達一覧で確認してください」と友達タブへの導線を出す
    - `POST /invite-links`：二重送信はリンクが2本できるだけで、どちらも無効化できる。フロントは送信中はボタンを押せなくする
  - `api-conventions` スキルの `expired` の例（「招待リンクの有効期限」）は、合意したら実装PRでこの仕様に合わせて直す

## データ
マイグレーション `apps/api/migrations/0002_social.sql` を追加する。日時はUnixミリ秒の整数。

| テーブル | 列 | 備考 |
| --- | --- | --- |
| `invite_links` | `id`（UUID、PK）、`owner_id`（FK users）、`token_hash`（SHA-256、base64url、UNIQUE）、`max_uses`、`uses`（既定0）、`expires_at`、`revoked_at`（null可）、`created_at` | INDEX(`owner_id`, `created_at`, `id`)、INDEX(`expires_at`)（T-17）。期限から30日を過ぎた行は、使い切ったもの・無効化したものも、毎分の掃除で消す（1回に1000行。T-17「5.」） |
| `friendships` | `user_id`（FK users）、`friend_id`（FK users）、`created_at` | PK(`user_id`, `friend_id`)。1組の友達を両方向の2行で持つ（どちらの側からも `WHERE user_id = :viewerId` で引ける）。INDEX(`user_id`, `created_at`, `friend_id`) |
| `sharing_policies` | `owner_id`（FK users）、`target_id`（FK users）、`visible`（0／1）、`updated_at` | PK(`owner_id`, `target_id`)。行がなければ「見せる」（F-07の初期値）。友達を解除したら両方向の「見せる」（`visible = 1`）の行だけを消し、「見せない」の行は退会まで残す（決定事項5、T-17「7.」） |

- Drizzleのスキーマは `apps/api/src/social/infra/schema.ts` と `apps/api/src/availability/infra/schema.ts`
- 招待リンクのトークンは32バイトのランダム値のbase64url（api-conventions）。D1にはハッシュだけを保存する（T-01の `apps/api/src/shared/crypto.ts` を使う）

## 振る舞い

### 招待リンクの発行
- 期限は1・3・7日から選ぶ（既定3日）。人数上限は1〜10人（既定5人）（決定事項1）
- 発行者の表示名が未設定（`null`）なら409 `invalid_state`。受け口で発行者の名前を見せて確かめてもらうため（「表示名」の節）
- 1人が24時間に発行できるのは20本まで（輪のリンク（T-38）とあわせて数える）。無効化したリンク・止めた輪のリンクも数える。発行の前に、閲覧者が直近24時間に作った行をD1で数え、20以上なら429 `rate_limited` と、その中で一番古い発行から24時間たつまでの秒数を `Retry-After` に入れる（決定事項4）。上限の判定と追加は `INSERT ... SELECT ... WHERE (直近24時間の招待リンクと輪のリンクの本数) < 20` の1つの文で行い、同時に送られても上限を超えない
- 応答の `url` は発行時だけ返す

### 招待リンクの受け口（フロント）
- `/invite` は、`/auth/complete` と同じく、ログイン状態の振り分け（未ログインなら `/login` へ移す処理）より前に描画する。振り分けると、`lookup` の前にフラグメントのトークンを失うため
- `/invite#t=<トークン>` を開いたら、フラグメントのトークンを読み、すぐ `history.replaceState` でURLから消す
- `POST /invite-links/lookup` で発行者の表示名とアイコンを表示する。表示名が未設定なら「友達」と表示する
- トークンはブラウザのストレージ（localStorage・sessionStorage）に置かない。ログインをはさんでも失わないよう、`lookup` が有効なリンクのときに、サーバーが招待Cookieを発行する（決定事項2）
  - `__Host-kh_invite=<トークン>`、HttpOnly、Secure、`SameSite=Lax`、Path=/、Max-Age=3600
  - `accept` はこのCookieのトークンを使い、201・200・404・409（自分のリンク）のときにCookieを消す。ただし、本文の `linkId` が招待Cookieのリンクと違う404（手順2）と、閲覧者の表示名が未設定の409（手順3。T-31）では消さない。401（アクセストークンの失効・Originの不一致）では消さない（APIクライアントが更新して再送するため）。`lookup` が404のときも消す
  - T-01の `logout`・`logout-all` も招待Cookieを消す（共有の端末で、次の人に前の人の招待を引き継がないため）。誘いのリンクの Cookie（`__Host-kh_link_invite`。T-37）も同じに消す。Cookie の作りは共通の部品（`apps/api/src/http/inviteCookie.ts`）で、名前だけが違う
  - `lookup`・`accept` はCookieを扱うので、T-01と同じく `Origin` が `APP_ORIGIN` と一致しなければ401
- 未ログインなら、発行者の下に「友達になる」と見本「ここ暇って？」を出す（ゲストページ。docs/specs/T-80-guest-preview.md「2.」「3.」「6.」）。ログインのボタンは「友達になる」を押してから、その下の1行「友達になるには、ログインしてください。」と一緒に出す（`returnTo=/invite`。押しても何も送らず、押したことはどこにも保存しない）。ログイン後に `/invite` に戻ったら（フラグメントはない）、本文なしの `lookup` で招待Cookieから発行者を引き、表示名とアイコンを表示してから「友達になる」を出す。誰と友達になるのかを見せずに確定させない
- LINEのアプリ内ブラウザ（UA に「 Line/」）で、発行者が出ていて（`lookup` が成功）、未ログインでトークンを読めたときは、「友達になる」を押したあと、ログインのボタンの上に「ブラウザで開き直す」の案内の帯を出す。行き先は `/invite?openExternalBrowser=1#t=<トークン>`（トークンは画面のメモリにだけ持つ。docs/specs/T-28-line-share.md）
- ログイン済みでも、友達になるのは「友達になる」を1回押したとき（決定事項8）
- 招待Cookieがない（1時間たった、別のブラウザ）ときは、`accept` が404になり「このリンクは使えません」と同じ表示になる
- ログイン済みなら「友達になる」ボタンで `accept` を呼ぶ。友達になったら友達タブへ移る
- ログイン済みで閲覧者の表示名が未設定なら、「友達になる」の代わりに、表示名の欄と「これで友達になる」を出す（名前の保存 → `accept` を1回押すだけで行い、友達になったら直後の1画面 `/welcome` へ移る）。詳しくは docs/specs/T-31-display-name-first-step.md
- 使えないリンク（404）は、静かな文言1種類で表示する（赤を使わない）
- `lookup` が終わったら（読み込み中は出さない）、画面の下に利用規約とプライバシー ポリシーへのリンクを出す。未ログインで「友達になる」を押したあと（ログインのボタンを出しているとき）は同意の1行（ログイン画面と同じ）、押す前とログイン済みならリンクだけ。開いて「戻る」で `/invite` に戻ると、招待Cookieで `lookup` し直して続けられる（T-19「4.」）
- 自分のリンク（`accept` が409）は「これはあなたが作ったリンクです。友達に送ってください」と静かに表示する
- `accept` が404（使えないリンク、または別のタブで開いたリンクと違う）は「友達になれませんでした。招待リンクをもう一度開いてください」と表示する。どちらの場合にも当てはまる文言にする。開き直せば、使えないリンクは `lookup` の段階で「このリンクは使えません」になる

### 友達になる（`accept`）
1. 招待Cookieのトークンのハッシュでリンクを取得する。Cookieがない・リンクがない・期限切れ・無効化・上限に達している、のどれでも404
2. 取得したリンクの `id` が本文の `linkId` と一致しなければ404。別のタブで別のリンクを開いて招待Cookieが上書きされたときに、画面に出ていない相手と友達になるのを防ぐ（Cookieは消さない。正しいタブから開き直せば続けられる）
3. 発行者が閲覧者自身なら409 `invalid_state`
   - 続けて、発行者の確認（発行者がいなければ404）のあとで、閲覧者の表示名が未設定（`null`）なら409 `invalid_state`。招待Cookieは消さない（名前を決めてからやり直すため。docs/specs/T-31-display-name-first-step.md）
4. 次の5つの文を1つのバッチ（トランザクション）で実行する。途中で落ちれば全部戻るので、片方向の関係や「人数だけ消費」は残らない。D1は書き込みを直列に処理するので、同じ人の同時の `accept` もバッチの途中に割り込まない
   1. `UPDATE invite_links SET uses = uses + 1 WHERE id = ? AND uses < max_uses AND revoked_at IS NULL AND expires_at > ? AND NOT EXISTS (閲覧者→発行者の行)`
   2. 閲覧者→発行者の行を書く（直前の文が1行を書いたとき＝`changes() = 1` のときだけ）
   3. 4. `FriendshipEstablished` を発行者あて・参加者あてに書く（同じく `changes() = 1` のときだけ）
   5. 発行者→閲覧者の行を `INSERT OR IGNORE` で書く（同じく `changes() = 1` のときだけ）
   - 2〜5 は、輪のリンク（T-38）・誘いのリンク（T-37）と共通の `friendshipEstablishStatements`（`social/infra/repository.ts`。各文の条件 `guard` を引数に取る）で作る。招待リンクの `accept` は `guard` に `changes() = 1` を渡す。誘いのリンクは `changes()` を使わず、使い切った返事の `claim_id` の `EXISTS` を渡す
   - 1が1行を書いたら201。0行なら、閲覧者→発行者の行があれば200（すでに友達。人数は消費しない）、なければ404（同時に使われて上限に達した、無効化された）
- `FriendshipEstablished` のペイロード：`{ userId（通知の受け取り手）, friendId, occurredAt }`。メールアドレスや表示名は入れない。通知と「公開をオフにする」導線は通知タスクで作る
- 解除した相手が同じリンクを再び開いた場合も、通常どおり人数を1消費して友達に戻る（F-09）
- どちらかがもう一方をブロックしている間は、手順4の1の `UPDATE` の条件に「どちらの向きの `blocks` の行もない」（social の SQL の部品 `noBlockBetween`。`lookup` の `isBlockedEitherWay` も同じ部品を使う。輪のリンク・誘いのリンクと共通。T-38 が作った）を足すので0行になり、ほかの使えないリンクと同じ404（招待Cookieも消す）。`lookup` も、Bearer があって正しく、セッションが失効していなければ（`optionalActiveViewerId`）閲覧者として読み、ブロックがあれば使えないリンクと同じ404にする（未ログインと、ログアウト・退会のあとに残ったアクセストークンでは確かめられないので、発行者が出る。docs/specs/T-89-ring-rejoin-session.md 決めたこと7）。受け口は、ログインの確かめが終わってから、ログインしていればアクセストークンを付けて `lookup` を送る（docs/specs/T-33-block-report.md「振る舞い 2.」）

### 友達の解除
- `DELETE /friends/{friendId}`：両方向の `friendships` を1つのバッチで消す。相手には通知しない。outboxにも何も書かない
- 同じバッチで、その組の `ring_connections` を両方向とも消す（あとで招待リンクで友達に戻った組を、輪から外す操作で消さないため。T-38「データ」）
- 同じバッチの最初（友達の行を消す文より前）で、2人がどちらも行を持つ輪のすべてに、組の記録（`ring_unfriended_pairs`）を書く。友達だった組だけ。その輪に入り直しても、2人はもう友達にならない（docs/specs/T-89-ring-rejoin-session.md「1.」）。招待リンク・誘いのリンク・ほかの輪では今のとおり友達になれる
- 友達でない（存在しないユーザーを含む）なら404
- 同じバッチで、両方向の `sharing_policies` のうち「見せる」（`visible = 1`）の行だけを消す（文は availability の `unfriendPurgeSharingStatements`。T-17「7.」）。「見せない」の行は消さない。友達に戻ったときも、以前の「見せない」が残る。「見せる」の行は初期値と同じなので、消しても見え方は変わらない

### 公開設定の切り替え
- `PATCH /friends/{friendId}`：友達のときだけ `sharing_policies` を upsert する。友達でなければ404
- 応答は更新後の `friendSchema`
- 友達一覧の `sharesMyAvailability` は `sharing_policies.visible`（行がなければ `true`）

### 表示名
- T-01では、表示名は初回設定（T-31 で、最初のログインで必須にした）まで全員 `null`。このままでは、受け口で「誰と友達になるのか」を確かめられない（決定事項8）
- そのため、このタスクで表示名の設定だけを先に作る：`PATCH /api/v1/me` `{ displayName }`。NFCで正規化して前後の空白を除き、コードポイントで1〜20文字。制御文字（C0・C1）、書式文字（書字方向の上書き、幅のない文字など）、私用領域、孤立サロゲート、行・段落の区切りは不可（見た目を偽装した名前を作らせないため）。identity コンテキストに置く。アイコンや初回設定の流れは別タスク
- 招待リンクは、表示名を設定した人だけが発行できる（未設定なら409）。表示名が未設定の人は名前の画面（T-31）から先に進めないので、友達タブの招待リンクの節を表示名の入力に置き換える処理は T-31 でなくした
- T-31 より前に、表示名が未設定のまま友達になった相手は、友達一覧に出うる。APIは `null` のまま返し、画面では「名前未設定の友達」と表示する（T-31 からは、表示名が未設定なら `accept` が409になり、新しくは生まれない）
- 表示名は本人が自由に決められる値なので、「偽の招待ページ」（なりすまし）への対策としては弱い。受け口の表示は「この名前の人のリンク」以上を保証しないことを受け入れる（決定事項9）。取り違えたときは、友達追加の通知から公開をオフにでき、静かに解除もできる（要求定義書の受容したリスク）
- E2Eで相手を見分けるため、`/__e2e__/login` に任意の `displayName`（`PATCH /me` と同じ1〜20文字）を受け付けさせ、テスト用ユーザーに表示名を入れる（E2E用のエントリだけの変更）

### 画面（仮。最終的なデザインはデザインのタスクで差し替える）
- 最終的な見た目と画面のつながりは T-11（docs/specs/T-11-design.md）で置き換えた。下の記述は機能の決まりとして残し、置き場所が変わったものは注記する。
- 友達タブ（`/friends`）：友達一覧（1人1行でアイコン・表示名・「自分の暇を見せる」スイッチ。スイッチの説明は一覧の上に1回。読み上げの名前は「（表示名）に自分の暇を見せる」。T-62「U-13」。続きのページも最後まで読み、友達全員と見出しの人数を出す。T-102）、解除、「招待リンクを作る」（T-11：解除は友達の詳細だけに置く）。友達が0人のときは、「みんな」の「友達を招待する」からも同じシートを開く（T-34）
- 招待リンクの発行（T-11：URL を持たないシートで開く）：シートを開くと既定（3日・5人）で1本作り、すぐ URL をコピー（`navigator.clipboard`）またはWeb Share APIで共有できる。期間と人数は「設定を変える」にたたみ、「この設定で作り直す」は先に作ってから前のリンクを無効にする（作れなければ前のリンクがそのまま使える。T-65「4.」）。「LINEで送る」で、`openExternalBrowser=1` を付けたURLをLINEの共有の画面に渡す（T-28）。使える期間と人数（「3日間・5人まで使えます」）と、閉じてもあとで作り直せること（「あとで作り直せます。」）を伝える（docs/specs/T-94-invite-share-preview.md 決めたこと7）
- 自分の有効なリンクの一覧と「無効にする」
- 「招待リンクを作る」の下に副ボタン「輪のリンクを作る」と、入っている輪があるときだけ節「輪」（T-38「振る舞い 8.」）。友達が0人のときは、主のボタンを「友達にリンクを送る（LINEなど）」にし、グループのリンクは文字のボタンにする（docs/specs/T-96-friends-zero.md）
- スイッチは楽観的更新にする（data-fetching スキル）。失敗したら元に戻し、静かな文言を出す
- 解除は確認を1回だけはさむ（「解除しても相手には通知されません」）。T-33 で、友達の詳細の「…」のシートに移し、上の1行「どれを選んでも〇〇さんには知らせません。」で知らせる（docs/specs/T-33-block-report.md「振る舞い 1.」）

## 認可と秘匿
- 友達になる経路は、招待リンク・輪のリンク（docs/specs/T-38-ring-link.md）・誘いのリンク（docs/specs/T-37-invite-from-invitation.md）の3つ。「友達になる」の文（閲覧者側の行・`FriendshipEstablished` 2件・相手側の行）は `friendshipEstablishStatements`、ブロックの条件は `noBlockBetween` で共通にした（`social/infra/repository.ts`）
- 友達関係を作る・変える経路（`POST /invite-links`、`POST /invite-links/accept`、`PATCH /friends/:friendId`）は `requireActiveSession` を付け、失効したセッションのアクセストークン（最長10分）では使えない。全端末ログアウト（`POST /auth/logout-all`）は、セッションの失効のあと、その人の未使用の招待リンクと、作った輪のリンク（T-38）と返事待ちの誘いのリンク（T-37 決めたこと15）もすべて無効にする。`logout`・`logout-all`・退会は、招待 Cookie・輪の Cookie（`__Host-kh_ring`）・誘いのリンクの Cookie（`__Host-kh_link_invite`）をすべて消す
- 閲覧者IDの使い方：すべて `requireAuth` の閲覧者IDだけを使う。パスの `friendId`・`id` は「閲覧者の持ち物の中から探すキー」としてだけ使う
  - 招待リンクの無効化：`WHERE id = :id AND owner_id = :viewerId`
  - 友達一覧：`WHERE user_id = :viewerId`
  - 解除・公開設定：`WHERE user_id = :viewerId AND friend_id = :friendId` で友達であることを確かめる
- 他人のデータに届かないことの保証：上の条件をSQLに入れる。取得後にアプリ側で絞り込まない。他人のリンクの無効化、友達でない人の解除・公開設定の変更は、存在しない場合と同じ404
- 区別させない応答：
  - 使えないリンクは、理由にかかわらず同じ404（`lookup`・`accept`）
  - 友達一覧で、相手が自分に暇を見せているかどうかは返さない（自分の設定 `sharesMyAvailability` だけを返す）
  - `lookup` は未ログインでも呼べるが、返すのは発行者の表示名とアイコンだけ（IDは返さない）
- ログ：トークン、表示名を出さない

## テスト計画

### 単体テスト（実装PRで必須）
- [x] 発行：トークンは32バイトのbase64urlで、D1にはハッシュだけ。`url` は発行時の応答にだけ含まれ、一覧には含まれない
- [x] 発行：期限・人数の入力検証（範囲外は400）、既定値
- [x] 発行：24時間に20本を超えると429と `Retry-After`。同時に送られても20本を超えない
- [x] 一覧：有効なリンクだけを、作成日時の新しい順で返す。カーソルで続きを取れる
- [x] 無効化（`POST /invite-links/{id}/revoke`）：自分のリンクは204（無効化済み・期限切れでも204。期限から30日を過ぎて消えたリンクは404。T-17）、他人のリンク・存在しないIDは同じ404
- [x] 発行：表示名が未設定なら409
- [x] 表示名の設定：コードポイントで1〜20文字（前後の空白を除き、NFCで正規化）。制御文字・書式文字（U+202E、U+2066、U+200B、U+FEFF など）・C1制御文字は400。他人の表示名は変えられない（閲覧者自身の行だけを更新する）
- [x] lookup：有効なら発行者の表示名とアイコン（IDは含まない）。存在しない・期限切れ・上限・無効化は、すべて同じ404（本文も同じ）
- [x] accept：友達になると両方向の行と `FriendshipEstablished` 2件ができ、人数が1増える
- [x] accept：すでに友達なら200で、人数が増えない
- [x] accept：同じ人が同時に2回送ると、人数は1だけ増え、`FriendshipEstablished` は2件だけ
- [x] accept：本文の `linkId` が招待Cookieのリンクと違えば404で、友達にならない（別のタブで招待Cookieが上書きされた場合）
- [x] accept：人数の消費・両方向の行・イベントは1つのバッチで書かれる。バッチの途中で失敗すると何も残らず、同じリンクでやり直せる
- [x] accept：上限1のリンクで友達になった後に再び開くと404（片方向の行は残らない）
- [x] accept：401（アクセストークンの失効）では招待Cookieを消さない
- [x] lookup：本文なしなら招待Cookieのトークンで発行者を返す。Cookieもなければ404。長すぎるトークンも400ではなく404
- [x] logout・logout-all：招待Cookieも消す
- [x] accept：自分のリンクは409
- [x] accept：期限切れ・上限・無効化は404。上限1のリンクを2人が同時に使うと、1人だけ成功する
- [x] accept：解除した相手が同じリンクで友達に戻れる（人数を消費する）
- [x] 友達一覧：自分の友達だけを、友達になった日時の新しい順で返す。相手の公開設定は含まない。他人の公開プロフィール以外の項目（メールアドレスなど）を返さない
- [x] 解除：両方向が消え、outboxに何も書かれない。友達でない・存在しないユーザーは同じ404
- [x] 公開設定：切り替えが保存され、一覧に反映される。解除して友達に戻っても残る。友達でない人には404
- [x] 他人のIDでは取得・更新できない：AのトークンでBのリンクを無効化できない。Aの一覧にBの友達が出ない。AがB–C間の解除・公開設定を変えられない
- [x] 招待Cookie：`lookup` が有効なら発行し（HttpOnly、Secure、SameSite=Lax、`__Host-`、1時間）、404なら消す。`accept` は201・200・404・409（自分のリンク）で消す（`linkId` が違う404、表示名が未設定の409（T-31）、401では消さない）。Cookieがなければ `accept` は404
- [x] `lookup`・`accept` は Origin がない・別のOriginなら401
- [x] フロント：受け口でトークンをURLから消し、localStorage・sessionStorage に置かない
- [x] フロント：未ログインで `/invite#t=...` を開いても `/login` へ移さずに受け口を描画する。ログインのボタンは「友達になる」を押してから出し、`returnTo=/invite` でログインを始める（T-80）
- [x] フロント：ログイン後の `/invite` では、発行者を表示してから「友達になる」を出し、`lookup` で受け取った `linkId` を送る。409では自分のリンクの文言、通信エラーでは友達タブへの導線を出す
- [x] フロント：表示名が `null` の友達を「名前未設定の友達」と表示する
- [x] フロント：公開設定のスイッチの楽観的更新（成功時、失敗時に元に戻る）

### E2Eテスト（対象にする利用者の流れ）
- [x] ユーザーAがリンクを作り、ログイン済みのユーザーB（別のブラウザコンテキスト）がそのリンクを開いて「友達になる」と、双方の友達一覧に相手が出る
- [x] 未ログインでリンクを開くと、発行者と見本が出て、「友達になる」を押すとログインを求められる（T-80）。そのブラウザでテスト用ログインをしてから `/invite` を開くと、招待Cookieが残っていて、発行者の表示名が出て友達になれる（`returnTo` で戻ること自体は単体テストで確かめる。テスト用ログインは `returnTo` を通らないため）
- [x] Aが無効化したリンクをBが開くと「このリンクは使えません」が表示される
- [x] AがBを解除すると、双方の一覧から消える
- 公開設定のスイッチは単体テストで確かめる（見え方への影響はT-03のE2Eで確かめる）

## スコープ外
- 通知の送信（`FriendshipEstablished` を outbox に書くだけ）
- ここ暇の表示への公開設定の適用（T-03）
- 監査ログ（公開設定の変更の30日保持）。T-01と同じく監査ログのタスクでまとめて行う → T-63（docs/specs/T-63-audit-log.md）
- 退会（F-17）。ブロックは T-33（docs/specs/T-33-block-report.md）
- `Idempotency-Key`（決定事項6。T-10 で対象外にした）
- 最終的な画面デザイン
- 友達の詳細の画面（相手が見せているここ暇を含むため、T-03で作る）

## 決定事項（仕様書PRのレビューで合意）
1. 招待リンクの期限は1・3・7日から選ぶ（既定3日）。人数上限は1〜10人（既定5人）
2. ログインをはさむ間、招待リンクのトークンはサーバーが発行するHttpOnlyの招待Cookie（1時間）で持ち越す。ブラウザのストレージや `returnTo` には入れない
3. 使えないリンクの理由（期限切れ・上限・無効化）は、利用者にも区別して見せない
4. 招待リンクの発行は、1人あたり24時間に20本まで
5. 「自分の暇を見せる」の設定は、友達を解除しても残す
6. 規約の `Idempotency-Key` は、別のタスク（T-10）で共通の仕組みとして作る。T-10 では、この仕様書の経路はどれも対象外にした（招待トークンを保存しないため、などの理由は T-10 の「API」）
7. `FriendshipEstablished` は、発行者・参加者の両方あてに書く
8. F-08の「開いてログインすると即友達」は、「発行者の表示名を見せたうえで『友達になる』を1回押す」と解釈する
9. 表示名の設定（`PATCH /me`）をこのタスクで先に作り、表示名を設定した人だけが招待リンクを発行できるようにする。表示名は自由に決められるため、なりすましへの対策としては弱いことを受け入れる（仕様書PRのレビューで追加）

## 変更履歴
| 日付 | 変更内容 | 理由 |
| --- | --- | --- |
| 2026-10-07 | 初版 | T-02の仕様書PR |
| 2026-10-07 | 同じ人の同時の `accept` で人数を二重に消費しない手順、招待Cookieからの発行者の表示、表示名が未設定のときの表示、未ログインの `/invite` の扱い、自分のリンク、無効化の冪等性、`Location` の例外、発行の上限の数え方を追加。確認事項8を追加 | 仕様レビュー |
| 2026-10-07 | 確認事項を決定事項にし、状態を合意済みにした | 仕様書PRのレビュー |
| 2026-10-07 | `accept` で表示したリンクと一致するかを照合（`linkId`）、すでに友達のときに発行者側の行を修復、表示名の設定（`PATCH /me`）と発行の前提、コンテキストの境界、無効化を `POST .../revoke` に変更、途中で落ちた場合の扱いを追加。決定事項9を追加 | 仕様書PRのレビュー（pryusei/kokohima-app#9） |
| 2026-10-07 | 状態を実装済みにした。手順7の修復は、閲覧者側の行が60秒より前に書かれたときだけ行う（同時の `accept` で、処理中の行を修復と誤ってイベントを重複して書いていたため） | 実装PR |
| 2026-10-07 | 発行の上限の判定と追加を1つの文にし、同時に送られても上限を超えないようにした（許容していた超過をなくした） | 実装PRのセキュリティレビュー |
| 2026-10-07 | 作成の応答に `createdAt` を含めることを明記。E2E用の表示名を1〜20文字に合わせた。表示名の入力の出し方を実装に合わせた。lookup で長すぎるトークンも404にした | 実装PRの仕様レビュー |
| 2026-10-07 | 公開プロフィールの取得の例外、T-03で両方向の行を条件にすること、`linkId` が違うときに招待Cookieを消さないことを明記 | 実装PRのセキュリティレビュー |
| 2026-10-07 | `accept` の書き込みを1つのバッチにまとめ、片方向の関係が残らないようにした（手順7の修復と60秒の判定は不要になったので削除）。表示名で見た目を偽装できる文字を拒否し、NFCで正規化してコードポイントで数える。`accept` の404の文言を、開き直しを促すものにした | 実装PRのレビュー（pryusei/kokohima-app#10） |
| 2026-11-17 | `Idempotency-Key` の先送りを、T-10 で対象外にしたことに直した | T-10 の仕様書PR（docs/specs/T-10-idempotency-cache-ratelimit.md） |
| 2026-11-21 | テスト計画のチェックを付けた（すべての項目に対応する単体テスト・E2Eがあることを確かめた） | 全体の点検（pryusei/kokohima-app#50） |
| 2026-11-21 | 画面の最終デザイン（T-11）に合わせ、画面の節に注記を足し、置き場所が変わった画面（お知らせ・設定・ログアウト・プリセット・招待リンクの発行など）を直した | T-11 実装PR |
| 2026-11-23 | 期限から30日を過ぎた招待リンクの掃除と、その無効化が404になること、友達の解除で両方向の「見せる」の公開設定を消すこと（「見せない」は残す）を足した | T-17 実装PR（docs/specs/T-17-retention.md） |
| 2026-11-23 | 招待リンクの受け口に、利用規約とプライバシー ポリシーへのリンクを足した | T-19 実装PR（docs/specs/T-19-privacy-terms.md） |
| 2026-11-23 | 公開プロフィールの `avatarUrl` を T-27 の署名つき URL にし、入る相手を書いた | T-27 実装PR（docs/specs/T-27-avatar-upload.md） |
| 2026-11-23 | 招待リンクの発行に「LINEで送る」、受け口にLINEのアプリ内ブラウザ向けの案内の帯を足した | T-28 実装PR（docs/specs/T-28-line-share.md） |
| 2026-11-23 | 友達が0人のときの「みんな」の「友達を招待する」から、招待リンクの発行のシートを開く入口を注記した | T-34 実装PR（docs/specs/T-34-kokodou-entry.md） |
| 2026-11-23 | 表示名が未設定の閲覧者の `accept` を409にし、受け口で表示名の入力と「これで友達になる」を1つにした。友達タブの表示名の入力をなくした | T-31（docs/specs/T-31-display-name-first-step.md） |
| 2026-11-24 | 招待リンクの `lookup`・`accept` で、どちらかの向きのブロックを使えないリンクと同じ404にすることと、受け口の `lookup` にアクセストークンを付けることを足した。友達の詳細の解除は「…」のシートに移した | T-33 実装PR（docs/specs/T-33-block-report.md） |
| 2026-11-28 | 友達一覧を1人1行にし、スイッチの読み上げの名前に表示名を入れた | T-62 実装PR（docs/specs/T-62-ui-polish.md「U-13」） |
| 2026-11-29 | 友達になる経路に誘いのリンクを足し、T-38 が作った `friendshipEstablishStatements` と `noBlockBetween` を誘いのリンクでも使うことにした。アイコンの URL が入る相手に誘いのリンクの送り手を足し、ログアウトで誘いのリンクの Cookie も消す・`logout-all` で誘いのリンクも止めることを足した | T-37 実装PR（docs/specs/T-37-invite-from-invitation.md） |
| 2026-11-29 | 「画面」の招待リンクの発行を、開いたときに既定で作る形と「設定を変える」に直した | T-65 実装PR（docs/specs/T-65-review-small-fixes.md「4.」） |
| 2026-11-29 | 友達になる経路に輪のリンクを足し、作る回数を輪のリンクとあわせて数えるようにした。解除で `ring_connections` を消す、ログアウトで輪の Cookie も消す・`logout-all` で輪のリンクも止める、友達タブの「輪のリンクを作る」と節「輪」を足した | T-38 実装PR（docs/specs/T-38-ring-link.md） |
| 2026-11-30 | `lookup` の本文を strict にし（`token` 以外は400）、招待リンクの受け口の未ログインを、ゲストページにした（「友達になる」を押してからログインのボタン・LINE の帯・同意の1行を出し、見本「ここ暇って？」を出す） | T-80 実装PR①a（docs/specs/T-80-guest-preview.md） |
| 2026-12-02 | 解除のバッチで輪の中の解除の記録を書く、招待リンクの `lookup` の Bearer を `optionalActiveViewerId` で読む（失効したセッションは未ログインと同じ）と書いた | T-89 実装PR（docs/specs/T-89-ring-rejoin-session.md） |
| 2026-12-05 | 友達が0人の友達タブの主のボタンの文言と、グループのリンクのボタンの見た目を変えた | T-96（docs/specs/T-96-friends-zero.md） |
| 2026-12-05 | 招待リンクの発行のシートで伝えることを「この画面でしか表示できない」から「あとで作り直せる」にした | T-94（docs/specs/T-94-invite-share-preview.md。Issue #359） |
| 2026-12-05 | 友達タブの友達一覧で、続きのページも最後まで読み、友達全員と本当の人数を出すことを書いた | T-102（docs/specs/T-102-friends-all.md） |
