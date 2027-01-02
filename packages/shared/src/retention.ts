// 保存期間の数（docs/specs/T-19-privacy-terms.md「9.」、docs/specs/T-17-retention.md「1. 保持期間の一覧」）。
// API の掃除と、プライバシー ポリシーのページ（/privacy の「8.」）の両方がここから読む。
// 値を変えるときは、T-17 の表と、この数を確かめるテスト（retention.test.ts）を同じPRで直す

export const RETENTION = {
  /** 誘い・募集・成立した予定：予定の時間の終わり（代わりの時間があれば遅い方）から */
  invitationsDays: 30,
  /** お知らせ：作ってから */
  notificationsDays: 30,
  /** 招待リンク：期限から */
  inviteLinksDays: 30,
  /**
   * グループ：作った人のほかに誰も入っていないまま、リンクの期限から（止めたものも。グループでできた友達は残る）。
   * 作った人がなくすか退会するまでは残る（T-38・T-68）
   */
  ringsDays: 30,
  /** グループから抜けた人の行：抜けてから（外された人の行は、グループがなくなるまで残す。T-68） */
  ringLeftMembersDays: 30,
  /** ログインの記録（セッション・更新用トークン）：失効・期限切れから */
  deadSessionsDays: 30,
  /** カレンダーの連携の休眠：最後に使ってから */
  dormantAfterDays: 30,
  /**
   * ここ暇の手動の枠：始まりから「長さの上限（availabilityMaxLengthDays）＋この日数」で消す。
   * 終わりから数えるのではない（枠は最長1日なので、終わってから1〜2日で消える）
   */
  availabilityGraceDays: 1,
  /** ここ暇の枠の長さの上限（入力の検証のルール。apps/api の availability/domain/validation.ts の MAX_LENGTH_MS と同じ） */
  availabilityMaxLengthDays: 1,
  /** くり返しの例外：日付が UTC の今日のこの日数前より前なら消す（日付から3日目に消える） */
  recurrenceExceptionDaysBefore: 2,
  /** お知らせの日ごとの数：日付が UTC の今日のこの日数前より前なら消す */
  notificationDailyCountsDaysBefore: 3,
  /** 処理済みの outbox：処理してから */
  processedOutboxDays: 7,
  /** 流れないままの通知だけの型の outbox：作ってから */
  staleNotificationOutboxDays: 30,
  /** リンクのプレビューの結果：参照がなく、取得から */
  linkPreviewsDays: 30,
  /** リンクのプレビューの画像（R2・台帳）：参照する結果がなくなり、置いてから */
  linkPreviewImageGraceHours: 1,
  /** アイコンの画像（R2・台帳）：変えた・外した・退会して参照されなくなり、置いてから（T-27） */
  avatarImageGraceHours: 1,
  /** 退会の後始末で、カレンダーの一時的な失敗のあいだ連携の行（暗号化した更新用トークン）を残す上限：退会から（T-16 決定事項12） */
  withdrawalCalendarRetryHours: 72,
  /** 行きたいを置いた回数の記録（置く回数の上限を数える。中身は持たない）：作ってから。行きたい自体は本人が消すまで・退会まで（T-22） */
  wishPostsDays: 2,
  /** 行きたいのAI提案の回数の記録（いつ・結果の種類だけ。入力の言葉と候補は持たない）：日付が UTC の今日のこの日数前より前なら消す（T-29） */
  wishSuggestionAttemptsDaysBefore: 3,
  /** 1日の数（アイコンを変えた回数。中身は持たない）：日付が UTC の今日のこの日数前より前なら消す（T-48） */
  dailyCountsDaysBefore: 3,
  /** 誘いのリンク：返事が来た・無効にした・期限が過ぎたリンクを、作ってから（T-37）。返事が来た・無効にしたら中身はすぐ消す */
  linkInvitesHours: 24,
  /** 誘いのリンクが返事を待つ最長（作ってから。T-37 決めたこと10） */
  linkInviteMaxDays: 7,
  /** 監査ログ（ログイン・ログアウト・カレンダーの連携と解除・公開設定の変更・退会）：起きてから。退会しても消さない（T-63） */
  auditEventsDays: 30,
  /** 紹介のページ・暇つぶしガチャを開いた数と、登録した人の数（日ごとの数だけ）：日付が日本時間の今日のこの日数前より前なら消す（T-83） */
  landingCountsDays: 400,
  /** 登録の来た元の Cookie（`__Host-kh_src`。値は決めた種類の名前だけ）：置いてから。登録・ログインしたら消す（T-92・T-125 決めたこと2） */
  signupSrcCookieDays: 7,
  /** 冪等キー */
  idempotencyKeysHours: 24,
  /** カレンダーの埋まりのキャッシュ（KV） */
  freeBusyCacheMinutes: 5,
} as const;

/**
 * コードが期間を持たない、プラットフォームの値（Cloudflare の設定・既定値）。表示にだけ使う。
 * 変わってもコードでは気づけないので、T-17 の表を直す PR のチェックリストで確かめる
 */
export const PLATFORM_RETENTION = {
  /** Workers Logs（有料プラン。T-13） */
  workersLogsDays: 7,
  /** 退避キュー（Queues の既定。T-13 の手順書） */
  deadLetterQueueDays: 4,
  /** D1 の復元（Time Travel。#89） */
  databaseRestoreDays: 30,
  /** 問い合わせの Slack のメッセージ（#kokohima-contact）：投稿から。Slack の保持の設定で、人が設定する（docs/specs/T-24-contact.md「6.」） */
  contactSlackDays: 90,
} as const;

/** 保存期間の数をミリ秒にする単位 */
export const RETENTION_UNIT_MS = { minute: 60 * 1000, hour: 60 * 60 * 1000, day: 24 * 60 * 60 * 1000 } as const;
