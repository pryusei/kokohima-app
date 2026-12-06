import type { Category, Draft, NotificationKind } from "../domain/kinds";
import type { LockScreen } from "../domain/push-message";

// notification のD1アクセス（docs/specs/T-07-notification.md「データ」）
// お知らせ・設定・購読は、必ず user_id で絞る

export type NotificationRow = {
  id: string;
  user_id: string;
  kind: NotificationKind;
  actor_id: string | null;
  subject_id: string | null;
  count: number | null;
  device: string | null;
  event_id: string;
  created_at: number;
  inserted_at: number;
  read_at: number | null;
  channel: "push" | "email" | "none" | null;
  counted_push_at: number | null;
  counted_email_at: number | null;
  delivered_at: number | null;
  outcome: string | null;
};

export type Channel = "push" | "email";
/**
 * silent：どちらの見え方でも送らない種類（断り・見送り・取り消し・抜けた。T-35）と、鳴らさない下書き（輪に入った人の側。T-38）。
 * night：夜（日本時間の22時〜7時）でプッシュを鳴らさなかった（T-35）
 */
export type Outcome = "sent" | "muted" | "limited" | "no_address" | "failed" | "silent" | "night";

// ---- お知らせを作る ----

/**
 * 受け取り手ごとに1件。同じイベントが2回届いても1件（event_id と user_id が一意）。退会した人には書かない。
 * quiet の下書きは、届け終えた印（channel = 'none'・outcome = 'silent'・delivered_at）を付けて作る（届ける処理は何もしない。T-38）。
 * まだ届け終えていない（delivered_at が NULL の）お知らせの ID を返す
 */
export async function insertDrafts(
  d1: D1Database,
  eventId: string,
  drafts: Draft[],
  occurredAt: number,
  now: number,
): Promise<string[]> {
  if (drafts.length === 0) return [];
  const rows = drafts.map((d) => ({ id: crypto.randomUUID(), ...d }));
  const [, pending] = await d1.batch<{ id: string }>([
    d1
      .prepare(
        `INSERT OR IGNORE INTO notifications
           (id, user_id, kind, actor_id, subject_id, count, device, event_id, created_at, inserted_at, channel, outcome, delivered_at)
         SELECT json_extract(r.value, '$.id'), json_extract(r.value, '$.userId'), json_extract(r.value, '$.kind'),
           json_extract(r.value, '$.actorId'), json_extract(r.value, '$.subjectId'), json_extract(r.value, '$.count'),
           json_extract(r.value, '$.device'), ?2, ?3, ?4,
           CASE WHEN json_extract(r.value, '$.quiet') = 1 THEN 'none' END,
           CASE WHEN json_extract(r.value, '$.quiet') = 1 THEN 'silent' END,
           CASE WHEN json_extract(r.value, '$.quiet') = 1 THEN ?4 END
         FROM json_each(?1) r
         WHERE EXISTS (SELECT 1 FROM users u WHERE u.id = json_extract(r.value, '$.userId') AND u.withdrawn_at IS NULL)`,
      )
      .bind(JSON.stringify(rows), eventId, occurredAt, now),
    d1
      .prepare(
        `SELECT id FROM notifications
         WHERE event_id = ?1 AND delivered_at IS NULL AND user_id IN (SELECT value FROM json_each(?2))`,
      )
      .bind(eventId, JSON.stringify(drafts.map((d) => d.userId))),
  ]);
  return (pending?.results ?? []).map((r) => r.id);
}

export async function findNotification(d1: D1Database, id: string) {
  return d1.prepare("SELECT * FROM notifications WHERE id = ?1").bind(id).first<NotificationRow>();
}

/** 届け終えた（または送らないと決めた）印を付ける。まだ付いていないときだけ */
export async function markDelivered(d1: D1Database, id: string, channel: Channel | "none", outcome: Outcome, now: number) {
  await d1
    .prepare(
      "UPDATE notifications SET delivered_at = ?2, channel = ?3, outcome = ?4 WHERE id = ?1 AND delivered_at IS NULL",
    )
    .bind(id, now, channel, outcome)
    .run();
}

// ---- 1日の数 ----

/**
 * 利用者の1日の数（`counter` の行）を1つ増やし、上限に収まったかを返す。
 * 数えられたときだけ、お知らせにそのチャネルの印（`counted_*_at`）を付ける。印があれば、すでに数えた（再試行）として true。
 * 上限に達して数えられなかったときは印を付けないので、再試行でももう一度上限で確かめる
 */
export async function countWithinLimit(
  d1: D1Database,
  n: { id: string; userId: string },
  channel: Channel,
  counter: string,
  day: string,
  limit: number,
  now: number,
): Promise<boolean> {
  // 列の名前は固定の2つから選ぶ（利用者の値は入らない）
  const column = channel === "push" ? "counted_push_at" : "counted_email_at";
  const readMark = async () =>
    (
      await d1
        .prepare(`SELECT ${column} AS counted FROM notifications WHERE id = ?1`)
        .bind(n.id)
        .first<{ counted: number | null }>()
    )?.counted ?? null;
  if ((await readMark()) !== null) return true;
  const [, marked] = await d1.batch([
    d1
      .prepare(
        `INSERT INTO notification_daily_counts (user_id, day, channel, count)
         SELECT ?1, ?2, ?3, 1 WHERE EXISTS (SELECT 1 FROM notifications WHERE id = ?5 AND ${column} IS NULL)
         ON CONFLICT (user_id, day, channel) DO UPDATE SET count = count + 1 WHERE count < ?4`,
      )
      .bind(n.userId, day, counter, limit, n.id),
    // 直前の文で数えられたときだけ印を付ける
    d1.prepare(`UPDATE notifications SET ${column} = ?2 WHERE id = ?1 AND ${column} IS NULL AND changes() = 1`).bind(n.id, now),
  ]);
  if (marked?.meta.changes === 1) return true;
  // 数えられなかった：上限に達したか、同時に別の処理が数えた（印が付いていれば、そちらで数えた）
  return (await readMark()) !== null;
}

/**
 * お知らせごとに1回だけ、1日の数（user_id が key の counter の行。day は UTC の日付）を1つ増やし、上限に収まったかを返す。
 * limit が null なら上限なしで数える。'n:<id>' の印の行（channel は claim）は、数えられたときだけ同じ batch（1つのトランザクション）で入れる。
 * 印があれば、すでに数えた（再試行・重複の配信）として true。上限で止まったときは印を残さないので、再試行でももう一度上限で確かめる。
 * 印を先に入れて上限で止まったら消す形だと、消す前に重複の配信が「印がある＝数えた」と見て送ってしまう（Codex のレビュー #271）
 */
async function claimOncePerNotification(
  d1: D1Database,
  id: string,
  day: string,
  c: { claim: string; key: string; counter: string; limit: number | null },
): Promise<boolean> {
  const marker = `n:${id}`;
  const [, claimed] = await d1.batch([
    d1
      .prepare(
        `INSERT INTO notification_daily_counts (user_id, day, channel, count)
         SELECT ?3, ?1, ?4, 1
         WHERE NOT EXISTS (SELECT 1 FROM notification_daily_counts WHERE user_id = ?5 AND day = ?1 AND channel = ?6)
         ON CONFLICT (user_id, day, channel) DO UPDATE SET count = count + 1 WHERE ?2 IS NULL OR count < ?2`,
      )
      .bind(day, c.limit, c.key, c.counter, marker, c.claim),
    // 直前の文で数えられたときだけ印を入れる
    d1
      .prepare("INSERT OR IGNORE INTO notification_daily_counts (user_id, day, channel, count) SELECT ?1, ?2, ?3, 1 WHERE changes() = 1")
      .bind(marker, day, c.claim),
  ]);
  if (claimed?.meta.changes === 1) return true;
  // 数えられなかった：すでに印があれば（前に数えた）上限の中、なければ上限で止まった
  const mark = await d1
    .prepare("SELECT 1 AS found FROM notification_daily_counts WHERE user_id = ?1 AND day = ?2 AND channel = ?3")
    .bind(marker, day, c.claim)
    .first<{ found: number }>();
  return mark !== null;
}

/**
 * サービス全体の1日のメールの数（user_id が '' の行。day は UTC の日付）を1つ増やし、上限に収まったかを返す。
 * limit が null なら上限なしで数える（新端末のログイン）。お知らせごとに1回だけ数える
 */
export const claimGlobalEmailCount = (d1: D1Database, id: string, day: string, limit: number | null) =>
  claimOncePerNotification(d1, id, day, { claim: "email_claim", key: "", counter: "email", limit });

/**
 * きっかけの人（actorId）ごとの1日のメールの数（channel は email_actor、user_id はきっかけの人。day は UTC の日付）を
 * 1つ増やし、上限に収まったかを返す（docs/specs/T-48-prelaunch-holes.md「振る舞い 2.」）。お知らせごとに1回だけ数える
 */
export const claimActorEmailCount = (d1: D1Database, id: string, actorId: string, day: string, limit: number) =>
  claimOncePerNotification(d1, id, day, { claim: "email_actor_claim", key: actorId, counter: "email_actor", limit });

export async function deleteOldCounts(d1: D1Database, beforeDay: string) {
  await d1.prepare("DELETE FROM notification_daily_counts WHERE day < ?1").bind(beforeDay).run();
}

/** 作ったのが before より前のお知らせを消す（上限つき。インデックス notifications_inserted）。消した数 */
export async function deleteOldNotifications(d1: D1Database, before: number, limit: number) {
  const r = await d1
    .prepare("DELETE FROM notifications WHERE id IN (SELECT id FROM notifications WHERE inserted_at < ?1 LIMIT ?2)")
    .bind(before, limit)
    .run();
  return r.meta.changes;
}

/**
 * 失効か期限切れのセッションの購読を消す（上限つき。docs/specs/T-17-retention.md「9.」）。
 * セッションの掃除は利用者ごとに最初のセッションの行を残すので、その行の購読も CASCADE では消えない。消した数。
 * CROSS JOIN は内部結合と同じ結果で、sessions を外側に固定する（sessions_revoked_at・sessions_expires_at の MULTI-INDEX OR で絞り、
 * 購読は push_subscriptions_session で引く。JOIN のままだと、統計のない表では購読の表全体を読む計画になる）。
 * 失効は `revoked_at <= now`（失効の時刻は書いた時点の今なので IS NOT NULL と同じ行。IS NOT NULL は OR の中でインデックスを使えない）
 */
export async function deleteSubscriptionsOfDeadSessions(d1: D1Database, now: number, limit: number) {
  const r = await d1
    .prepare(
      `DELETE FROM push_subscriptions WHERE id IN (
         SELECT p.id FROM sessions s CROSS JOIN push_subscriptions p ON p.session_id = s.id
         WHERE s.revoked_at <= ?1 OR s.expires_at <= ?1
         LIMIT ?2
       )`,
    )
    .bind(now, limit)
    .run();
  return r.meta.changes;
}

// ---- 一覧・既読 ----

/** 自分のお知らせ。行を作った時刻の新しい順、同じなら id の降順。limit + 1 件読む */
export async function listNotifications(
  d1: D1Database,
  viewerId: string,
  limit: number,
  cursor: { k: number; id: string } | null,
) {
  const { results } = await d1
    .prepare(
      `SELECT * FROM notifications
       WHERE user_id = ?1 AND (?2 IS NULL OR inserted_at < ?2 OR (inserted_at = ?2 AND id < ?3))
       ORDER BY inserted_at DESC, id DESC LIMIT ?4`,
    )
    .bind(viewerId, cursor?.k ?? null, cursor?.id ?? "", limit + 1)
    .all<NotificationRow>();
  return results;
}

/** 未読の数（上限つき） */
export async function countUnread(d1: D1Database, viewerId: string, cap: number) {
  const row = await d1
    .prepare(
      "SELECT COUNT(*) AS n FROM (SELECT 1 FROM notifications WHERE user_id = ?1 AND read_at IS NULL LIMIT ?2)",
    )
    .bind(viewerId, cap)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/**
 * upTo のお知らせ以前（inserted_at と id の順）に作られた自分のお知らせを既読にする。
 * upTo が自分のお知らせでなければ false
 */
export async function markReadUpTo(d1: D1Database, viewerId: string, upTo: string, now: number) {
  const anchor = await d1
    .prepare("SELECT inserted_at FROM notifications WHERE id = ?1 AND user_id = ?2")
    .bind(upTo, viewerId)
    .first<{ inserted_at: number }>();
  if (!anchor) return false;
  await d1
    .prepare(
      `UPDATE notifications SET read_at = ?4
       WHERE user_id = ?1 AND read_at IS NULL AND (inserted_at < ?2 OR (inserted_at = ?2 AND id <= ?3))`,
    )
    .bind(viewerId, anchor.inserted_at, upTo, now)
    .run();
  return true;
}

// ---- 朝のまとめ（docs/specs/T-105-morning-digest.md） ----

/**
 * その日のまとめを積む人：範囲の中に行を作った、夜で鳴らさなかった未読のお知らせがあり、プッシュの購読があり、
 * その日のまとめの印（notification_daily_counts の channel = counter）がまだない人。上限つき。
 * お知らせは inserted_at のインデックス（notifications_inserted）の範囲で読む
 */
export async function morningDigestCandidates(
  d1: D1Database,
  w: { day: string; from: number; to: number; counter: string; limit: number },
) {
  const { results } = await d1
    .prepare(
      `SELECT DISTINCT n.user_id FROM notifications n
       WHERE n.inserted_at >= ?1 AND n.inserted_at < ?2 AND n.outcome = 'night' AND n.read_at IS NULL
         AND EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.user_id = n.user_id)
         AND NOT EXISTS (SELECT 1 FROM notification_daily_counts c WHERE c.user_id = n.user_id AND c.day = ?3 AND c.channel = ?4)
       LIMIT ?5`,
    )
    .bind(w.from, w.to, w.day, w.counter, w.limit)
    .all<{ user_id: string }>();
  return results.map((r) => r.user_id);
}

/**
 * まとめの outbox の行（MorningDigestDue）と、その日の印を、1つの batch（1つのトランザクション）で書く。
 * 印がまだない人にだけ outbox の行を書き、そのあとで印を入れる（同時に動いた定期処理が同じ人を積んでも、行は1人1日1つ）。
 * 人の一覧は [{ userId, id }] の JSON 1つで渡す（バインド変数の数が人数で増えない。id は outbox の行の ID。T-70）。書いた outbox の行の数。
 * 対象を読んだあとで退会した人には、outbox の行も印も書かない（退会で消した行を書き直さない。T-16）
 */
export async function queueMorningDigests(
  d1: D1Database,
  q: { day: string; counter: string; rows: { userId: string; id: string }[]; now: number },
) {
  if (q.rows.length === 0) return 0;
  const rows = JSON.stringify(q.rows);
  const [queued] = await d1.batch([
    d1
      .prepare(
        `INSERT INTO outbox (id, type, payload, created_at)
         SELECT json_extract(r.value, '$.id'), 'MorningDigestDue',
           json_object('userId', json_extract(r.value, '$.userId'), 'day', ?2), ?4
         FROM json_each(?1) r
         WHERE NOT EXISTS (
           SELECT 1 FROM notification_daily_counts c
           WHERE c.user_id = json_extract(r.value, '$.userId') AND c.day = ?2 AND c.channel = ?3)
           AND EXISTS (SELECT 1 FROM users u WHERE u.id = json_extract(r.value, '$.userId') AND u.withdrawn_at IS NULL)`,
      )
      .bind(rows, q.day, q.counter, q.now),
    d1
      .prepare(
        `INSERT OR IGNORE INTO notification_daily_counts (user_id, day, channel, count)
         SELECT json_extract(r.value, '$.userId'), ?2, ?3, 1 FROM json_each(?1) r
         WHERE EXISTS (SELECT 1 FROM users u WHERE u.id = json_extract(r.value, '$.userId') AND u.withdrawn_at IS NULL)`,
      )
      .bind(rows, q.day, q.counter),
  ]);
  return queued?.meta.changes ?? 0;
}

/** 本人のその日の印（notification_daily_counts の channel = mark の行）があるか */
export async function hasDailyMark(d1: D1Database, userId: string, day: string, mark: string) {
  const row = await d1
    .prepare("SELECT 1 AS found FROM notification_daily_counts WHERE user_id = ?1 AND day = ?2 AND channel = ?3")
    .bind(userId, day, mark)
    .first<{ found: number }>();
  return row !== null;
}

/** 本人のその日の印を入れる（すでにあれば何もしない） */
export async function putDailyMark(d1: D1Database, userId: string, day: string, mark: string) {
  await d1
    .prepare("INSERT OR IGNORE INTO notification_daily_counts (user_id, day, channel, count) VALUES (?1, ?2, ?3, 1)")
    .bind(userId, day, mark)
    .run();
}

/** 本人の、範囲の中に行を作った、夜で鳴らさなかった未読のお知らせの数（種類ごと）。インデックス notifications_user_inserted */
export async function nightUnreadCounts(d1: D1Database, userId: string, from: number, to: number) {
  const { results } = await d1
    .prepare(
      `SELECT kind, COUNT(*) AS n FROM notifications
       WHERE user_id = ?1 AND inserted_at >= ?2 AND inserted_at < ?3 AND outcome = 'night' AND read_at IS NULL
       GROUP BY kind`,
    )
    .bind(userId, from, to)
    .all<{ kind: NotificationKind; n: number }>();
  return results;
}

// ---- 設定 ----

export type PreferenceRow = Record<Category, number> & { lock_screen: LockScreen };

export async function getPreferences(d1: D1Database, userId: string) {
  return d1
    .prepare(
      "SELECT invites, broadcasts, meetups, friends, calendar, lock_screen FROM notification_preferences WHERE user_id = ?1",
    )
    .bind(userId)
    .first<PreferenceRow>();
}

/**
 * パッチにある項目だけを1つの文で書く（pryusei/kokohima-app#116）。パッチにない項目は NULL を渡し、
 * 行があれば今の値のまま、なければ初期値（種別は 1＝オン、ロック画面は 'hidden'）にする。
 * 同時に来た部分更新が、互いの変更を上書きしない。退会した人には書かず null を返す
 */
export async function patchPreferences(
  d1: D1Database,
  userId: string,
  p: Partial<Record<Category, boolean> & { lockScreen: LockScreen }>,
  now: number,
) {
  const v = (b: boolean | undefined) => (b === undefined ? null : +b);
  return d1
    .prepare(
      `INSERT INTO notification_preferences (user_id, invites, broadcasts, meetups, friends, calendar, lock_screen, updated_at)
       SELECT ?1, COALESCE(?2, 1), COALESCE(?3, 1), COALESCE(?4, 1), COALESCE(?5, 1), COALESCE(?6, 1),
         COALESCE(?8, 'hidden'), ?7
       WHERE EXISTS (SELECT 1 FROM users WHERE id = ?1 AND withdrawn_at IS NULL)
       ON CONFLICT (user_id) DO UPDATE SET invites = COALESCE(?2, invites), broadcasts = COALESCE(?3, broadcasts),
         meetups = COALESCE(?4, meetups), friends = COALESCE(?5, friends), calendar = COALESCE(?6, calendar),
         lock_screen = COALESCE(?8, lock_screen), updated_at = ?7
       RETURNING invites, broadcasts, meetups, friends, calendar, lock_screen`,
    )
    .bind(
      userId,
      v(p.invites),
      v(p.broadcasts),
      v(p.meetups),
      v(p.friends),
      v(p.calendar),
      now,
      p.lockScreen ?? null,
    )
    .first<PreferenceRow>();
}

// ---- プッシュの購読 ----

export const MAX_SUBSCRIPTIONS = 10;

export type SubscriptionRow = {
  id: string;
  user_id: string;
  session_id: string;
  endpoint_enc: string;
  /** 暗号化の鍵（T-35）。T-35 より前に登録した購読は null */
  keys_enc: string | null;
};

/**
 * 購読を登録する。同じ endpoint があれば（別の人の行でも）閲覧者とセッションに付け替え、登録の時刻を今にする。
 * 上限を超えたら、いちばん古い購読を消して入れ替える
 */
export async function upsertSubscription(
  d1: D1Database,
  row: { userId: string; sessionId: string; endpointHash: string; endpointEnc: string; keysEnc: string | null; now: number },
) {
  await d1.batch([
    d1
      .prepare(
        `INSERT INTO push_subscriptions (id, user_id, session_id, endpoint_hash, endpoint_enc, keys_enc, created_at)
         SELECT ?1, ?2, ?3, ?4, ?5, ?7, ?6 WHERE EXISTS (SELECT 1 FROM users WHERE id = ?2 AND withdrawn_at IS NULL)
         ON CONFLICT (endpoint_hash) DO UPDATE SET user_id = ?2, session_id = ?3, endpoint_enc = ?5, keys_enc = ?7,
           created_at = ?6`,
      )
      .bind(crypto.randomUUID(), row.userId, row.sessionId, row.endpointHash, row.endpointEnc, row.now, row.keysEnc),
    d1
      .prepare(
        `DELETE FROM push_subscriptions WHERE user_id = ?1 AND id NOT IN (
           SELECT id FROM push_subscriptions WHERE user_id = ?1 ORDER BY created_at DESC, id DESC LIMIT ?2)`,
      )
      .bind(row.userId, MAX_SUBSCRIPTIONS),
  ]);
}

/** 自分の購読だけを消す（なくても何もしない） */
export async function deleteSubscription(d1: D1Database, userId: string, endpointHash: string) {
  await d1.prepare("DELETE FROM push_subscriptions WHERE user_id = ?1 AND endpoint_hash = ?2").bind(userId, endpointHash).run();
}

export async function deleteSubscriptionById(d1: D1Database, id: string) {
  await d1.prepare("DELETE FROM push_subscriptions WHERE id = ?1").bind(id).run();
}

export async function deleteSubscriptionsOfSession(d1: D1Database, sessionId: string) {
  await d1.prepare("DELETE FROM push_subscriptions WHERE session_id = ?1").bind(sessionId).run();
}

export async function deleteSubscriptionsOfUser(d1: D1Database, userId: string) {
  await d1.prepare("DELETE FROM push_subscriptions WHERE user_id = ?1").bind(userId).run();
}

/** その人の購読（古い順） */
export async function subscriptionsOf(d1: D1Database, userId: string) {
  const { results } = await d1
    .prepare(
      "SELECT id, user_id, session_id, endpoint_enc, keys_enc FROM push_subscriptions WHERE user_id = ?1 ORDER BY created_at, id",
    )
    .bind(userId)
    .all<SubscriptionRow>();
  return results;
}

export async function hasSubscription(d1: D1Database, userId: string) {
  const row = await d1.prepare("SELECT 1 AS x FROM push_subscriptions WHERE user_id = ?1 LIMIT 1").bind(userId).first();
  return row !== null;
}

export async function markSubscriptionSuccess(d1: D1Database, id: string, now: number) {
  await d1.prepare("UPDATE push_subscriptions SET last_success_at = ?2 WHERE id = ?1").bind(id, now).run();
}

/** 退会（T-16 入口を止める段）：本人の購読・設定・日ごとの数・本人あてのお知らせを消す文 */
export function withdrawalPurgeStatements(d1: D1Database, userId: string): D1PreparedStatement[] {
  return [
    d1.prepare("DELETE FROM push_subscriptions WHERE user_id = ?").bind(userId),
    d1.prepare("DELETE FROM notification_preferences WHERE user_id = ?").bind(userId),
    d1.prepare("DELETE FROM notification_daily_counts WHERE user_id = ?").bind(userId),
    d1.prepare("DELETE FROM notifications WHERE user_id = ?").bind(userId),
  ];
}
