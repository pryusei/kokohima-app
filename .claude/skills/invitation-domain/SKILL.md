---
name: invitation-domain
description: 誘い（DirectInvite）と募集（Broadcast）の用語・状態遷移・不変条件。invitation/availability配下のコード、誘い関連のAPIやUIを変更するときに読む
---
# 誘いのドメイン

## 用語（画面の言葉 → コードの名前）
| 画面 | コード | 意味 |
| --- | --- | --- |
| ここ暇 | Availability | 「誘っていい」という許可。保存は常に時刻の範囲 |
| 時間帯プリセット | Preset | 3つの時間帯（1・2・3行め＝`presetNameSchema` の day／evening／night）。入力のショートカットで、境界と名前はユーザーごと |
| 時間帯の名前 | PresetLabel | 各行の名前。決まった10個（昼 `day`・夕方 `evening`・夜 `night`・昼休み `lunch_break`・3限のあと `after_3rd_period`・4限のあと `after_4th_period`・5限のあと `after_5th_period`・放課後 `after_school`・部活のあと `after_club`・バイトのあと `after_part_time_job`）から選ぶ。枠とくり返しには作ったときの名前を `presetLabel` で返す（`label` は昼・夕方・夜のときだけ。docs/specs/T-41-student-presets.md） |
| 組（高校・大学・はじめの時間帯） | PRESET_GROUPS | 3行の名前と時刻をまとめて入れ替える設定の画面のボタン。保存しない（T-41） |
| くり返し | RecurrenceRule | 毎週の基本暇。ルール＋例外の2層 |
| 今ひま | FreeNow | 1回押すと今（15分で切り上げ）から3時間のここ暇を作る（`freeNow`。手動の枠の1つ。友達には作り方を返さない。docs/specs/T-40-ima-hima.md） |
| 誘い（個別） | DirectInvite | 枠と重なれば kind=asobo（あそぼ）、重ならなければ kind=kokodou（ここどう？） |
| 募集 | Broadcast | 複数人への「暇な人いる？」 |
| リンクで誘う／誘いのリンク | LinkInvite | まだ友達でない1人への「ここどう？」。1人だけが使えるリンクで送る（docs/specs/T-37-invite-from-invitation.md） |
| （返事） | LinkInviteClaim | リンクを使い切って、送り手と友達になり、返事つきの誘い（DirectInvite）を作ること |
| 行く／今回は難しい／別の時間なら | Accept / Decline / CounterProposal | 返答は3種のみ。別の時間の状態（counter_proposed）は、送った側に「別の時間が届いています」、返した側に「別の時間を返しました」（docs/specs/T-67-first-time-copy.md） |
| 決める／見送る（別の時間なら） | Decide（accept）/ Skip | 「別の時間なら」で返ってきた時間への送信者の決定（docs/specs/T-04-direct-invite.md） |
| 決める | Decide | 募集の締め |
| 応じる／応じるのをやめる | Respond / Withdraw | 募集の宛先の人の操作。断る操作はない |
| 締め切り（「決めるなら 12/6（日） 16:00 まで」「募集は … まで」） | expiresAt（募集の） | 募集の期限。閲覧者から見て open のときだけ、募集の詳細とカードに出す（docs/specs/T-108-broadcast-deadline.md） |
| 締め切りました | （画面の状態 closed） | 宛先の人に、決まったか期限切れかを区別させずに出す |
| 決まった（決まった予定） | Meetup | 会うことが決まった予定 |
| やっぱり難しい | MeetupCancel ／ MeetupLeave | 成立後の定型キャンセル。募集の予定では押した人だけが抜ける（MeetupLeave） |
| お知らせ | Notification | アプリの中で読む通知の1件（notification コンテキスト。docs/specs/T-07-notification.md）。メールは種類だけ、プッシュは種類（本人が選んだときは相手の名前と日時も。docs/specs/T-35-notification-visibility.md）を伝える |
| ロック画面に出す中身 | lockScreen（hidden／detailed） | 「出さない」（初期値。種類だけ）／「名前と日時を出す」。どちらでもひとこと・エリア・リンクは出さない（T-35） |
| 鳴らさない知らせ | SILENT_KINDS | 断り・見送り・予定の取り消し・抜けた。プッシュもメールも送らず、お知らせ一覧にだけ残す（T-35）。種類によらず1件だけ鳴らさないもの（グループに入った人の側の「友達になりました」）は、下書きの `quiet` で表す（T-38） |
| リンクのプレビュー | LinkPreview | 誘い・募集・行きたいに添えたリンクの OGP のカード（link-preview コンテキスト。docs/specs/T-08-link-preview.md）。取れるまでと取れなかったときはドメインだけ |
| 見せる／見せない | SharingPolicy | 自分のここ暇を友達ごとに見せるか（初期値：見せる） |
| 行きたい | Wish | 行きたい店やしたいことを、日時を決めずに置いておくもの（wish コンテキスト。docs/specs/T-22-wishlist.md）。状態の遷移はない |
| 見せない相手（行きたいの） | WishExclusion | その行きたいを見せない友達。行きたいごとに選ぶ。SharingPolicy とは別 |
| ここ暇って？（見本） | GuestSample | ログインの前の受け口（ゲストページ）に出す、作り物のデータの画面の見本。本物のデータを使わず、API を呼ばない（docs/specs/T-80-guest-preview.md「6.」） |
| 問い合わせ | ContactMessage | 設定から運営に送る問い合わせ（contact コンテキスト。docs/specs/T-24-contact.md）。Slack の非公開のチャンネルに届く |
| 受付番号 | receiptId | 問い合わせの outbox の id。T-13 の問い合わせ番号（requestId）とは別 |
| グループ | Ring | グループのリンクで入った人の集まり。作った人を含めて10人まで。作った人がなくすか退会するまで残る（作った人しかいないグループは、リンクの期限から30日で消える）（social。docs/specs/T-38-ring-link.md・T-68-ring-group.md）。画面の言葉は T-68 で「輪」から「グループ」にした（コードの名前は Ring のまま） |
| グループのリンク | RingLink（`rings.token_hash`） | グループに入るためのリンク（`/group#t=`。前に作った `/ring#t=` も開ける）。いつも1本。LINE グループなどに貼る |
| グループに入る | RingJoin | 作った人と、選んだグループの人と友達になること |
| このグループの人と友達になる | connectWithMembers | 入るときの選択（既定はオン）。オフなら作った人とだけ友達 |
| グループから外す | RingMemberRemoval | 作った人の操作。そのグループでできた、その人との友達もなくなる。誰にも知らせない |
| グループから抜ける | RingLeave | 入った人の操作。友達はそのまま。あとから入る人と友達にならなくなる。行は30日で消える |
| リンクを止める | RingRevoke | 作った人の操作。もう誰も入れない |
| 新しいリンクを作る | RingLinkRenewal | 作った人の操作。前のリンクは使えなくなる（T-68） |
| グループをなくす | RingDelete | 作った人の操作。グループでできた友達は残る。誰にも知らせない（T-68） |
| グループの名前を変える | RingRename | 作った人の操作。誰にも知らせない（T-68） |
| グループの中の解除の記録 | RingUnfriendRecord（`ring_unfriended_pairs`） | 同じグループにいる2人が解除・ブロックした組。そのグループでは2人はもう友達にならない（作った人との記録がある人は、そのグループに入れない）。どちらがしたかは持たない（docs/specs/T-89-ring-rejoin-session.md） |
| ブロック | Block | 相手を切る。友達の解除と同じことをし、ブロックの間はどちらの向きの招待リンクでも友達にならない（social。docs/specs/T-33-block-report.md）。相手には知らせない |
| 通報 | Report | 運営に知らせる（contact。outbox の型は UserReported）。問い合わせと同じ Slack に届く。相手には知らせない |
| 「…」のシート | PersonActions | 相手への操作（見せる／見せない → 友達を解除 → ブロック → 通報）。友達の詳細・届いた誘い・届いた募集から開く |
| 退会したユーザー | （プロフィールの withdrawn） | 履歴の相手が退会した人。「名前未設定の友達」と区別し、「さん」を付けない（docs/specs/T-16-withdrawal.md） |

## DirectInvite の状態
pending →（Accept）confirmed → cancelled（やっぱり難しい）
pending →（CounterProposal）counter_proposed →（送信者が決める）confirmed ／（見送る）skipped ／（決めないまま代わりの時間の開始）expired
pending →（Decline、またはここ暇の自動取り消し）declined
pending →（期限）expired
pending（退会した人が送信者）→（退会による打ち切り：期限を今にする。通知なし）expired
counter_proposed →（代わりの時間の開始前に、送信者が退会）skipped（通知なし。受信者が退会したものは触らず、期限で expired）

- `expired` は保存せず、読むときに決める（期限と代わりの時間の開始で判定する）

不変条件：
- 送れるのは友達だけ。自分には送れない
- 期限後は返答できない
- 断りの理由は保存しない・送らない
- 1日の送信は誘い・募集・誘いのリンクあわせて20件まで（誘いのリンクの返事でできた誘いは数えない。T-37）

## LinkInvite の状態（docs/specs/T-37-invite-from-invitation.md）
返事待ち（claimed_at・revoked_at が NULL で期限前）→（最初の1人の返事）使い切り：送り手と友達になり、返事を当てた DirectInvite（kind=kokodou）ができる
返事待ち →（送り手が無効にする・全端末ログアウト）無効化
返事待ち →（期限：返事の期限と同じで最長7日）期限切れ（保存しない。静かに消える）
- 使い切り・無効化・期限切れ・送り手の退会・ブロックは、開いても返事しても同じ404（区別させない）

不変条件：
- 最初に返事した1人だけが使える。どの返事（行く／今回は難しい／この時間なら）でも友達になる
- 開く（lookup）は何も書かない。開いたこと・何人が開いたかを送り手に返さない
- ログインの前に見せるのは、送り手の表示名とアイコン・日時だけ（エリア・ひとこと・リンクはログインのあと）
- 返事でできる誘いの受け手は、いつも閲覧者。誘いはそのあと今の DirectInvite とまったく同じに扱う
- 作ったときに送信の上限（誘い・募集とあわせて24時間に20件）に数え、返事でできた誘い（from_link = 1）は二重に数えない。返事待ちのリンクは同時に5本まで
- 返事が来た・無効にしたら中身（エリア・ひとこと・リンク）を消す

## Broadcast の状態
open →（Decide、応答者1人以上・募集者のみ）decided
open →（期限）expired（保存しない。誰にも通知しない。再募集できる）
open →（募集者が退会：退会による打ち切りで期限を今にする。通知なし）expired
decided →（募集者が退会：期限前なら、同じく期限を今にする。status は decided のまま。通知なし。参加者でない宛先の人には、決まっていない募集と同じく closed。T-16 決定事項11）

閲覧者ごとの状態（docs/specs/T-05-broadcast.md「状態」）：
- 募集者：open ／ expired ／ decided
- 予定の参加者（決めた時点で応じていた人）：decided
- 参加者でない宛先の人：期限前は open（決めた後も）、期限後は closed（決まった募集も期限切れの募集も同じ）

不変条件：
- IMPORTANT: decided になるまで、応答者の名前を誰にも返さない（募集者本人にも）。返すのは人数だけ
- IMPORTANT: 参加者でない宛先の人には、決まったかどうか・応じた人がいるかを伝えない（応答の形・値・エラーをそろえる）
- 宛先は2〜100人（1人だと人数で応じたかがわかる）
- 募集の予定の「やっぱり難しい」は押した人だけが抜ける（MeetupLeft）。募集者が抜けるか残り1人以下で予定ごと取り消す（MeetupCancelled）
- 決める前に応じた人が退会しても、応じた人数は変えない。「決める」で退会した人を参加者から外す（応じたのが退会した人だけなら409。T-16）
- 予定の参加者は決定後に応答を変えられない。期限後は誰も応答できない（参加者でない宛先の人は、期限までは決定後も応じられる。決定事項6）

## ドメインイベント
| イベント | 受け取る側 |
| --- | --- |
| DirectInviteSent | 受信者に通知（T-07）。誘いのリンクの返事でできた誘いでは書かない（受け手は今その画面にいる。T-37） |
| DirectInviteDeclined・DirectInviteCounterProposed | 送信者に通知（T-07。断りはお知らせ一覧にだけ残し、鳴らさない。T-35） |
| DirectInviteSkipped | 受信者に通知（T-07。鳴らさない。T-35） |
| AvailabilityCancelledByCalendar | 取り消しの前に作られた pending の誘いのうち、送信者が受信者のここ暇を取り消しの時点からずっと見られたものだけを、手で断ったときと同じ遷移で declined にする（T-06 決定事項15。判定は availability の `viewersWhoCanSee`）。本人に通知（T-07） |
| （誘いのリンクの作成） | outbox に何も書かない（受け手はまだいない。リンクのプレビューも取らない）。返事で、ふつうの返事と同じイベント（MeetupConfirmed・DirectInviteDeclined・DirectInviteCounterProposed）と FriendshipEstablished 2件（まだ友達でないときだけ）、リンクがあれば LinkAttached を、使い切りと同じ batch で書く（T-37） |
| MeetupConfirmed | 直接の誘いの成立は、成立させた人でない方に通知（T-07。募集の成立は BroadcastDecided で通知する）。カレンダーには書かない（本人が「カレンダーに追加」で入れる。T-59） |
| BroadcastSent | 宛先ごとに通知（T-07） |
| LinkAttached | リンク付きの誘い・募集・行きたい（T-22）を作ったときに、作成と同じ batch で書く。link-preview がページを取得して保存する（T-08。payload は ID だけ。送信が拒否されたら書かない） |
| BroadcastDecided | Meetup作成、募集者を除く参加者に名前を開示して通知（T-07。同時に MeetupConfirmed も書く） |
| （期限切れ） | 保存せず読むときに決める。通知しないのでイベントは作らない |
| MeetupLeft | 募集の予定から1人が抜けた。前に「ここ暇」カレンダーに書いた予定を、抜けた人のカレンダーから消す（T-59。残りの人のタイトルは直さない）。残った参加者に通知（T-07。鳴らさない。T-35） |
| MeetupCancelled | 前に「ここ暇」カレンダーに書いた予定を削除（T-59）、押した人を除く参加者に定型文で通知（T-07。鳴らさない。T-35） |
| MeetupReminderDue | 会う前日・当日の知らせ（T-110）。毎分の定期処理が、知らせる時刻（夜の予定は当日9時、朝・昼は前の日20時）を過ぎた confirmed の予定の、抜けていない参加者ごとに書く。予定の印（`reminder_handled_at`）で1つの予定に1回だけ。取り消した・抜けた予定には作らない（T-07） |
| UserWithdrew | 退会の後始末（T-16）。これからの予定は本人の「やっぱり難しい」、受けた pending は「今回は難しい」、送った pending と期限前の募集（open・decided）は退会による打ち切り、送った counter_proposed は skipped、書いた内容を消す。相手への知らせは MeetupCancelled・MeetupLeft・DirectInviteDeclined で行う |
| ContactMessageSubmitted | 問い合わせを受け付けた。Slack の問い合わせのチャンネルに届ける（T-24。Queue のメッセージは受付番号だけ） |
| UserReported | 通報を受け付けた。同じ Slack のチャンネルに届ける（T-33。Queue のメッセージは受付番号だけ。通報された人には何も送らない） |
