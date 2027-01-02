# T-07 仕様書：通知（Webプッシュとメール）

- 状態：実装済み
- タスク票：docs/tasks/T-07-notification.md
- 関係する要件：F-06、F-08、F-16、NF-02、NF-07、要求定義書の未決事項「通知の種別と頻度、メールにする通知、停止設定、自動取り消しのまとめ通知」、セキュリティ設計（新端末のログインのメール通知、通知メールにログイン用のリンクを入れない、SPF・DKIM・DMARC）

## 概要
各コンテキストが outbox に書いたイベントから、受け取り手ごとの「お知らせ」を作る。通知の中身はアプリのお知らせ一覧でだけ読む。
- Webプッシュは、RFC 8291 で暗号化した中身（種類に応じた文。本人が選んだときだけ相手の名前と日時も）で知らせる。押すと、お知らせ一覧の行と同じ対象の画面（誘いの詳細など）が、開いている窓の中で開く（T-104。docs/specs/T-104-push-open-target.md）。プッシュのサービス（Apple・Google・Mozilla・Microsoft）は中身を読めない（T-35 で決定事項2を改めた。docs/specs/T-35-notification-visibility.md）。
- 断り・見送り・予定の取り消し・予定から抜けたは、プッシュもメールも送らない。夜（日本時間の22時〜7時）はプッシュを鳴らさない（T-35）。朝まで未読の夜の分は、朝7時台に件数だけの1通にまとめて知らせる（T-105）。
- メールは、プッシュで届けられない人に送る。本文は、お知らせの種類の短い説明だけ（決定事項3・6）。新端末のログインだけは、全員にメールで送る。
- 種別ごとに止められる。1日の上限を超えた分は送らない（決定事項4・8）。どちらもお知らせ一覧には残る。

## 前提

### コンテキストの分担
- コンテキストは `notification`（`apps/api/src/notification/{domain,application,infra}`）。
- 送るのは T-06 の outbox → Queue → consumer の流れ（`apps/api/src/jobs/`）。
  - `jobs/dispatch.ts` の `DISPATCHED_TYPES` に通知の型を足す。
  - `jobs/consumer.ts` は、イベントからお知らせを作り、受け取り手ごとに届けるメッセージを Queue に分ける（「お知らせを作って送る」）。
  - T-06 の型（`MeetupConfirmed`・`MeetupCancelled`・`MeetupLeft`）は、カレンダーの書き込みと通知の両方を呼ぶ。
    - 通知を先に呼ぶ。
    - 片方が失敗しても、もう片方は試す。どちらかが失敗していれば、最後に投げる。
    - どちらも冪等なので、再試行で両方をもう一度呼んでよい。
  - `AvailabilityCancelledByCalendar` は、invitation の自動の「今回は難しい」（T-06）と通知の両方を呼ぶ。規則は上と同じ（通知を先に、片方が失敗してももう片方は試し、最後に投げる）。
- ほかのコンテキストの表は読まない。それぞれの application の関数を通す。
  - identity：
    - `getPublicProfiles`（相手の表示名）
    - `getUserTimezone`（日付と時刻）
    - 新しく足す `getNotificationAddress(userId)`（メールアドレス。なければ null）
    - 新しく足す `hasEarlierSession(userId, sessionId)`（このセッションより前に作られたセッションがあるか。同じ時刻に作られたものも「前」に数え、迷ったら知らせる側に倒す）
    - 新しく足す `activeSessionIds(sessionIds, now)`（有効なセッションの ID だけを返す。購読に送るかの判定）
  - invitation：新しく足す次の関数（`calendarFacing.ts` と同じく、閲覧者で絞らない consumer 用の関数）。
    - `broadcastOwnerOf(broadcastId)`
    - `inviteActorOf(inviteId)`：予定を成立させた操作をした人。`decided_at` があれば送信者、なければ受信者。
    - 予定の参加者は、イベントの payload の `participantIds` を使う（関数は足さない）。
  - availability：`setSharing`。画面からは T-02 の `PATCH /friends/{friendId}` を使う。
  - identity から notification を呼ぶ：
    - ログアウトで、そのセッションの購読を消す（`deleteSubscriptionsOfSession`）。
    - 全端末ログアウトで、その人の購読をすべて消す（`deleteSubscriptionsOf`）。

### 外部とのつなぎ方
- 外部呼び出しは `AppDeps.fetch` を通す。Resend とプッシュの宛先は、テストで差し替える。E2E では、メールは送る口（`e2eMailSender`）で、プッシュは宛先で差し替える。タイムアウトは5秒。
- メールの配信は Resend（決定事項1）。
  - `POST https://api.resend.com/emails`、`Authorization: Bearer <RESEND_API_KEY>`。
  - `Idempotency-Key` にお知らせの ID を入れる。
  - 再試行で二重に送らない。
  - 公式で確かめたこと（実装PR）
    - レート制限の既定値は、1チームで1秒あたり10件。超えると 429。
    - `Idempotency-Key` は24時間有効で、256文字まで。
    - 同じキーの処理中の再送は 409 `concurrent_idempotent_requests`（再試行してよい）。同じキーで内容が違えば 409 `invalid_idempotent_request`（再試行しても通らないので、一時的でない失敗）。
  - 429 は一時的な失敗として Queue の再試行に任せるので、consumer の同時実行数（`max_concurrency`）は絞らない。
- メールを送る口は1つ（`notification/infra/mail-sender.ts`。T-60「1.」）。`application/delivery.ts` は口だけを呼び、どちらで送るかを知らない。
  - 実装は2つ：Resend（`resend.ts`）と Cloudflare Email Service（`cloudflare-email.ts`。`send_email` のバインディング `EMAIL`。T-60「2.」）。設定値 `MAIL_PROVIDER` で選ぶ（`mailSenderFor`）。
  - 結果は `sent`・`rejected`（`notification_mail_rejected` に種類と `code` を出し、`failed`）・`limited`（Cloudflare の1日の枠。`notification_mail_provider_limit` に種類だけを出す）。一時的な失敗は投げる（Queue の再試行）。
  - Cloudflare には冪等キーがなく、まれな二重送信を受け入れる（T-60「2.」）。
- Webプッシュは RFC 8030 と RFC 8292（VAPID）。
  - 中身は RFC 8291（aes128gcm）で暗号化して送る。購読の `p256dh`・`auth` の鍵を受け取り、暗号化して保存する（T-35 で「実装しない」を改めた。docs/specs/T-35-notification-visibility.md「暗号化」）。鍵のない購読には本文なしで送る。
  - 公式で確かめたこと（実装PR）
    - VAPID の `exp` は24時間以内（RFC 8292）。余裕を見て12時間にする。`sub` は `mailto:` か `https:` の連絡先。
    - 本文なしの送信は RFC 8030 で認められている（`Content-Length: 0`）。鍵のない購読（T-35 より前の登録）にだけ使う。
    - endpoint のホストは「入力」の許可リストのとおり。
- 1回の consumer の呼び出しでの外部 fetch と D1 の呼び出しの数は、Workers の上限（サブリクエストの数。公式で確かめた値は、有料プランで1回の呼び出しにつき10,000、無料プランで50）に収める。受け取り手ごとにメッセージを分けるのはこのため。

### 古い outbox の行
- T-07 を有効にした時刻より前に作られた行は、送らない（決定事項5）。本番の運用前の行（もう返事が済んだ誘い、ログインし直しの `SessionStarted` など）が、一度にまとめて届かないようにするため。
- 対象は、T-07 で新しく取り出す通知だけの型の行。
  - 型：`SessionStarted`・`FriendshipEstablished`・`DirectInvite*`・`BroadcastSent`・`BroadcastDecided`・`CalendarReauthRequired`。
  - 線は経過日数でなく、「T-07 を有効にした時刻」（vars の `NOTIFICATION_START_AT`、Unixミリ秒）で引く。
  - `created_at < NOTIFICATION_START_AT` の行を、dispatch で Queue に流さずに処理済みにする。
  - consumer も同じ線で判定する。dispatch は Queue のメッセージに outbox の行の `created_at` を載せる（載っていないメッセージでは payload の `occurredAt` で判定する）。
  - `NOTIFICATION_START_AT` が未設定・正の整数でないときは、「まだ有効にしていない」として扱う（安全な側に倒す）。
    - お知らせを作らない。dispatch は通知だけの型を流さず、処理済みにもしない（有効にしたあと、その時刻より後の行から流れる）。
    - 未設定の間は、毎分の掃除で、通知だけの型で未処理の、作ってから30日を過ぎた行を消す（ちょうど30日の行は残る。1回に1000行。インデックス `outbox_unprocessed`。処理済みの行の掃除（T-12）では消えず、誰が誰の誘いを断ったかなどが残り続けるため。docs/specs/T-17-retention.md「4.」）。
    - T-06 の型は今までどおり流す（カレンダーの処理と自動の断りは行い、お知らせだけ作らない）。
    - staging は空にしておき、T-07 を有効にするときにその時刻を入れる（人が行う）。prod は `"1"`（prod の D1 は新しく作り、古い outbox の行がないため。T-12）。
  - 経過日数（例：作成から7日）で決めると、デプロイ直前の行（この1週間の `SessionStarted` による「新しい端末でのログイン」のメールなど）がまとめて届き、逆にデプロイ後に処理が止まったときは正当なお知らせを捨ててしまうため。
  - デプロイの後に outbox の処理が長く止まっても、T-07 を有効にした後の行は捨てない（遅れて届く）。
- T-06 の型の行（`MeetupConfirmed`・`MeetupCancelled`・`MeetupLeft`・`CalendarConnected`・`AvailabilityCancelledByCalendar`）は、今までどおり常に流す。
  - これらは通知のほかに、カレンダーの書き込みや自動の「今回は難しい」も動かすので、捨てない。
  - `created_at < NOTIFICATION_START_AT` の行は、consumer でお知らせを作らないだけにする（カレンダーの処理と自動の断りは行う）。

### 実装PRで直すもの
- 要求定義書
  - ドメインイベントの表
  - 未決事項「通知の種別と頻度…」を閉じる
  - 技術選定の「メール配信（サービスは要選定）」を Resend にする
- T-01 の仕様書の「更新」の手順：再利用を検知してセッションを失効させたとき、そのセッションの購読を消す（notification の `deleteSubscriptionsOfSession`）。ログアウト・全端末ログアウトの手順にも同じく足す
- invitation-domain スキル
  - イベントの表（「通知（T-07）」の書き方）
  - 用語表に「お知らせ」を足す
- docs/design/README.md の「通知一覧」「通知設定」と、この仕様書の「お知らせ」の呼び方をそろえる。画面の文言は「お知らせ」。

## 用語
| 画面 | コード | 備考 |
| --- | --- | --- |
| お知らせ | Notification | 受け取り手1人ぶんの1件。一覧で読む |
| お知らせの設定 | NotificationPreferences | 種別ごとのオン／オフ（画面の名前は T-115 で「通知の設定」から変えた） |
| プッシュの購読 | PushSubscription | 端末（ブラウザ）とセッションごとに1つ |

## お知らせの作り方

### 種別と受け取り手
受け取り手と相手は、payload の ID と invitation の関数から決める。

| イベント | 受け取り手 | 種別（設定の単位） | お知らせの種類 | 相手（`actor`） |
| --- | --- | --- | --- | --- |
| `DirectInviteSent` | `userId`（受信者） | `invites` | `invite_received` | `actorId`（送信者） |
| `DirectInviteDeclined` | `userId`（送信者） | `invites` | `invite_declined` | `actorId`（受信者） |
| `DirectInviteCounterProposed` | `userId`（送信者） | `invites` | `invite_countered` | `actorId`（受信者） |
| `DirectInviteSkipped` | `userId`（受信者） | `invites` | `invite_skipped` | `actorId`（送信者） |
| `BroadcastSent` | `userId`（宛先ごと） | `broadcasts` | `broadcast_received` | `actorId`（募集者） |
| `BroadcastDecided` | `participantIds` から募集者を除いた人 | `broadcasts` | `broadcast_decided` | 募集者 |
| `MeetupConfirmed`（`inviteId` が null でないときだけ） | `participantIds` から成立させた人を除いた人 | `meetups` | `meetup_confirmed` | 成立させた人 |
| `MeetupCancelled` | `participantIds` から `actorId` を除いた人 | `meetups` | `meetup_cancelled` | なし |
| `MeetupLeft` | `participantIds`（残った人） | `meetups` | `meetup_left` | なし |
| `MeetupReminderDue`（会う前日・当日の知らせ。定期処理が参加者ごとに積む。T-110） | `userId`（予定が confirmed で始まる前、本人が抜けていないときだけ） | `meetups` | `meetup_reminder` | ほかの参加者が1人ならその人、2人以上なら なし |
| `FriendshipEstablished` | `userId`（友達になった2人のそれぞれに1件ずつ。payload に `quiet: true` があれば、その1件は鳴らさない。輪に入った人の側。T-38） | `friends` | `friend_added` | `friendId` |
| `AvailabilityCancelledByCalendar` | `userId` | `calendar` | `availability_cancelled`（`count` は `ranges` の数） | なし |
| `CalendarReauthRequired` | `userId` | `calendar` | `calendar_reauth` | なし |
| `SessionStarted`（`hasEarlierSession` が真のとき） | `userId` | なし（止められない） | `new_login`（`device` は `deviceSummary`） | なし |

### 受け取り手の決め方
- `actorId` を持つイベントでは、`actorId` の人（手を下した本人）には送らない。
- `BroadcastDecided` の募集者は `broadcastOwnerOf`、`MeetupConfirmed` の成立させた人は `inviteActorOf` で決める。payload は変えない。
- `MeetupConfirmed` は、募集の予定（`inviteId` が null）では送らない。`BroadcastDecided` で知らせるため（T-05）。判定はキーがあるかでなく、値が null かで行う。
- `MeetupCancelled` の `participantIds` は、取り消しの前に抜けていなかった人（T-05）。先に抜けていた人には届かない。
- `FriendshipEstablished` は2件書かれる（T-02）。リンクを出した人と開いた人の両方に1件ずつ届く。取り違えて友達になった本人が、お知らせから「見せない」にできるようにするため（T-02 の受容したリスク）。
- `SessionStarted` は、その人のセッションのうち、このセッションより前に作られたものがあるときだけ送る。
  - 失効・期限切れのセッションも数える。今はセッションの行を消す処理がないので、最初のログインかどうかがこれでわかる。
  - 掃除のタスクへの申し送り：T-01 は失効・期限切れのセッションを掃除する予定。全部消すと、長く使っていなかったアカウントへのログイン（乗っ取りを知らせたい場面）が「最初のセッション」になり、メールが出なくなる。掃除では利用者ごとに最低1行を残すか、`users` に初回ログイン済みの印を持つこと。
  - 端末は区別しない（決定事項7）。同じ端末でのログインし直しにも送る。

### お知らせの行に持つもの
- 相手の ID と対象の ID、数（自動取り消し）、端末の要約（新端末のログイン）だけを持つ。名前・ひとこと・時刻は持たない。
- 相手は、表示するときに履歴の相手のプロフィール（`getHistoryProfiles`。T-16）で読み直す。退会した相手は `withdrawn: true`（名前とアイコンは null）で返し、画面では「退会したユーザー」（「さん」を付けない）にする。相手が読めないときは、`actor` を `null` で返し、画面では名前のない文言（「誘いが届きました」など）にする。
- 対象の中身は、押した先の画面（誘いの詳細など）で、閲覧者の権限で読む。
- お知らせの `createdAt`（表示する日時）は payload の `occurredAt`。新端末のログインのメールの日時もこれ。
- 一覧の並びと既読の `upTo` の比較には、行を作った時刻（`inserted_at`）を使う。outbox → Queue を通って遅れて届いたお知らせが、一覧の下に入ったり、見られないまま既読になったりしないようにするため。

### 静かに出すもの・出さないもの
- 断り・見送り・キャンセル・抜けたは、静かな文言にする（赤を使わない）。
  - プッシュもメールも送らず、お知らせ一覧にだけ残す（`outcome = 'silent'`。T-35）。
  - 断りの理由は出さない。
  - 自動の「今回は難しい」（T-06）と手の断りは同じイベントなので、同じお知らせになる。
  - 予定から抜けた人の名前は出さない（「予定から1人抜けました」）。
- 輪のリンク（T-38）で入った人の側の「友達になりました」（`FriendshipEstablished` の payload に `quiet: true`）は、種類によらずその1件だけ鳴らさない。`draftsFor` の下書きに `quiet` を持たせ、お知らせの行を作る文で `channel = 'none'`・`outcome = 'silent'`・`delivered_at` を入れる（届ける処理は `delivered_at` があれば何もしない。マイグレーションは足さない）。もとからいた輪の人の側は今のとおり鳴らす。
- 次のものはお知らせにしない。
  - 期限切れ（T-04・T-05 のとおりイベントがない）
  - 募集に応じたこと・応じるのをやめたこと
  - 友達の解除
  - ブロック・ブロックをやめたこと・通報（T-33。相手にも、通報した本人にも、お知らせを作らない）
  - 「見せない」の切り替え

### 秘匿
通知の有無から、相手が「見せない」にしているか、募集に応じた人がいるかを推測させない。
- `BroadcastSent` は宛先全員に同じく届く。
- 応じたことは誰にも知らせない。
- 決まったことは参加者にだけ届く。参加者でない宛先には届かない（T-05 決定事項6）。
- 「見せない」の設定を理由に、イベントを足したり形を変えたりしない。自動の「今回は難しい」（T-06 決定事項15）は、見せない相手には起きず、暇がない相手と同じになる。
- 受け入れるリスク：自動の「今回は難しい」はカレンダーの確認の時刻にまとまって届くので、お知らせの時刻から自動だと推し量られる余地がある（T-06 で受け入れたものと同じ）。

## API
`api-conventions` スキルに従う。例外は「例外」の欄に書く。スキーマは `packages/shared/src/schemas/notification.ts`。

| メソッド | パス | 認証 | 入力 | 出力 | 主なエラー |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/notifications` | Bearer | query：`limit`（1〜50、既定20）、`cursor` | 200：`{ items: notificationSchema[], nextCursor }`（`inserted_at` の新しい順、同じなら `id` の降順） | 400、401 |
| GET | `/api/v1/notifications/unread-count` | Bearer | なし | 200：`{ count }`（99で止める） | 401 |
| POST | `/api/v1/notifications/read` | Bearer | JSON：`{ upTo }`（一覧で見たいちばん新しいお知らせの `id`） | 204（その行以前に作られたお知らせを既読にする） | 400、401 |
| GET | `/api/v1/me/notification-preferences` | Bearer | なし | 200：`notificationPreferencesSchema` | 401 |
| PATCH | `/api/v1/me/notification-preferences` | Bearer | JSON：`notificationPreferencesPatchSchema` | 200：`notificationPreferencesSchema` | 400、401 |
| GET | `/api/v1/push/vapid-key` | Bearer | なし | 200：`{ publicKey }`（base64url） | 401 |
| POST | `/api/v1/push/subscriptions` | Bearer（有効なセッション。`requireActiveSession`） | JSON：`{ endpoint }` | 204 | 400（許可していない宛先）、401（失効したセッションを含む） |
| DELETE | `/api/v1/push/subscriptions` | Bearer | JSON：`{ endpoint }` | 204（なくても204） | 400、401 |

### 入力
- `notificationPreferencesSchema`：`{ invites, broadcasts, meetups, friends, calendar }`（すべて boolean、strict）。行がなければすべて `true`。
- `notificationPreferencesPatchSchema`：同じ項目のうち、1つ以上（strict）。
  - パッチにある項目だけを1つの文で書く（`INSERT … ON CONFLICT DO UPDATE`）。行がなければ、パッチにない種別は `true`、`lockScreen` は `"hidden"` で作る（T-35）。今の設定を読んでから全部を書き直さない（同時に来た別の項目の部分更新を上書きしないため）。応答は書いた後の設定。
- `upTo`：閲覧者のお知らせの `id`。閲覧者のものでなければ400。`(inserted_at, id)` がその行以下のお知らせを既読にする。
- `endpoint`
  - 2048字まで。URL として解析してから、次をすべて満たすときだけ受け付ける（SSRF 対策。サーバーがこの URL に POST するため）。
    - スキームが `https`。
    - ポートの指定がない。
    - `user:pass@` の形（userinfo）がない。
    - ホストが IP アドレスでない。
    - ホスト名（小文字にしたもの）が次のどれかに一致する：`fcm.googleapis.com`、`updates.push.services.mozilla.com`、`web.push.apple.com`、`.push.apple.com` で終わるもの、`.notify.windows.com` で終わるもの。
      - 末尾一致は「`.` ＋サフィックス」で比べる。
      - 一覧は実装の最初に、各ブラウザの公式で確かめる。
  - E2E 用の偽のホストは、`createWorker` に渡す値で足す。env の値では足せないので、本番のビルドで有効にできない。

### 出力
- `notificationSchema`：`{ id, kind, actor, subjectId, count, device, startsAt, createdAt, readAt }`
  - `kind`：上の表の「お知らせの種類」。
  - `actor`：公開プロフィールか `null`。
  - `subjectId`：誘い・募集・予定・友達の ID か `null`。
  - `count`：`availability_cancelled` のときだけ数、ほかは `null`。
  - `device`：`new_login` のときだけ `deviceSummary`、ほかは `null`。
  - `startsAt`：誘い・募集・予定の種類のときだけ、対象の開始（別の時間の提案と見送りは代わりの時間）。ほかと、対象を読めないときは `null`（T-115「API」）。
- 項目は種類にかかわらず同じにし、値がない項目は `null`。

### 例外
- 既読
  - 1件ずつではなく、一覧を開いたときに `POST /notifications/read` でまとめて既読にする（未読の印を消すことだけが目的のため）。
  - `upTo` を受け取り、一覧を読んでから既読にするまでの間に届いたお知らせは既読にしない。
  - 何度送っても同じなので、`Idempotency-Key` は受け付けない。
- プッシュの購読の解除
  - 本文を持つ `DELETE` にする。購読を表すのは endpoint だけで、URL のパスに入れたくない（ログに残さない）ため。
  - なくても204（ほかの人の購読があるかを推測させない）。
- 購読の登録
  - 作るリソースを1件で取得するAPIがないので、201 と `Location` を付けず、204 にする（T-03 と同じ考え方）。
  - 何度送っても同じなので、`Idempotency-Key` は受け付けない。

## データ
マイグレーション `apps/api/migrations/0007_notification.sql`。日時はUnixミリ秒。

### `notifications`
- 列
  - `id`（UUID）、`user_id`（→ users、CASCADE）、`kind`
  - `actor_id`・`subject_id`・`count`・`device`（どれも null可）
  - `event_id`（元の outbox の行の ID）、`created_at`（`occurredAt`。表示する日時）、`inserted_at`（行を作った時刻。並びと既読に使う）、`read_at`（null可）
  - `channel`（`push`・`email`・`none`。送り先を決めたら書く）
  - `counted_push_at`・`counted_email_at`（それぞれのチャネルの1日の数に入れた日時）
  - `delivered_at`（送り終えた、または送らないと決めた日時）
  - `outcome`（`sent`・`muted`・`limited`・`no_address`・`failed`）
- 一意：`(event_id, user_id)`。同じイベントが2回届いても1件。
- インデックス：`(user_id, inserted_at, id)`（一覧）、`(user_id, read_at)`（未読数）、`(inserted_at)`（掃除）。
- 保持：作成（`inserted_at`）から30日（ちょうど30日の行は残る。T-17 で90日から変えた）。掃除は T-06 の Cron に足す。1回に消すのは1000行まで（`DELETE FROM notifications WHERE id IN (SELECT id FROM notifications WHERE inserted_at < ? LIMIT 1000)`）。上限いっぱいまで消したら `cleanup_capped`（docs/specs/T-17-retention.md「3.」「9.」）。

### `push_subscriptions`
- 列
  - `id`、`user_id`（→ users、CASCADE）、`session_id`（→ sessions、CASCADE）
  - `endpoint_hash`（SHA-256。一意）
  - `endpoint_enc`（T-06 の `encryptSecret`。鍵は `NOTIFICATION_KEYS`・`NOTIFICATION_CURRENT_KID`、AAD は `push:<user_id>`）
  - `created_at`、`last_success_at`
- 登録すると、その時点の閲覧者とセッションに結びつける。
  - 同じ endpoint がすでにあれば、別の人の行でも付け替える（同じブラウザで別の人がログインした場合）。
  - 受け入れるリスク：endpoint を知っている人は、他人の購読を自分に付け替えられる。付け替えられた人はメールに切り替わり、その端末に付け替えた人の合図が届く。endpoint はほぼ推測できない URL で、付け替えると暗号化の鍵も付け替えた人のものになり、元の人の端末では中身を復号できず、ブラウザがそのプッシュを捨てる（何も出ない。T-35）ので受け入れる。
  - 自分がすでに登録している endpoint の登録し直しは、数に入れない。
- 1人10件まで。超えたら、いちばん古い購読を消して入れ替える。
- ログアウトでは、そのセッションの購読を消す。全端末ログアウトでは、その人の購読をすべて消す。
- 更新用トークンの再利用の検知でセッションの系列を失効させるときも、そのセッションの購読を消す（T-01 の更新の処理に足す。identity から notification の `deleteSubscriptionsOfSession` を呼ぶ）。
- 届けるときは、購読の `session_id` のセッションが失効しておらず期限内のもの（`requireActiveSession` と同じ条件）だけを使う。使えない購読は、そのとき消す。盗まれて失効させたセッションや、90日で切れたセッションの端末に、合図を送り続けないため。
- 失効か期限切れのセッションの購読は、15分ごとの Cron でも消す（1回に1000行。T-01 のセッションの掃除は利用者ごとに最初のセッションの行を残すので、その行の購読は CASCADE では消えない。docs/specs/T-17-retention.md「9.」）。

### `notification_preferences`
- 列：`user_id`（PK、→ users、CASCADE）、`invites`、`broadcasts`、`meetups`、`friends`、`calendar`（0／1）、`updated_at`。

### `notification_daily_counts`
- 列：`user_id`、`day`（利用者のタイムゾーンでの `YYYY-MM-DD`）、`channel`、`count`。PK は `(user_id, day, channel)`。
- `channel` は上限の組ごとに分ける（決定事項8）。
  - `push`・`email`：誘い・募集・友達（プッシュ30件・メール10件）
  - `push_priority`・`email_priority`：予定・カレンダー（それぞれ30件）
  - `email_login`：新端末のログイン（メール5件）
- サービス全体の1日のメール数（決定事項8）も同じ表で数える。
  - `user_id` が空文字の行（`channel = 'email'`）が全体の数。`day` は UTC の日付（利用者ごとに枠が分かれないようにするため）。
  - お知らせごとに1回だけ数えるため、`user_id = 'n:<お知らせの ID>'`・`channel = 'email_claim'` の印の行がなければ全体の数を増やし、増えたときだけ同じ batch で印の行を入れる（再試行・重複の配信で二重に数えない）。上限で止まったときは印を入れないので、同時に来た重複の配信も上限で止まる（T-48）。
  - UTC の日付をまたいだ再試行では、もう一度数えることがある（1件ずつで、受け入れる）。
- 数を増やすのは、そのチャネルの `counted_push_at`・`counted_email_at` が NULL のときだけ。
  - 増やす文（「印が NULL」の `EXISTS` 付き）と、印を書く文（直前の文で数えられたとき＝`changes() = 1` のときだけ）を、同じ batch にする。
  - 上限に達して数えられなかったときは、印を付けない。再試行でも、もう一度上限で確かめる。
  - 再試行でも同じお知らせを、同じチャネルで2回数えない。同時に2回処理されたときは、印を付けた側が数え、もう一方は印を読み直して判定する。
  - プッシュからメールに切り替えたときは、メールの分を「メールで数えていなければ数える」。プッシュで数えた分は戻さない（プッシュの上限を少し早く使い切ることを受け入れる）。
- 上限の判定は、`INSERT ... ON CONFLICT DO UPDATE SET count = count + 1 WHERE count < ?` の1つの文で行う（同時に届いても超えない）。
- UTC で3日前の日付より前の行は掃除する（どのタイムゾーンの「今日」「昨日」も消さないため）。掃除のため、インデックス `(day)` を足す（docs/specs/T-12-data-growth.md）。

## 振る舞い

### お知らせを作る（イベントのメッセージ）
1. 受け取り手を決める（「お知らせの作り方」）。
2. 受け取り手ごとにお知らせを作る：`INSERT OR IGNORE INTO notifications ... SELECT ... WHERE EXISTS (SELECT 1 FROM users WHERE id = ? AND withdrawn_at IS NULL)`。退会した人（T-16）には書かず、投げ続けない。
3. 作った（またはすでにあって `delivered_at` が NULL の）お知らせごとに、`{ kind: "notification_deliver", notificationId }` を Queue に `sendBatch` する（100件ずつ）。
   - 届ける処理を受け取り手ごとに分ける。1つのメッセージでの外部呼び出しの数を抑え、1人への失敗がほかの人の再試行を使わないようにするため。
   - 受け取り手は、募集で最大101人。

### 届ける（`notification_deliver` のメッセージ）
1. お知らせを読む。`delivered_at` があれば何もしない（二重に届いた）。
   - 鳴らさない知らせ（断り・見送り・取り消し・抜けた）なら、送らずに `channel = 'none'`・`outcome = 'silent'` を書く（T-35）。
2. 種別が止められていれば、送らずに `delivered_at` と `outcome = 'muted'` を書く。`new_login` は止められない。
3. 送り先（`channel`）を決める（決定事項3）。
   - `new_login`：メールだけ。
   - ほかの種類：プッシュの購読が1つ以上あればプッシュ、なければメール。
   - プッシュの購読がある人で、夜（日本時間の22時〜7時）なら、送らずに `channel = 'none'`・`outcome = 'night'` を書く。メールにも切り替えない（T-35）。朝まで未読なら、7時台に件数だけの1通にまとめて知らせる（outbox の `MorningDigestDue`。1日の数に数えない。docs/specs/T-105-morning-digest.md）。
   - メールアドレスがない人には、メールを送らない（`outcome = 'no_address'`）。お知らせ一覧には残る。LINE でログインした人（T-32）はメールアドレスを持たないので、`new_login` はいつもこれになる（プッシュには切り替えない）。ほかの種類は、購読があればプッシュで届く。
4. 1日の上限を確かめる（決定事項4・8）。
   - 利用者ごとの上限は、上限の組ごとに数える。
     - 誘い（`invites`）・募集（`broadcasts`）・友達（`friends`）：プッシュ30件・メール10件。
     - 予定（`meetups`）・カレンダー（`calendar`）：プッシュ・メールそれぞれ30件。誘いの上限とは別に数えるので、誘いが多い日でも予定の取り消しや自動取り消しは届く。30件は悪用（2人で成立と取り消しをくり返すなど）の歯止め。
     - `new_login`：メール5件（何度もログインし直してメールを出させることへの歯止め）。
   - 超えたら送らずに `delivered_at` と `outcome = 'limited'` を書く。お知らせ一覧には残る。
   - 誘い・募集を受け取った知らせ（`invite_received`・`broadcast_received`）のメールは、きっかけの人（`notifications.actor_id`）ごとの1日の数（UTC の日付）も確かめる（docs/specs/T-48-prelaunch-holes.md「振る舞い 2.」）。
     - 1人のきっかけで1日に最大10通。超えた分は送らず `outcome = 'limited'`。お知らせ一覧とプッシュは今のまま届ける。
     - 数は `notification_daily_counts` の `channel = 'email_actor'`、`user_id` はきっかけの人。お知らせごとに1回だけ数える（全体の数と同じ `n:<id>` の印。`channel = 'email_actor_claim'`）。
     - 募集が決まった（`broadcast_decided`）・予定・カレンダー・`new_login` は数えない。
     - 数える順番は、受け取る人の数 → きっかけの人の数 → 全体の数。きっかけの人の上限で止まったら、全体の数は取らない。全体の上限で止まっても、きっかけの人の数は戻さない。
     - 当たったときは `{ event: "notification_mail_actor_limit", kind }` のログを出す（種類だけ。宛先・きっかけの人の ID は出さない）。
   - メールは、サービス全体の1日の数（vars の `MAIL_DAILY_LIMIT`、UTC の日付）も確かめる（決定事項8）。
     - メールを送る前に、全体の数を1つ増やす。組ごとに使える上限を超えていたら、送らずに `outcome = 'limited'` を書く。
     - 誘い・募集・友達は `MAIL_DAILY_LIMIT - 20` まで、予定・カレンダーは `MAIL_DAILY_LIMIT` まで。残りの20通は、予定・カレンダー・新端末のログインの分。
     - `new_login` も全体の数に数えるが、超えていても送る（安全の通知を優先する）。
     - 利用者ごとの上限（受け取る人・きっかけの人）で止まったお知らせは、全体の数に数えない。
     - 全体の上限で送らなかったときは、`{ event: "notification_mail_global_limit", kind }` のログを出す（種類だけ。宛先・利用者IDは出さない。利用者ごとの上限では出さない。T-13）。
5. 送る。
   - プッシュ
     - 使える購読（セッションが有効なもの）だけを使う。使えない購読は消す。
     - 購読ごとに、復号した endpoint をもう一度、入力と同じ規則で確かめてから `POST` する。本文は、その購読の鍵で暗号化した中身（鍵がない購読は本文なし。T-35「暗号化」）。
     - オプション：`redirect: "manual"`（3xx は失敗）。
     - ヘッダー：`TTL: 86400`、`Urgency: normal`、`Authorization: vapid t=<JWT>, k=<公開鍵>`。本文があれば `Content-Encoding: aes128gcm`・`Content-Type: application/octet-stream`、なければ `Content-Length: 0`。
     - JWT は ES256。`aud` は endpoint のオリジン、`exp` は12時間以内、`sub` は `VAPID_SUBJECT`。jose で作る。
     - 応答の扱い
       - 200・201・202：成功。`last_success_at` を書く（RFC 8030 は 201 だが、200 を返すサービスもあるため）。
       - 404・410：購読を消す。
       - 429・5xx・タイムアウト：一時的な失敗。
       - 400・401・403・413：その購読だけ一時的でない失敗とし、ログに種類と状態コード（`notification_push_rejected`）を出す。
   - 送れる購読が1つもなかったとき（すべて消えた・セッションが無効・一時的でない失敗）：同じお知らせをメールに切り替えて送る（`channel` を `email` に書き直す）。
     - メールの上限は、`counted_email_at` が NULL なら数えてから確かめる（手順4と同じ文）。超えていれば送らずに `outcome = 'limited'` を書く。
     - プッシュで数えた分（`counted_push_at`）は戻さない。
   - メール：Resend に送る（下の「メールの中身」）。
     - 429・5xx・タイムアウト・冪等キーの同時の再送：一時的な失敗。
     - 400・401・403・422（Apple の中継アドレスでドメインが未登録など）・冪等キーの内容の不一致（409 `invalid_idempotent_request`）：一時的でない失敗。
6. 終わり方
   - 送り終えたら、`delivered_at` と `outcome = 'sent'` を書く。
   - 一時的でない失敗は、`delivered_at` と `outcome = 'failed'` を書き、ログに種類と状態コードだけを出す。
   - 一時的な失敗は投げる。Queue の再試行（最大5回、間隔を広げる）に任せ、最後まで失敗したら退避キューへ送る（T-06 と同じ）。
- 受け入れること
  - 購読が複数あって途中で失敗すると、再試行で同じ端末に2回届くことがある。
  - dispatch の途中で落ちて同じメッセージが同時に2回処理されても、同じことが起きる。
  - 同じお知らせは同じ `tag`（`kokohima-<お知らせの ID>`）で1つにまとまるので受け入れる。メールは冪等キーで防ぐ。

### プッシュの購読と Service Worker
- フロント
  - 設定画面で「この端末でプッシュ通知を受け取る」を押す。
  - ブラウザの通知の許可を取る。
  - `GET /push/vapid-key` で公開鍵を取り、`pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })` で購読する。
  - `POST /push/subscriptions` に endpoint と鍵（`p256dh`・`auth`。T-35）を送る。
- アプリを開くたび（ログイン中で、通知が許可済みのとき）、`pushManager.getSubscription()` の endpoint を `POST /push/subscriptions` に送り直す（冪等）。
  - ブラウザが購読を切り替えたときも、別の人がログインしたときも、ここで追いつく。
  - Service Worker は API を呼ばないので、`pushsubscriptionchange` では何もしない。
- ログアウトするとき、フロントは `getSubscription()` の endpoint で `DELETE /push/subscriptions` を呼んでからログアウトする。呼べなくても、サーバーがセッションの購読を消す。
- 購読（`enablePush` の `pushManager.subscribe` と、`resendSubscription` の失敗）と Service Worker の登録（`registerServiceWorker`）の失敗は、画面のエラー（`push_subscribe`・`sw_register`）として受け口に送る。`ApiError` と、利用者が通知を許可しなかったことは送らない（docs/specs/T-18-client-errors.md「2.」）。
- Service Worker（`apps/web/public/sw.js`）
  - `push` で中身（`{ v: 1, id, body, path }`）の `body` を `event.waitUntil(self.registration.showNotification("ここ暇", { body, tag: "kokohima-<id>", data: { path } }))` で出す。中身がない・読めないときは `{ body: "新しいお知らせがあります", tag: "kokohima" }`（T-35「Service Worker」）。
  - `notificationclick` で、中身の `path`（お知らせ一覧の行と同じ行き先）を開く。開いている窓があれば前に出してその窓の中で移り、なければ新しい窓で開く。行き先がない・決めた形でないときはお知らせ一覧（`/notifications`）（T-104「2.」）。
  - API を呼ばない（アクセストークンはメモリだけにあり、Service Worker には渡さない）。
  - キャッシュをしない（このタスクではオフライン対応をしない）。例外：オフラインで開いたときの静的な1枚だけを、`install` でキャッシュし、画面を開く要求が通信できないときに返す（docs/specs/T-113-settings-gaps.md「2.」）。
- iOS
  - ホーム画面に追加した PWA でだけ、Webプッシュを受け取れる。そのため `manifest.webmanifest`（名前・アイコン・`display: standalone`）を足す。
  - 追加していない人には、設定画面で「ホーム画面に追加すると通知を受け取れます。追加しない場合はメールで届きます」と出し、追加の案内（`/settings/install`）へのリンク「追加の方法」を添える。`manifest.webmanifest` のアイコン・`id`・`scope` と案内の画面は docs/specs/T-25-installable-pwa.md。
- この端末に購読がなく、メールも届かない人（メールアドレスのない LINE の人など）には、「みんな」の上に「この端末には、誘いの知らせが届きません 受け取る ›」の1行を出す。押すと、ここの「フロント」と同じ処理で許可を求める（通知の仕組みがないブラウザでは `/settings/install` へ）。閉じたら30日出さない。メールが届くかは `GET /me` の `receivesEmail`（docs/specs/T-103-notify-reach-notice.md）。

### メールの中身
- 差出人は vars の `MAIL_FROM`（prod は `ここ暇 <notify@kokohima.app>`。T-12）。宛先は `getNotificationAddress`。
- HTML とテキストの両方を送る（見た目・色・互換性・エスケープは docs/specs/T-23-rich-mail.md）。
- 相手の名前・ひとこと・エリア・予定の時刻を入れない（決定事項6）。
- ログイン用のリンク（トークンつきの URL）を入れない。アプリのトップ（`APP_ORIGIN`）の URL だけを書く。
- お知らせのメール
  - 件名：「ここ暇：新しいお知らせがあります」
  - 本文：お知らせの種類の短い説明（例：「誘いが届きました」「予定が決まりました」「予定がなくなりました」）と、アプリで見られることを伝える1文（「アプリを開くと、お知らせを見られます。」。返事を急かさない。T-65）。
- 新端末のログインのメール
  - 件名：「ここ暇：新しい端末でログインがありました」
  - 本文：端末の要約（`deviceSummary`）とログインの日時（`occurredAt` を利用者のタイムゾーンで）。心当たりがなければ、アプリの「すべての端末からログアウト」を押すよう書く。
- 本文の最後に、「通知はアプリの設定で止められます（新しい端末でのログインのお知らせは止められません）」と書く。
- Apple の中継メール（`privaterelay.appleid.com`）に届けるには、送信ドメインを Apple に登録する（人が行う。T-01 の残り）。
  - 未登録のあいだは 422 などで失敗する。一時的でない失敗として、お知らせ一覧にだけ残る。

### お知らせ一覧（画面。仮）
- 最終的な見た目と画面のつながりは T-11（docs/specs/T-11-design.md）で置き換えた。下の記述は機能の決まりとして残し、置き場所が変わったものは注記する。
- 画面は `/notifications`。最終的なデザインでは、一覧をシートにすることがある。
- ナビに「お知らせ」を足し、未読があれば数を出す（赤を使わない）。T-11 で、タブから外してヘッダーの鐘にした（未読99は「99+」）。
- 一覧を開いたら、見えているいちばん新しい `id` で `POST /notifications/read` を呼ぶ。
- 1件ずつ種類に合った文言を出し、押すと対象の画面へ移る。行き先は `packages/shared` の `notificationPathOf` で決め、プッシュを押したときの行き先（T-104）と同じにする。
  - 誘い：`/invites/{id}`
  - 募集：`/broadcasts/{id}`
  - 予定：`/meetups/{id}`
  - 友達：`/friends/{id}`
  - 自動取り消し：ここ暇タブ
  - 連携の失効：`/settings/calendar`
  - 新端末のログイン：設定のアカウント（`/settings/account?from=new_login`。T-11 で友達タブから移した）。移った先で、なぜその画面に来たかと、心当たりがないときの操作を出す（T-11「画面のつながり」）
- 文言（仮）
  - 誘い：「〇〇さんから誘いが届きました」「〇〇さんは今回は難しいみたい」「〇〇さんから別の時間の提案があります」「今回は見送りになりました」
  - 募集・予定：「〇〇さんが募集しています」「〇〇さんの募集が決まりました」「〇〇さんと予定が決まりました」「予定がなくなりました」「予定から1人抜けました」
  - 友達：「〇〇さんと友達になりました」
  - 相手が退会していれば「〇〇さん」の代わりに「退会したユーザー」（「さん」を付けない。例：「退会したユーザーは今回は難しいみたい」。T-16）
- 各行の文の下に、予定の日付と届いた時刻（「12/6（日） 19:00〜 ・ 3分前」）を出し、21件め以降は「もっと見る」で読む（T-115「1.」。docs/specs/T-115-wording.md）
  - カレンダー：「カレンダーの予定と重なったここ暇を〇件取り消しました」「カレンダーの連携が切れました」
  - 新端末のログイン：「新しい端末でログインがありました（〇〇）」
  - 名前は公開プロフィールの表示名。表示名がなければ「名前未設定の友達」。
- 友達追加のお知らせ（F-08）
  - 「この人に見せない」のボタンを置く。
  - 押すと `PATCH /friends/{friendId}`（T-02）で「見せない」にし、「見せないにしました」を静かに出す。
  - 友達でなくなっていれば（404）、ボタンを消す。
- 設定（`/settings/notifications`）
  - 友達タブの「アカウント」節からリンクする（T-11：設定のトップ `/settings` からリンクする）。
  - 種別ごとのスイッチを5つ置く。
    - 押したらすぐ切り替えて見せ（楽観的更新）、PATCH は押した順に1つずつ送る（ロック画面の見え方の選択も同じ列に並ぶ。T-35）。失敗したら、その PATCH の項目だけを元に戻す（ほかのスイッチの変更は消さない）。あとに並んでいる PATCH が同じ項目を変えるときは、その項目は戻さない（新しい変更の表示を残す）。
  - この端末でプッシュ通知を受け取る・やめる。
  - 「新しい端末でのログインのお知らせは止められません」と書く。
- 初回設定の「通知の許可」の案内（docs/design/README.md の「入口・初回」）は、初回設定のタスクで作る。このタスクでは設定画面だけ。

### 設定値（Workers）
| 名前 | 種類 | 内容 |
| --- | --- | --- |
| `RESEND_API_KEY` | secret | Resend の API キー |
| `VAPID_PRIVATE_KEY` | secret | VAPID の秘密鍵（P-256、PKCS#8） |
| `NOTIFICATION_KEYS` | secret | 購読の endpoint の暗号化の鍵（kid → 32バイトの base64 の JSON。T-06 の鍵とは別） |
| `NOTIFICATION_CURRENT_KID` | vars | 暗号化に使う鍵ID |
| `VAPID_PUBLIC_KEY` | vars | VAPID の公開鍵（base64url、非圧縮の点） |
| `VAPID_SUBJECT` | vars | `mailto:` の連絡先（prod は `mailto:ops@kokohima.app`。T-12） |
| `MAIL_FROM` | vars | 差出人 |
| `MAIL_PROVIDER` | vars | メールをどちらで送るか。`"cloudflare"` なら Cloudflare Email Service、それ以外（空・未設定を含む）なら Resend。今はどの環境も `"resend"`（T-60「1.」） |
| `EMAIL` | `send_email` のバインディング | Cloudflare Email Service の送信。すべての環境にある。prod は差出人を `notify@kokohima.app` に、staging は `notify@staging.example.invalid` に絞る。ローカル・E2E は `wrangler dev` のまねで送らない（T-60「3.」） |
| `NOTIFICATION_START_AT` | vars | T-07 を有効にした時刻（Unixミリ秒）。これより前の通知だけの型の outbox の行は送らない（「古い outbox の行」）。未設定・正の整数でなければ、お知らせを作らない。prod は `1`（新しい D1 で古い行がないため。T-12）、staging は有効にするときに人が入れる（ローカル・E2E・単体テストは `1`） |
| `MAIL_DAILY_LIMIT` | vars | サービス全体の1日のメール数の上限（決定事項8）。正の整数でなければ90（Resend の無料枠の1日100通より少し下）として扱う。E2E は偽の配信なので実質なしにする |

- ローカルと E2E の鍵は、`scripts/write-e2e-dev-vars.mjs` で作る（T-06 と同じ）。
- 送信ドメインの SPF・DKIM・DMARC は、Resend の手順で DNS に設定する（人が行う）。Terraform で管理するなら、`infra-change` スキルに従って別の PR にする。

### E2E用の偽のメール・プッシュ
- E2E のエントリで、プッシュの宛先への `fetch` を偽の実装に向ける（T-06 の `e2eFetch` に足す）。メールは送る口の手前で偽の口（`e2eMailSender`）に差し替え、呼ばれるたびに主キーのない表 `e2e_mails` に1行を書く（冪等キーでまとめない。T-60「1.」）。
- 偽のプッシュのホストは、`createWorker` に渡す許可リストで足す。
- テスト用ログインの利用者には、届かない宛先（`<user>@mail.e2e.invalid`）のメールアドレスを持たせる（メールの送り先を確かめるため）。
- `/__e2e__/outbox/drain`（T-06）は、未処理の行がなくなるまで処理したあと、閲覧者宛ての届けていないお知らせも Queue を待たずに届ける。drain の中では、お知らせを届ける `notification_deliver` を Queue に流さない（E2E の consumer と同時に届けて二重にしない。T-60「1.」）。
- 送った中身（メールの宛先と件名・本文、プッシュの本文の長さ）は、E2E のエントリだけが作る表に残す。
- `/__e2e__/notifications/sent` で、閲覧者に送ったものを読めるようにする（`E2E_MODE=1` のときだけ）。
- 購読の登録は、テストから `POST /push/subscriptions` に偽の endpoint を送って行う（ブラウザの許可の画面は使わない）。
- CI の本番ビルドの検査に、新しい名前と偽のホスト名を足す。

## 認可と秘匿

### 閲覧者IDの使い方
- すべてのAPIで、閲覧者は `requireAuth` から取る。
- お知らせ・設定・購読は、`user_id = 閲覧者` の条件でだけ読み書きする。

### 他人のデータに届かないこと
- 他人のお知らせは、一覧・未読数・既読（`upTo` に他人のお知らせを渡しても400）のどれにも出ない。
- 他人の購読は消せない。同じ endpoint の付け替えは、登録した本人の行になる。
- consumer の書き込み先は、payload の ID と invitation の関数で決めた受け取り手だけ。

### 区別させない応答
- 「お知らせの作り方」の「秘匿」のとおり。
- 購読の解除は、購読がなくても204。
- 設定で止めた種別も、お知らせ一覧の形は同じ。

### 外部に渡すもの
- プッシュのサービス：VAPID の署名と、サービスが読めないように暗号化した中身（長さはいつも同じ。鍵のない購読には本文なし。T-35）。
- メールの配信サービス：
  - 宛先のメールアドレス
  - 件名
  - お知らせの種類の短い説明
  - 新端末のログインのときだけ、端末の要約とログインの日時
- ログに出すもの：お知らせの種類・送り先の種類（push・email）・結果・状態コードだけ。メールアドレス・endpoint・API キーは出さない。

## テスト計画

### 単体テスト（実装PRで必須）

#### お知らせの作り方
- [ ] 表のイベントごとに、受け取り手・種類・相手が正しい。
  - [ ] `actorId` の人には送らない。
  - [ ] `BroadcastDecided` は募集者に届かない。参加者でない宛先にも届かない。
  - [ ] 募集の `MeetupConfirmed`（`inviteId: null`）では送らない。
  - [ ] 直接の誘いの `MeetupConfirmed` は、成立させた人に届かない。
- [ ] `FriendshipEstablished` は2人の両方に1件ずつ届く。
- [ ] `MeetupLeft` は残った人にだけ届き、抜けた人には届かない。
- [ ] 予定ごと取り消した `MeetupCancelled` は、押した人と先に抜けていた人に届かない。
- [ ] `SessionStarted`
  - [ ] 最初のセッションでは送らない。2つめ以降は、メールだけで送る。
  - [ ] 止める設定と上限に関係しない。
  - [ ] 本文の日時が `occurredAt`。
- [ ] `availability_cancelled` の `count` が `ranges` の数。

#### 秘匿
- [ ] 募集に応じても、応じるのをやめても、お知らせができない。
- [ ] 「見せない」に切り替えても、どのお知らせの有無も変わらない。
- [ ] 自動の断りと手の断りで、お知らせの行と DTO が同じ。

#### 重複と再試行
- [ ] 同じイベントが2回届いても1件。
- [ ] 送る途中で落ちた行は、再試行で送り終える。1日の数は二重に増えない。
- [ ] 退会した人宛てのイベントは、書かずに終わる（投げない）。

#### 送り先と上限
- [ ] 止めた種別はプッシュもメールも送らず、一覧には残る。
- [ ] 購読があればプッシュだけ、なければメールだけ。メールアドレスがなければ送らない。
- [ ] 購読がすべて 404・410 で消えたら、同じお知らせをメールで送る。切り替えたメールはメールの上限で数えられ、メールの上限に達していれば送らない。再試行でも二重に数えない。
- [ ] 失効・期限切れのセッションの購読には送らず、その購読を消す（使える購読がなければメールに切り替える）。
- [ ] 1日の上限は、プッシュ30件・メール10件で止まる。同時に届いても超えない。日付が変われば戻る。
- [ ] 予定・カレンダーのお知らせは1日の上限に数えず、上限に達していても送る（決定事項8）。
- [ ] サービス全体の1日のメール数（`MAIL_DAILY_LIMIT`）を超えたら送らない。新端末のログインだけは送る（決定事項8）。
- [ ] 全体のメール数の段階：誘い・募集・友達は `MAIL_DAILY_LIMIT - 20`、予定・カレンダーは `MAIL_DAILY_LIMIT` で止まる。`MAIL_DAILY_LIMIT` が不正なら90。
- [ ] 利用者ごとの歯止め：新端末のログインのメールは5通、予定・カレンダーは各30件で止まる。
- [ ] 上限で数えられなかったお知らせには印を付けない。数えたあとの再試行では数えない。
- [ ] `NOTIFICATION_START_AT` が未設定・不正なら、お知らせを作らず、通知だけの型を流さず処理済みにもしない。線は outbox の行の `created_at` で引く。

#### プッシュ
- [ ] 本文がない（`Content-Length: 0`）。
- [ ] ヘッダー（`TTL`・`Authorization: vapid`）と、JWT（`aud`・`exp`・`sub`、ES256）が正しい。
- [ ] 404・410 で購読を消す。5xx・429・タイムアウトで投げる。
- [ ] 400・401・403・413 は一時的でない失敗として扱う。
- [ ] リダイレクトを追わない。

#### メール
- [ ] `Idempotency-Key` がお知らせの ID。
- [ ] 本文に相手の名前・ひとこと・ログイン用のリンクが入らない。
- [ ] 429・5xx・冪等キーの同時の再送で投げる。400・422・冪等キーの内容の不一致は一時的でない失敗として `failed` にする。

#### outbox と掃除
- [ ] 古い outbox の行（通知だけの型で `NOTIFICATION_START_AT` より前）は送らずに処理済みにする。`NOTIFICATION_START_AT` 以後の行は、作成から7日以上たっていても送る。
- [ ] T-06 の型は常に流す。`NOTIFICATION_START_AT` より前の `AvailabilityCancelledByCalendar` でも自動の断りは行い、お知らせだけ作らない。
- [ ] `AvailabilityCancelledByCalendar` で、自動の断りが失敗しても通知は届けたうえで投げる。
- [ ] カレンダーの処理が失敗しても、通知は届けたうえで投げる。
- [ ] 30日を過ぎたお知らせ（T-17 で90日から変えた。上限1000行）と、UTC で3日前の日付より前の日ごとの数を Cron で掃除する。

#### API
- [ ] 一覧の並び（`inserted_at` の新しい順）・カーソル・未読数。
- [ ] 遅れて届いたお知らせ（`occurredAt` が既読にした行より前）が、一覧の上に出て、未読のまま残る。
- [ ] 既読は `upTo` 以前だけ。他人の `upTo` は400。
- [ ] 他人のお知らせが出ない。
- [ ] 設定の取得・部分更新（行がないときは全部 `true`）。strict でない本文は400。

#### 購読
- [ ] 許可したホストだけ受け付ける。次は400：http、ほかのホスト、似たホスト（`evil-push.apple.com.attacker`・`push.apple.com.evil`）、IP アドレス、ポートの指定、userinfo、長すぎる URL。
- [ ] 上限を超えたら、いちばん古い購読と入れ替える。自分の再登録は数えない。
- [ ] 解除は、購読がなくても204。
- [ ] 同じ endpoint を別の人が登録すると、付け替える。
- [ ] 他人の購読を消せない。
- [ ] ログアウトでそのセッションの購読が、全端末ログアウトで全部が消える。再利用の検知で失効させたセッションの購読も消える。

#### ログ
- [ ] メールアドレス・endpoint・API キー・相手の名前が出ない。

#### Web
- [ ] お知らせ一覧の文言。断り・キャンセルは静かな表示。
- [ ] 未読の数。開いたら `upTo` で既読にする。
- [ ] 友達追加のお知らせの「この人に見せない」。
- [ ] 設定のスイッチ。
- [ ] アプリを開いたときの購読の送り直しと、ログアウトの前の解除。
- [ ] Service Worker：`push` で決まった文言を `waitUntil` で出し、`notificationclick` で `/notifications` を開く（T-104 で、中身の行き先を開く形に改めた）。

### E2Eテスト（対象にする利用者の流れ）
- [ ] 誘いのお知らせ（メール）
  - A が B を誘う。
  - B のナビに未読が出て、お知らせ一覧に「A さんから誘いが届きました」が出る。押すと誘いの詳細が開く。
  - B はプッシュの購読がないので、偽のメールが1通届いている。
- [ ] 誘いのお知らせ（プッシュ）
  - C が偽の endpoint を登録する。A が C を誘う。
  - 偽のプッシュが本文なしで1件記録され、メールは届かない。
- [ ] 友達追加と「見せない」
  - A のリンクで B が友達になる。
  - A のお知らせ一覧の「この人に見せない」を押す。
  - B の「みんな」に A のここ暇が出ない。
- [ ] 種別を止める
  - B が設定で「誘い」を止める。A が誘う。
  - お知らせ一覧には出るが、偽のメールは届かない。
- [ ] 新端末のログイン
  - B がもう一度ログインする（2つめのセッション）。
  - 新しい端末でのログインの偽のメールが届く。

## スコープ外
- 通知の文言とデザインの最終版（デザインのタスク）。
- 初回設定の「通知の許可」の案内（初回設定のタスク）。
- 週次通知（Phase 2）。
- ネイティブアプリのプッシュ。
- メールの開封・クリックの計測、`List-Unsubscribe`。
- オフライン対応（Service Worker のキャッシュ）。
- 送信ドメインの DNS の設定そのもの（人が行う）。
- 退会は T-16（本人のお知らせ・購読・設定・日ごとの数は退会の batch で消す）。
- 通知の時間帯を本人が指定すること（夜のプッシュを鳴らさない決まりは T-35）。
- 同じ日の自動取り消しのお知らせを1件にまとめ直すこと。1回の確認ぶんはすでに1件。

## 決定事項（仕様書PRのレビューで合意）
1〜4 は、仕様書を書く前に利用者に確かめた。5〜7 は提案として書き、仕様書PR（pryusei/kokohima-app#36）のレビューで合意した（5 は線の引き方を変えて合意）。

1. メールの配信は Resend を使う。
2. Webプッシュには中身を載せず、アプリのお知らせ一覧で読む。プッシュのサービスに、相手の名前や誘いの内容を渡さない。
   - T-35 で改めた：中身は RFC 8291 で暗号化して載せる（サービスは読めない）。種類だけが初期値で、本人が選んだときだけ相手の名前と日時を入れる（docs/specs/T-35-notification-visibility.md 決めたこと1〜5）。
3. メールは、プッシュの購読がない人に送る。購読がすべて使えなくなったときも、メールに切り替える。新端末のログインだけは、全員にメールで送る。
4. 種別（誘い・募集・予定・友達・カレンダー）ごとに止められる。
   - 1日の上限はプッシュ30件・メール10件。超えた分はお知らせ一覧だけに残す。
   - 新端末のログインは止められず、この上限には数えない（決定事項8で、別に1日5通の歯止めを持つ）。
5. 通知だけの型の outbox の行のうち、T-07 を有効にした時刻（`NOTIFICATION_START_AT`）より前に作られたものは送らない。経過日数では決めない。
6. メールの本文には、お知らせの種類の短い説明だけを書く。相手の名前・ひとこと・エリア・予定の時刻は入れない。新端末のログインは、端末の要約とログインの日時を入れる。
7. 新端末のログインは、端末を区別せず「その人の2つめ以降のセッション」で判定する。
8. 1日の上限の組と、サービス全体のメール数（実装PRで利用者に確かめた。pryusei/kokohima-app#48。レビューの指摘を受けて段階と歯止めを足した）。
   - 1日の上限（プッシュ30件・メール10件）に数えるのは、誘い・募集・友達のお知らせだけ。
   - 予定・カレンダーのお知らせは、その上限とは別に、プッシュ・メールそれぞれ1日30件まで（悪用の歯止め）。
   - 新端末のログインのメールは、1日5件まで（何度もログインし直してメールを出させることへの歯止め）。
   - サービス全体の1日のメール数に上限（`MAIL_DAILY_LIMIT`、既定90）を持ち、段階をつける。誘い・募集・友達は `MAIL_DAILY_LIMIT - 20` まで、予定・カレンダーは `MAIL_DAILY_LIMIT` まで。新端末のログインは超えていても送る。
   - 超えた分は送らず、お知らせ一覧だけに残す。

## 変更履歴
| 日付 | 変更内容 | 理由 |
| --- | --- | --- |
| 2026-11-14 | 初版 | |
| 2026-11-14 | 古い outbox の行の線を「T-07 を有効にした時刻」にする、並びと既読に `inserted_at` を使う、1日の数をチャネルごとに記録する、失効・期限切れのセッションの購読に送らない、endpoint の付け替えのリスクを受け入れる。決定事項5〜7を合意し、合意済みにした | 仕様書PRのレビュー |
| 2026-11-14 | レビューの提案に合わせ、線引きの時刻を vars の `NOTIFICATION_START_AT` にした（設定の表はやめた）。切り替えたメールがメールの上限に達していれば送らない。一覧の同じ時刻の並びを `id` の降順にした。T-01 の仕様書の更新を「実装PRで直すもの」に足した | 仕様書PRのレビュー（提案） |
| 2026-11-14 | `AvailabilityCancelledByCalendar` を「通知だけの型」から外し、常に流す（自動の断りを捨てない）。セッションの掃除への申し送り、退会した相手の表示を足した | 全体の点検 |
| 2026-11-15 | 実装した。決定事項8（1日の上限の対象を誘い・募集・友達に絞る、サービス全体の1日のメール数の上限 `MAIL_DAILY_LIMIT`）を足した。Resend・Web Push・Workers の上限を公式で確かめた結果を書いた。冪等キーの内容の不一致を一時的でない失敗にした。E2E のテスト用ログインにメールアドレスを持たせ、drain でお知らせも届けるようにした | 実装PR（pryusei/kokohima-app#48 の回答） |
| 2026-11-15 | レビューの指摘に合わせた：決定事項8に予定・カレンダー（各30件）と新端末のログイン（5件）の歯止め、全体のメール数の段階（誘い・募集・友達は `MAIL_DAILY_LIMIT - 20`）を足した。全体の数の日付を UTC に、上限で数えられなかったお知らせには印を付けない。`NOTIFICATION_START_AT` の未設定は送らない側に倒し、consumer も outbox の行の時刻で判定する。プッシュの 200 を成功に、購読の登録は有効なセッションだけ、`activeSessionIds` を足し `meetupParticipantsOf` をやめた。日ごとの数の掃除を UTC の3日前より前にした | 実装PRのレビュー（セキュリティ・仕様） |
| 2026-11-15 | 「秘匿」の「見せない」の設定の書き方を、T-06 決定事項15（見せない相手には自動の断りが起きない）に合わせた | pryusei/kokohima-app#53 |
| 2026-11-21 | 画面の最終デザイン（T-11）に合わせ、画面の節に注記を足し、置き場所が変わった画面（お知らせ・設定・ログアウト・プリセット・招待リンクの発行など）を直した | T-11 実装PR |
| 2026-11-21 | `notification_daily_counts` の掃除のためのインデックス `(day)` を書いた | T-12 の実装PR（docs/specs/T-12-data-growth.md） |
| 2026-11-21 | 全体のメール数の上限で送らなかったときのログ `notification_mail_global_limit` を書いた | T-13 の実装PR（docs/specs/T-13-monitoring.md） |
| 2026-11-23 | メールを HTML とテキストの両方にした（「テキストだけ」をやめた）。送る内容・条件・上限は変えない | T-23 実装PR（docs/specs/T-23-rich-mail.md） |
| 2026-11-23 | お知らせの保持を30日にし掃除に上限を付けた。`NOTIFICATION_START_AT` が未設定の間の通知だけの型の行の掃除と、使えないセッションの購読の15分ごとの掃除を足した | T-17 実装PR（docs/specs/T-17-retention.md） |
| 2026-11-23 | 新端末のログインのお知らせの行き先に `?from=new_login` を付け、移った先で説明を出すことにした（詳しくは T-11） | 利用者の報告（お知らせを押すと、理由がわからないままアカウントの設定に移る） |
| 2026-11-24 | お知らせにしないものに、ブロック・ブロックをやめたこと・通報を足した | T-33 実装PR（docs/specs/T-33-block-report.md） |
| 2026-11-24 | プッシュの中身を RFC 8291 で暗号化して送る（決定事項2と「実装しない」を改めた）、購読の鍵、Service Worker の文、断り・見送り・取り消し・抜けたはプッシュもメールも送らない、夜のプッシュを鳴らさない | T-35 実装PR（docs/specs/T-35-notification-visibility.md） |
| 2026-11-24 | メールアドレスがない人（LINE でログインした人）の扱いを書いた。送り先の決め方は変えない | T-32 実装PR（docs/specs/T-32-line-login.md 決めたこと6） |
| 2026-11-28 | メールを送る口を1つにし、Resend と Cloudflare Email Service を `MAIL_PROVIDER` で選ぶようにした（どの環境も Resend のまま）。`notification_mail_rejected` は `status` でなく `code` を出す。E2E の偽のメールは送る口で差し替える | T-60 実装PR①（docs/specs/T-60-cloudflare-email.md） |
| 2026-11-28 | 「外部とのつなぎ方」で、Resend の項目（再試行で二重に送らない・公式で確かめたこと・429）と送る口の項目を分け、Cloudflare はまれな二重送信を受け入れると書いた。E2E のメールは送る口で差し替えると書いた。E2E の drain は `notification_deliver` を Queue に流さない | T-60 実装PR①のレビュー（PR #237） |
| 2026-11-28 | 設定の部分更新を、パッチにある項目だけを1つの文で書くと明記した。設定画面の PATCH を順に送り、失敗時はその項目だけを戻し、あとに並んだ PATCH が変える項目は戻さないと書いた（T-35 の `lockScreen` も同じ扱い） | pryusei/kokohima-app#116（同時の部分更新で変更が失われる） |
| 2026-11-29 | 「プッシュの購読と Service Worker」に、購読と登録の失敗を画面のエラーとして送ることを足した | T-18 実装PR（docs/specs/T-18-client-errors.md） |
| 2026-11-29 | 誘い・募集・友達の組のメールに、きっかけの人ごとの1日10通の上限を足した（数える順番・印・ログ `notification_mail_actor_limit`） | T-48 実装PR（docs/specs/T-48-prelaunch-holes.md） |
| 2026-11-29 | お知らせ一覧とメールの `meetup_confirmed` を「予定が決まりました」に、メールの促す1文を返事を急かさない文にした | T-65 実装PR（docs/specs/T-65-review-small-fixes.md「1.」「7.」） |
| 2026-11-29 | `FriendshipEstablished` の `quiet`（輪に入った人の側は鳴らさない。下書きの `quiet` と、行を作るときに届け終えた印を入れること）を足した | T-38 実装PR（docs/specs/T-38-ring-link.md） |
| 2026-12-02 | 全体のメールの数の印を、数えられたときだけ入れる形にした（上限で止まったときに印を消す形をやめた） | T-48 実装PR（docs/specs/T-48-prelaunch-holes.md「2.」） |
| 2026-12-05 | プッシュの中身に行き先（`path`）を足し、押すとお知らせ一覧ではなく対象の画面を、開いている窓の中で開くようにした。一覧の行き先を `packages/shared` の `notificationPathOf` に移した | T-104 実装PR（docs/specs/T-104-push-open-target.md） |
| 2026-12-05 | 「プッシュの購読と Service Worker」に、購読がなくメールも届かない人へ「みんな」に出す1行（T-103）を足した | T-103 実装PR（docs/specs/T-103-notify-reach-notice.md） |
| 2026-12-05 | 夜に鳴らさなかったお知らせのうち朝まで未読の分を、朝7時台に件数だけ1通にまとめて知らせる（`MorningDigestDue`）と書いた | T-105 実装PR（docs/specs/T-105-morning-digest.md） |
| 2026-12-05 | Service Worker の「キャッシュをしない」に、オフラインで開いたときの1枚の例外（T-113）を書いた | T-113 実装PR（docs/specs/T-113-settings-gaps.md「2.」） |
| 2026-12-05 | 種別と受け取り手の表に、会う前日・当日の知らせ（`MeetupReminderDue` → `meetup_reminder`）を足した | T-110 実装PR（docs/specs/T-110-meetup-reminder.md） |
| 2026-12-05 | 一覧の項目に `startsAt`（予定の日付）を足し、行の日時と「もっと見る」を書いた。設定の画面の名前を「お知らせの設定」にした | T-115 実装PR（docs/specs/T-115-wording.md「1.」「3.」） |
