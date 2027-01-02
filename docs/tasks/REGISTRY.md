# タスク番号の台帳

タスクID（`T-xx`）は、この台帳で取る。T-12・T-26・T-28・T-30 で、別々の作業が同じ番号を使ってしまったため（pryusei/kokohima-app#198）。

## 番号の取り方
1. 下の「使っている番号」の一番大きい番号の次を、**次に使える番号**として取る（今は **T-100**。T-93〜T-97 は #364〜#368 の PR、T-99 は #370 の PR が使う。T-69〜T-71 は開いている仕様書PRが使っている）。
2. 仕様書やタスク票を書く前に、この表に1行足す PR を出すか、仕様書PRの最初のコミットで行を足す。どちらでも、**main に先に入った方がその番号を持つ**。
3. 取った PR がマージされる前に main で同じ番号が使われたら、取り直す（番号を変えて、表の行も直す）。
4. 欠番は詰めない。やめたタスクも行を残し、状態を「やめた」にする。
5. issue だけで番号を予約してもよい（状態「予約」）。予約は issue のタイトルに番号を書く。

## 使っている番号

状態：済み＝実装まで main に入った／仕様書＝仕様書だけ main に入った／作業中＝PR が開いている／予約＝issue だけ／保留／やめた

| ID | 名前 | 状態 | 仕様書・タスク票 | issue・PR |
| --- | --- | --- | --- | --- |
| T-00 | IaC の技術検証 | 済み | docs/tasks/T-00-iac-spike.md | |
| T-01 | 認証 | 済み | docs/specs/T-01-auth.md | |
| T-02 | 友達と招待リンク | 済み | docs/specs/T-02-friends.md | |
| T-03 | ここ暇 | 済み | docs/specs/T-03-availability.md | |
| T-04 | 個別の誘い | 済み | docs/specs/T-04-direct-invite.md | |
| T-05 | 募集 | 済み | docs/specs/T-05-broadcast.md | |
| T-06 | カレンダー連携（Google）と .ics | 済み | docs/specs/T-06-calendar.md | |
| T-07 | 通知 | 済み | docs/specs/T-07-notification.md | |
| T-08 | リンクのプレビュー（OGP） | 済み | docs/specs/T-08-link-preview.md | |
| T-09 | Apple カレンダー連携（CalDAV） | 保留 | docs/tasks/T-09-apple-caldav.md | |
| T-10 | 冪等キー・キャッシュ・回数の上限 | 済み | docs/specs/T-10-idempotency-cache-ratelimit.md | |
| T-11 | 画面の最終デザイン | 済み | docs/specs/T-11-design.md | |
| T-12 | データの増加への備え | 済み | docs/specs/T-12-data-growth.md | **重複**（下の「重なり」） |
| T-12 | Web としての最初のリリースの準備 | 済み | docs/specs/T-12-release.md | **重複**（下の「重なり」） |
| T-13 | 監視とアラート | 済み | docs/specs/T-13-monitoring.md | |
| T-14 | 「みんな」の空きの回数の上限 | 済み | docs/specs/T-14-friend-availabilities-ratelimit.md | |
| T-15 | 初回設定 | 一部は T-31 へ移った | docs/specs/T-15-onboarding.md | |
| T-16 | 退会 | 済み | docs/specs/T-16-withdrawal.md | |
| T-17 | 古いデータの掃除と保持期間 | 済み | docs/specs/T-17-retention.md | |
| T-18 | 画面（PWA）のエラーの収集 | 仕様書 | docs/specs/T-18-client-errors.md | |
| T-19 | プライバシー ポリシーと利用規約 | 済み | docs/specs/T-19-privacy-terms.md | |
| T-20 | PC で見るための画面の配置 | 済み | docs/specs/T-20-desktop-layout.md | |
| T-21 | iPhone の Safari で E2E | 済み | docs/specs/T-21-webkit-e2e.md | |
| T-22 | 行きたいリスト | 済み | docs/specs/T-22-wishlist.md | |
| T-23 | リッチな HTML メール | 済み | docs/specs/T-23-rich-mail.md | |
| T-24 | 問い合わせのフォーム | 済み | docs/specs/T-24-contact.md | |
| T-25 | ホーム画面に追加しやすくする | 済み | docs/specs/T-25-installable-pwa.md | |
| T-26 | 脆弱性スキャンのエッジでの遮断 | 済み | docs/specs/T-26-wp-scan-block.md | |
| T-27 | アイコン画像のアップロード | 済み | docs/specs/T-27-avatar-upload.md | |
| T-28 | LINE で送る | 済み | docs/specs/T-28-line-share.md | |
| T-29 | 行きたいの AI 提案 | 済み | docs/specs/T-29-wish-suggestion.md | |
| T-30 | CI の見直し | 済み | docs/specs/T-30-ci-review.md | #175・#177 |
| T-31 | 表示名の必須化と友達になった直後の画面 | 済み | docs/specs/T-31-display-name-first-step.md | #179・#203 |
| T-32 | LINE ログイン | 済み | docs/specs/T-32-line-login.md | #180 |
| T-33 | ブロックと通報 | 済み | docs/specs/T-33-block-report.md | #181 |
| T-34 | 「ここどう？」の入口 | 済み | docs/specs/T-34-kokodou-entry.md | #182・#202 |
| T-35 | 通知の見え方を本人が選ぶ | 済み | docs/specs/T-35-notification-visibility.md | #183 |
| T-36 | プライバシー ポリシーと規約の改定 | 予約 | | #184 |
| T-37 | 誘いから始まる招待 | 作業中 | docs/specs/T-37-invite-from-invitation.md・docs/tasks/T-37-invite-from-invitation.md | #185。仕様書 #253・実装 #272 |
| T-38 | 輪のリンク | 作業中 | docs/specs/T-38-ring-link.md・docs/tasks/T-38-ring-link.md | #186。仕様書 #258、実装PR #269 |
| T-39 | LINE グループに貼る募集 | 予約 | | #187 |
| T-40 | 「今ひま」ワンタップ | 済み | docs/specs/T-40-ima-hima.md | #188 |
| T-41 | 学生向けの時間帯プリセット | 作業中 | docs/specs/T-41-student-presets.md | #189。仕様書 #250・実装 #275 |
| T-42 | すべての断りに同じ一文 | 予約 | | #190 |
| T-43 | 成立の演出（思い出カードは別に再検討） | 済み | docs/specs/T-43-meet-moment.md | #191 |
| T-44 | ログインなしで読める紹介のページ | 作業中 | docs/specs/T-44-landing.md | #192・#199。仕様書 #219、実装PR #222 |
| T-45 | インスタのストーリーズ・DM への共有 | 予約 | | #193 |
| T-46 | 「この時間なら」のカードとフォーカスの輪 | 済み | docs/specs/T-46-countered-card-focus-ring.md | #194・#204 |
| T-47 | アクセシビリティとトークンの直し | 作業中 | docs/specs/T-47-a11y.md | #195。仕様書 #252、実装PR #264 |
| T-48 | 公開の前に塞ぐ上限と秘匿の穴 | 作業中 | docs/specs/T-48-prelaunch-holes.md | #196・仕様書 #245・実装 #271 |
| T-49 | 性能の小さな直し | 済み | docs/specs/T-49-perf-small-fixes.md | #197・#206 |
| T-50 | CI とマージの関門・この台帳 | 作業中 | docs/tasks/REGISTRY.md | #198 |
| T-51 | BIMI（通知メールにロゴを出す） | 作業中（旧 T-26） | | #153 |
| T-52 | バージョンの管理とリリースのタグ | 作業中（旧 T-28） | | #136 |
| T-53 | 公式の X と Instagram | 作業中（旧 T-30） | | #176 |
| T-54 | 保存できたことをボタンで伝える・退会のあとの一文 | 済み | docs/specs/T-54-save-and-goodbye-copy.md | |
| T-55 | ここ暇タブを週の帯に作り直す | 済み | docs/specs/T-55-availability-week-grid.md | #217 |
| T-56 | 画面の動きと手触り | 作業中 | docs/specs/T-56-motion.md | 仕様書 #216。実装PR①（土台とシート）が作業中 |
| T-57 | 成立した予定から Google カレンダーに入れる | 済み | docs/specs/T-57-meetup-google-calendar.md | 仕様書 #225・実装 #228・直し #229 |
| T-58 | 成立の演出の丸にアイコンの画像を出す | 作業中 | docs/specs/T-58-meet-moment-avatars.md | 仕様書 #227・実装 #230 |
| T-59 | 成立した予定は、本人が選んでカレンダーに入れる | 作業中 | docs/specs/T-59-choose-calendar-add.md | 仕様書 #235・実装 #236 |
| T-60 | メールの送信を Cloudflare Email Service に移す | 作業中 | docs/specs/T-60-cloudflare-email.md | 仕様書 #234（T-59 から番号を変えた）、実装PR① #237 |
| T-61 | 紹介のページを「窓の灯り」に作り直す | 作業中 | docs/specs/T-61-landing-lamps.md | 仕様書 #238・実装 #240 |
| T-62 | 画面の崩れと、作り物っぽい見た目の直し | 作業中 | docs/specs/T-62-ui-polish.md | #242・#243・#244。仕様書 #246 |
| T-63 | 監査ログ（30日・追記専用） | 作業中 | docs/specs/T-63-audit-log.md | #41・仕様書 #249・実装 #265 |
| T-64 | ログの許可リスト（共通のロガー） | 作業中 | docs/specs/T-64-log-allowlist.md | 仕様書 #251・実装 #263（issue #87。T-62 から番号を変えた） |
| T-65 | 辛口レビューの小さな直し | 作業中 | docs/specs/T-65-review-small-fixes.md | 仕様書 #257、実装 #266 |
| T-66 | 誘いタブと「みんな」の並び・誘うフォームの作り直し | 作業中 | docs/specs/T-66-invites-and-form.md | #255。仕様書 #273 |
| T-67 | 初めての人が「使い方わかんない」で止まるところの文言と説明 | 作業中 | docs/specs/T-67-first-time-copy.md | #256。仕様書 #281・実装 #333 |
| T-68 | グループ（T-38 の輪を続く集まりにする） | 作業中 | docs/specs/T-68-ring-group.md・docs/tasks/T-68-ring-group.md | #178・#260。仕様書 #274・実装 #277 |
| T-69 | 会いたいの両想い（おたがい押していたときだけ知らせる） | 作業中 | docs/specs/T-69-mutual-meet-want.md・docs/tasks/T-69-mutual-meet-want.md | #259。仕様書 #268（T-68 から番号を変えた） |
| T-70 | 募集の outbox の行の ID を UUID の形にそろえる | 作業中 | docs/specs/T-70-outbox-uuid.md・docs/tasks/T-70-outbox-uuid.md | T-64 実装 #263 のレビュー。仕様書 #279・実装 #332 |
| T-71 | 掃除の上限の監視とテストの一覧の漏れを直す | 作業中 | docs/specs/T-71-cleanup-monitor-lists.md・docs/tasks/T-71-cleanup-monitor-lists.md | 仕様書 #280・実装 #336 |
| T-72 | iOS アプリの土台（Capacitor・TestFlight・Universal Links） | 作業中 | docs/specs/T-72-ios-app.md・docs/tasks/T-72-ios-app.md | 仕様書 #291・実装PR① |
| T-73 | iOS アプリのログイン（Sign in with Apple を戻す・Universal Links を有効にする） | 予約 | | #291 で予約 |
| T-74 | iOS アプリのプッシュ（APNs） | 予約 | | #291 で予約 |
| T-75 | App Store への公開 | 予約 | | #291 で予約 |
| T-76 | 行きたいの「お店をつなぐ」（AI提案の作り直し） | 作業中 | docs/specs/T-76-wish-connect-place.md | T-29 の作り直し。仕様書 #282（T-69 が #268 と重なったので取り直した）・実装 #293 |
| T-77 | 利用規約・プライバシー ポリシーの改定（変更の知らせ方・管轄裁判所・要点） | 作業中 | docs/specs/T-77-legal-revision.md | 規約レビューの高-1・中-1・中-8 |
| T-78 | 紹介のページに実画面の見本と、さわれる見本を置く | 作業中 | docs/specs/T-78-landing-real-screens.md | #285。仕様書 #299（issue では T-72 を想定していたが使用済み） |
| T-79 | 今週の暇の帯を画像で書き出す | 作業中 | docs/specs/T-79-availability-image.md | #284。仕様書 #301（issue では T-71 を想定していたが使用済み） |
| T-80 | 招待・グループ・誘いのリンクのゲストページ | 作業中 | docs/specs/T-80-guest-preview.md | #283。仕様書 #300（issue では T-70 を想定していたが使用済み） |
| T-81 | 設定の画面の小さな直し（重複のリンク・通知の保存・カレンダー連携の説明） | 作業中 | docs/specs/T-81-settings-small-fixes.md | #286・#287・#288。仕様書 #298（T-77 は #297 が使っていたので取り直した） |
| T-82 | 紹介のページを3秒で分かるようにする（最初の1画面・アプリ内ブラウザ） | 作業中 | docs/specs/T-82-landing-3sec.md | 司令塔の割り振り（TikTok などからの流入）。T-78 のあと |
| T-83 | 紹介のページの流入元を日ごとに数える | 作業中 | docs/specs/T-83-landing-source-count.md | 司令塔の割り振り（2週目の判定の前提）。行は T-82 の仕様書PRで足した |
| T-84 | 暇つぶしガチャ（kokohima.app/gacha） | 作業中 | docs/specs/T-84-gacha.md | 司令塔の割り当て（ミニアプリ1本目。集客） |
| T-85 | 登録までの間を数える（ファネル計測） | 作業中 | docs/specs/T-85-signup-funnel.md | 司令塔の指示（ランディング88件・登録0件の切り分け）。2026-12-01 オーナー承認 |
| T-86 | 暇つぶしガチャを「条件を選んで自分で回す」にする | 作業中 | docs/specs/T-86-gacha-spin.md | 司令塔の依頼（オーナーの指示）。T-84 の変更 |
| T-87 | 検索とリンクの見え方の土台（robots.txt・sitemap.xml・404・OGP） | 作業中 | docs/specs/T-87-seo-basics.md | 司令塔のリレー（オーナーの指示・最優先）。T-82 決めたこと6 の OGP もここで実装 |
| T-88 | 撮影用のローカル環境と見本のデータ | 作業中 | docs/specs/T-88-demo-env.md | 司令塔の依頼（動画の実機パートの素材を今のアプリで撮るため）。マージはオーナー |
| T-89 | 輪に入り直して解除した相手と友達に戻る穴と、公開の照会が失効したセッションを確かめない穴 | 作業中 | docs/specs/T-89-ring-rejoin-session.md | コードの見直し（T-38・T-48 の続き）。仕様書は #322 でマージ済み。実装PR |
| T-90 | 暇つぶしガチャ v3（200件・図鑑・10連・今日の当たり・自社広告） | 作業中 | docs/specs/T-90-gacha-v3.md | Issue #343。オーナーの指示で仕様書と実装を1つのPRに |
| T-91 | 紹介のページの最初の1画面に安心根拠を足す（R1） | 済み | docs/specs/T-91-lp-reassurance.md | Issue #349（親 #345）。オーナーの指示で仕様書と実装を1つのPRに。pryusei/kokohima-app#351 |
| T-92 | サインアップの流入元の保存と、初めて友達ができた時刻（C1+C2） | 済み | docs/specs/T-92-signup-src-first-friend.md | Issue #346（親 #345）。番号は T-91 の PR で一緒に取った。pryusei/kokohima-app#352 |
| T-93 | 登録の直後の「最初の一歩」と、友達0人の「みんな」の文言（R2） | 作業中 | docs/specs/T-93-first-step.md | Issue #358（親 #357）・#348（親 #345）。オーナーの指示で仕様書と実装を1つのPRに |
| T-94 | 招待を LINE で送ったときの見え方（OGP・送る文・注意書き） | 作業中 | docs/specs/T-94-invite-share-preview.md | Issue #359（親 #357）。オーナーの指示で仕様書と実装を1つのPRに |
| T-95 | ログインとゲストページに安心の3つを出す | 作業中 | docs/specs/T-95-login-reassurance.md | Issue #362（親 #357）。オーナーの指示で仕様書と実装を1つのPRに。T-93・T-94 は別のPR |
| T-96 | 友達が0人の友達タブは、主のボタンを1つにする | 作業中 | docs/specs/T-96-friends-zero.md | Issue #363（親 #357）。オーナーの指示で仕様書と実装を1つのPRに。T-93〜T-95 は別のPR |
| T-97 | 招待リンクを送った直後に、友達が来たらお知らせを受け取るかを聞く | 作業中 | docs/specs/T-97-notify-inviter.md | Issue #361（親 #357）。オーナーの指示で仕様書と実装を1つのPRに。T-94 の PR の上に積む |
| T-98 | 「時間を細かく決めて入れる」で選べる日付を14日にそろえる | 作業中 | docs/specs/T-98-time-range-14days.md | Issue #371（親 #369）。オーナーの運用で仕様書と実装を1つのPRに |
| T-99 | 開いたときに届いている誘い・次の予定を出す（「みんな」と下のタブ） | 作業中 | docs/specs/T-99-home-todo.md | Issue #370（親 #369）。番号は T-98 の PR（#387）で取った。オーナーの運用で仕様書と実装を1つのPRに |
| T-100 | KPI「友達がいる新規」のコホート集計（R3。運用者の SQL） | 作業中 | docs/specs/T-100-kpi-cohort-sql.md | Issue #347（親 #345）。オーナーの指示で仕様書と実装を1つのPRに。T-97〜T-99 は別のPR |
| T-101 | YouTube のアプリ内ブラウザの案内（ログインの画面） | 作業中 | docs/specs/T-101-youtube-inapp.md | Issue #360（親 #357）。オーナーの指示で仕様書と実装を1つのPRに。実機の確認はオーナー待ち |
| T-102 | 友達タブの友達一覧を最後まで出す | 作業中 | docs/specs/T-102-friends-all.md | Issue #372（親 #369）。オーナーの指示で仕様書と実装を1つのPRに |
| T-103 | 知らせが届かない端末に、2回目以降も案内を出す（「みんな」の1行） | 作業中 | docs/specs/T-103-notify-reach-notice.md | Issue #373（親 #369）。オーナーの指示で仕様書と実装を1つのPRに |
| T-104 | プッシュを押したら、その誘いの画面を開く | 作業中 | docs/specs/T-104-push-open-target.md | Issue #374（親 #369）。オーナーの指示で仕様書と実装を1つのPRに |
| T-105 | 夜のあいだのお知らせを、朝に1通まとめて知らせる | 作業中 | docs/specs/T-105-morning-digest.md | Issue #375（親 #369）。オーナーの指示で仕様書と実装を1つのPRに |
| T-106 | 「やっぱり難しい」などに5秒の「取り消す」 | 作業中 | docs/specs/T-106-undo-decline.md | Issue #376（親 #369）。オーナーの指示で仕様書と実装を1つのPRに |
| T-107 | 誘うフォームに相手のここ暇を出し、押すとその時間が入る | 作業中 | docs/specs/T-107-invite-partner-slots.md | Issue #377（親 #369）。オーナーの指示で仕様書と実装を1つのPRに |
| T-108 | 募集の締め切りを詳細とカードに出す | 作業中 | docs/specs/T-108-broadcast-deadline.md | Issue #378 の①（親 #369）。オーナーの指示で仕様書と実装を1つのPRに。③（締め切り前の知らせ）はオーナーの判断待ち |
| T-109 | くり返しを、曜日を複数選んで1回で入れる | 作業中 | docs/specs/T-109-recurrence-multi-weekday.md | Issue #379（親 #369）。オーナーの指示で仕様書と実装を1つのPRに。T-97〜T-108 は別のPR |
| T-110 | 会う前日・当日に知らせ、予定に「今日」「明日」を付ける | 作業中 | docs/specs/T-110-meetup-reminder.md | Issue #380（親 #369）。新機能。オーナーの指示で仕様書と実装を1つのPRにし、PR まで進める（マージの判断はオーナー） |
| T-111 | 自分のここ暇が0件の人に、静かに声をかける（「みんな」の1行） | 作業中 | docs/specs/T-111-zero-availability-nudge.md | Issue #381 の提案①（親 #369）。新機能の提案の実装で、マージの判断はオーナー。仕様書と実装を1つのPRに |
| T-112 | 終わった誘い・空の一覧を行き止まりにしない | 作業中 | docs/specs/T-112-no-dead-ends.md | Issue #382（親 #369）。オーナーの指示で仕様書と実装を1つのPRに |
| T-113 | 設定と困ったときの穴（オフラインの1枚・読み込み・全端末ログアウトの確認・見せる相手） | 作業中 | docs/specs/T-113-settings-gaps.md | Issue #383（親 #369）の②〜⑤。①は T-18（#276）。オーナーの指示で仕様書と実装を1つのPRに |
| T-114 | 「よくある質問」を設定に置く | 作業中 | docs/specs/T-114-faq.md | Issue #384（親 #369）。新機能の提案。オーナーの指示で仕様書と実装を1つのPRに。マージはオーナー |
| T-115 | 文言と表示の揺れ（用語・お知らせの日時・フォームの長さ） | 作業中 | docs/specs/T-115-wording.md | Issue #385（親 #369）。オーナーの指示で仕様書と実装を1つのPRに |
| T-116 | 決まった予定を LINE で送り、集合を相談しやすくする | 作業中 | docs/specs/T-116-meetup-share-line.md | Issue #386（親 #369）。新機能の提案の実装で、マージの判断はオーナー。オーナーの指示で仕様書と実装を1つのPRに |
| T-117 | ログインの画面の文言と並び（「〜ではじめる」・受け取るもの・安心の3つをボタンの下に） | 作業中 | docs/specs/T-117-login-wording.md | Issue #410 の追記（2026-12-08）。オーナーの指示で仕様書と実装を1つのPRに |
| T-118 | 管理者ダッシュボード（読み取りだけ。Cloudflare Access で守る） | 作業中 | docs/specs/T-118-admin-dashboard.md | Issue #411。オーナーの指示で仕様書と実装を1つのPRに。T-117 は PR #413 で使用中 |
| T-119 | 紹介のページの最初の1画面で、何のアプリか・誰のためかを一文で言い切る | 作業中 | docs/specs/T-119-lp-who-what.md | Issue #418。T-117 は PR #413、T-118 は管理者ダッシュボードで使用中。オーナーの指示で仕様書と実装を1つのPRに |
| T-120 | 管理画面（/admin）の見やすさとデザイン（表示だけ。数・守り方は T-118 のまま） | 作業中 | docs/specs/T-120-admin-ui.md | Issue #420。オーナーの指示で仕様書と実装を1つのPRに |
| T-121 | 管理画面（/admin）を新しいデザインのモックに合わせる（表示だけ。数・守り方は T-118 のまま） | 作業中 | docs/specs/T-121-admin-redesign.md | Issue なし（オーナーのデザインのモック）。T-118・T-120 と同じく仕様書と実装を1つのPRに |
| T-122 | プライバシー ポリシーと利用規約を静的HTMLで出す（JSなしで本文が読める） | 作業中 | docs/specs/T-122-legal-static-pages.md | Issue #426。T-121 は管理画面モックのPR #423 で使用中 |
| T-123 | 友達0人の新規への招待導線（招待文に具体的な暇時間を自動で入れる） | 作業中 | docs/specs/T-123-invite-zero-friend.md | Issue #429。仕様書PRと実装PRを分ける（実装は仕様書PRの上に積む） |
| T-124 | ログインの結びつけ Cookie を試行ごとにし、失敗から戻れるようにする | 作業中 | docs/specs/T-124-login-binding.md | Issue #432。T-122 は PR #427・#428、T-123 は PR #431 で使用中。仕様書PRと実装PRを分ける |
| T-125 | 登録の来た元（signup_src）の切れ目を塞ぐ（掲載サイトの値・Cookie 7日・ガチャの入口・friend・ログインの画面の src） | 作業中 | docs/specs/T-125-signup-src-fix.md | Issue #430。T-123 は #431（友達0導線）と重なったため振り直し |
| T-127 | 登録の来た元（signup_src）の残りの切れ目を塞ぐ（x_reply・Referer の分類） | 実装済み | docs/specs/T-127-signup-src-referrer.md | PR #444・#445。台帳への行の追加が漏れていたので T-128 の仕様書PRで足した |
| T-128 | 招待の段を数える（招待を作った・招待のリンクが開かれた） | 作業中 | docs/specs/T-128-invite-funnel.md | roadmap-2027-management#26。T-126 は PR #438 が使用中 |
| T-129 | 登録直後（/start）でここ暇を出したら、時間入りの送るシートをそのまま開く | 予約 | docs/specs/T-129-start-invite-sheet.md | roadmap-2027-management#28 |

## 重なり（番号が2回使われたもの）

| 番号 | 先に main に入ったもの | あとのもの | 扱い |
| --- | --- | --- | --- |
| T-12 | データの増加への備え | Web としての最初のリリースの準備 | どちらも main に入っているので番号は変えない。参照するときはファイル名（`T-12-data-growth`・`T-12-release`）で区別する |
| T-26 | 脆弱性スキャンのエッジでの遮断 | BIMI（#153。まだマージされていない） | BIMI を **T-51** にする。#153 を次に触るときにファイル名とタイトルを直す |
| T-28 | LINE で送る | バージョンの管理とリリースのタグ（#136。まだマージされていない） | **T-52** にする。#136 を次に触るときに直す |
| T-30 | CI の見直し | 公式の X と Instagram（#176。まだマージされていない） | **T-53** にする。#176 を次に触るときに直す |

番号のないもの：LINE ミニアプリ（保留。#201）、人の作業（Google の審査 #199、友達への聞き取り #200）。
