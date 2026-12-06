import type { InviteKind, MeetupStatus, StoredStatus } from "../domain/directInvite";

// 個別の誘いと成立した予定の永続化（docs/specs/T-04-direct-invite.md「データ」「振る舞い」）
// 閲覧者IDは必ず条件に含める。状態遷移は WHERE status = ? の条件付き UPDATE で行い、
// 同じ batch の後続の文は「この遷移で書いた transition_id がそこにあるか」を EXISTS で見て書く

export type InviteRow = {
  id: string;
  sender_id: string;
  recipient_id: string;
  kind: InviteKind;
  starts_at: number;
  ends_at: number;
  area: string | null;
  message: string | null;
  url: string | null;
  status: StoredStatus;
  expires_at: number;
  counter_starts_at: number | null;
  counter_ends_at: number | null;
  created_at: number;
  meetup_id: string | null;
};

export type MeetupRow = {
  id: string;
  direct_invite_id: string | null;
  broadcast_id: string | null;
  /** 閲覧者が募集の予定から抜けた時刻（抜けていなければ null） */
  my_left_at: number | null;
  starts_at: number;
  ends_at: number;
  status: MeetupStatus;
  created_at: number;
  area: string | null;
  message: string | null;
  url: string | null;
};

const INVITE_COLUMNS = `i.id, i.sender_id, i.recipient_id, i.kind, i.starts_at, i.ends_at, i.area, i.message, i.url,
  i.status, i.expires_at, i.counter_starts_at, i.counter_ends_at, i.created_at,
  (SELECT m.id FROM meetups m WHERE m.direct_invite_id = i.id) AS meetup_id`;

/** 両方向の友達関係の行がそろっているか（?1 と ?2 の間） */
const MUTUAL_FRIENDS = `EXISTS (SELECT 1 FROM friendships WHERE user_id = ?1 AND friend_id = ?2)
  AND EXISTS (SELECT 1 FROM friendships WHERE user_id = ?2 AND friend_id = ?1)`;

/** 同じ相手・同じ時間の、まだ生きている誘い（?1 送信者、?2 相手、?3 開始、?4 終了、?5 現在） */
const LIVE_SAME_INVITE = `EXISTS (
  SELECT 1 FROM direct_invites
  WHERE sender_id = ?1 AND recipient_id = ?2 AND starts_at = ?3 AND ends_at = ?4
    AND ((status = 'pending' AND expires_at > ?5) OR (status = 'counter_proposed' AND counter_starts_at > ?5))
)`;

/**
 * 誘い・募集・誘いのリンクあわせた直近の送信数（?S 送信者、?X この時刻より後）。送信上限は合計で数える（T-05・T-37）。
 * 誘いのリンクの返事でできた誘い（from_link = 1）は、リンクを作ったときに数えているので数えない。リンクは状態によらず数える
 */
export const sentCountSql = (s: number, x: number) =>
  `((SELECT COUNT(*) FROM direct_invites WHERE sender_id = ?${s} AND created_at > ?${x} AND from_link = 0)
    + (SELECT COUNT(*) FROM broadcasts WHERE owner_id = ?${s} AND created_at > ?${x})
    + (SELECT COUNT(*) FROM link_invites WHERE sender_id = ?${s} AND created_at > ?${x}))`;

/** 誘い・募集・誘いのリンクのうち、直近でいちばん古い送信の時刻（Retry-After の元） */
export const oldestSentSql = (s: number, x: number) =>
  `(SELECT MIN(c) FROM (
      SELECT created_at AS c FROM direct_invites WHERE sender_id = ?${s} AND created_at > ?${x} AND from_link = 0
      UNION ALL SELECT created_at FROM broadcasts WHERE owner_id = ?${s} AND created_at > ?${x}
      UNION ALL SELECT created_at FROM link_invites WHERE sender_id = ?${s} AND created_at > ?${x}))`;

export type NewInvite = {
  id: string;
  senderId: string;
  recipientId: string;
  kind: InviteKind;
  startsAt: number;
  endsAt: number;
  area: string | null;
  message: string | null;
  url: string | null;
  expiresAt: number;
  now: number;
};

/**
 * 友達であること・同じ誘いが生きていないこと・送信上限を、追加と同じ1つの文で判定して書く。
 * outbox は追加した行があるときだけ書く。追加できたら true
 */
export async function insertInvite(
  d1: D1Database,
  row: NewInvite,
  limit: { count: number; since: number },
  event: { id: string; payload: string },
) {
  const [inserted] = await d1.batch([
    d1
      .prepare(
        `INSERT INTO direct_invites
           (id, sender_id, recipient_id, kind, starts_at, ends_at, area, message, url, status, expires_at, created_at)
         SELECT ?6, ?1, ?2, ?7, ?3, ?4, ?8, ?9, ?10, 'pending', ?11, ?5
         WHERE ${MUTUAL_FRIENDS}
           AND NOT ${LIVE_SAME_INVITE}
           AND ${sentCountSql(1, 12)} < ?13`,
      )
      .bind(
        row.senderId,
        row.recipientId,
        row.startsAt,
        row.endsAt,
        row.now,
        row.id,
        row.kind,
        row.area,
        row.message,
        row.url,
        row.expiresAt,
        limit.since,
        limit.count,
      ),
    d1
      .prepare(
        `INSERT INTO outbox (id, type, payload, created_at)
         SELECT ?1, 'DirectInviteSent', ?2, ?3 WHERE EXISTS (SELECT 1 FROM direct_invites WHERE id = ?4)`,
      )
      .bind(event.id, event.payload, row.now, row.id),
    ...(row.url !== null ? [linkAttached(d1, "direct_invites", "direct_invite", row.id, row.now)] : []),
  ]);
  return inserted?.meta.changes === 1;
}

/**
 * リンクの取得のきっかけ（docs/specs/T-08-link-preview.md「取得のきっかけ」）。作成と同じ batch で、行があるときだけ書く。
 * payload に URL は入れない
 */
export const linkAttached = (
  d1: D1Database,
  table: "direct_invites" | "broadcasts",
  subjectType: "direct_invite" | "broadcast",
  id: string,
  now: number,
) =>
  d1
    .prepare(
      `INSERT INTO outbox (id, type, payload, created_at)
       SELECT ?1, 'LinkAttached', ?2, ?3 WHERE EXISTS (SELECT 1 FROM ${table} WHERE id = ?4)`,
    )
    .bind(
      crypto.randomUUID(),
      JSON.stringify({ subjectType, subjectId: id, occurredAt: new Date(now).toISOString() }),
      now,
      id,
    );

/** 送信が0行だったときの理由を、判定の順番（404 → 409 → 429）で読み直す */
export async function diagnoseSend(
  d1: D1Database,
  row: { senderId: string; recipientId: string; startsAt: number; endsAt: number; now: number },
  since: number,
) {
  const result = await d1
    .prepare(
      `SELECT
         (${MUTUAL_FRIENDS}) AS friends,
         (${LIVE_SAME_INVITE}) AS duplicate,
         ${sentCountSql(1, 6)} AS sent,
         ${oldestSentSql(1, 6)} AS oldest`,
    )
    .bind(row.senderId, row.recipientId, row.startsAt, row.endsAt, row.now, since)
    .first<{ friends: number; duplicate: number; sent: number; oldest: number | null }>();
  return {
    friends: result?.friends === 1,
    duplicate: result?.duplicate === 1,
    sent: result?.sent ?? 0,
    oldest: result?.oldest ?? null,
  };
}

/** 閲覧者が送信者か受信者の誘いだけ */
export async function findInviteFor(d1: D1Database, viewerId: string, id: string) {
  return d1
    .prepare(`SELECT ${INVITE_COLUMNS} FROM direct_invites i WHERE i.id = ?1 AND (i.sender_id = ?2 OR i.recipient_id = ?2)`)
    .bind(id, viewerId)
    .first<InviteRow>();
}

/** 閲覧者が受信者（as = "recipient"）または送信者（as = "sender"）の誘いだけ。返答・決定で使う */
export async function findInviteAs(d1: D1Database, viewerId: string, id: string, as: "recipient" | "sender") {
  const owner = as === "recipient" ? "i.recipient_id" : "i.sender_id";
  return d1
    .prepare(`SELECT ${INVITE_COLUMNS} FROM direct_invites i WHERE i.id = ?1 AND ${owner} = ?2`)
    .bind(id, viewerId)
    .first<InviteRow>();
}

/** 受信・送信の一覧。作成日時の新しい順、同じなら id の降順。limit + 1 件読む */
export async function listInvites(
  d1: D1Database,
  viewerId: string,
  box: "received" | "sent",
  limit: number,
  cursor: { k: number; id: string } | null,
) {
  const owner = box === "received" ? "i.recipient_id" : "i.sender_id";
  const { results } = await d1
    .prepare(
      `SELECT ${INVITE_COLUMNS} FROM direct_invites i
       WHERE ${owner} = ?1 AND (?2 IS NULL OR i.created_at < ?2 OR (i.created_at = ?2 AND i.id < ?3))
       ORDER BY i.created_at DESC, i.id DESC LIMIT ?4`,
    )
    .bind(viewerId, cursor?.k ?? null, cursor?.id ?? "", limit + 1)
    .all<InviteRow>();
  return results;
}

export type Event = { id: string; type: string; payload: string };

export const outboxIfTransition = (d1: D1Database, table: "direct_invites" | "meetups", rowId: string, tid: string, e: Event, now: number) =>
  d1
    .prepare(
      `INSERT INTO outbox (id, type, payload, created_at)
       SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM ${table} WHERE id = ?5 AND transition_id = ?6)`,
    )
    .bind(e.id, e.type, e.payload, now, rowId, tid);

/** 成立の後続の文：予定・参加者2人・MeetupConfirmed。誘いがこの遷移で confirmed になったときだけ書く */
export function meetupStatements(
  d1: D1Database,
  invite: { id: string; senderId: string; recipientId: string },
  meetup: { id: string; startsAt: number; endsAt: number },
  tid: string,
  event: Event,
  now: number,
) {
  return [
    d1
      .prepare(
        `INSERT INTO meetups (id, direct_invite_id, starts_at, ends_at, status, created_at)
         SELECT ?1, ?2, ?3, ?4, 'confirmed', ?5
         WHERE EXISTS (SELECT 1 FROM direct_invites WHERE id = ?2 AND status = 'confirmed' AND transition_id = ?6)`,
      )
      .bind(meetup.id, invite.id, meetup.startsAt, meetup.endsAt, now, tid),
    d1
      .prepare(
        `INSERT INTO meetup_participants (meetup_id, user_id)
         SELECT ?1, ?2 WHERE EXISTS (SELECT 1 FROM meetups WHERE id = ?1)
         UNION ALL
         SELECT ?1, ?3 WHERE EXISTS (SELECT 1 FROM meetups WHERE id = ?1)`,
      )
      .bind(meetup.id, invite.senderId, invite.recipientId),
    d1
      .prepare(
        `INSERT INTO outbox (id, type, payload, created_at)
         SELECT ?1, 'MeetupConfirmed', ?2, ?3 WHERE EXISTS (SELECT 1 FROM meetups WHERE id = ?4)`,
      )
      .bind(event.id, event.payload, now, meetup.id),
  ];
}

type InviteRef = { id: string; senderId: string; recipientId: string };

/** 返答の「行く」。pending で期限前のときだけ confirmed にし、予定を作る。遷移できたら true */
export async function acceptInvite(
  d1: D1Database,
  invite: InviteRef & { startsAt: number; endsAt: number },
  meetupId: string,
  event: Event,
  now: number,
) {
  const tid = crypto.randomUUID();
  const [updated] = await d1.batch([
    d1
      .prepare(
        `UPDATE direct_invites SET status = 'confirmed', responded_at = ?1, transition_id = ?2
         WHERE id = ?3 AND recipient_id = ?4 AND status = 'pending' AND expires_at > ?1
           AND NOT EXISTS (SELECT 1 FROM users WHERE id IN (sender_id, recipient_id) AND withdrawn_at IS NOT NULL)`,
      )
      .bind(now, tid, invite.id, invite.recipientId),
    ...meetupStatements(d1, invite, { id: meetupId, startsAt: invite.startsAt, endsAt: invite.endsAt }, tid, event, now),
  ]);
  return updated?.meta.changes === 1;
}

/** 返答の「今回は難しい」「この時間なら」。遷移できたら true */
export async function respondInvite(
  d1: D1Database,
  invite: InviteRef,
  next: { status: "declined" } | { status: "counter_proposed"; startsAt: number; endsAt: number },
  event: Event,
  now: number,
) {
  const tid = crypto.randomUUID();
  const counter = next.status === "counter_proposed" ? next : null;
  const [updated] = await d1.batch([
    d1
      .prepare(
        `UPDATE direct_invites
         SET status = ?1, counter_starts_at = ?2, counter_ends_at = ?3, responded_at = ?4, transition_id = ?5
         WHERE id = ?6 AND recipient_id = ?7 AND status = 'pending' AND expires_at > ?4`,
      )
      .bind(next.status, counter?.startsAt ?? null, counter?.endsAt ?? null, now, tid, invite.id, invite.recipientId),
    outboxIfTransition(d1, "direct_invites", invite.id, tid, event, now),
  ]);
  return updated?.meta.changes === 1;
}

/** 決定の「決める」。counter_proposed で代わりの時間の開始前のときだけ、代わりの時間で予定を作る */
export async function decideAccept(
  d1: D1Database,
  invite: InviteRef & { counterStartsAt: number; counterEndsAt: number },
  meetupId: string,
  event: Event,
  now: number,
) {
  const tid = crypto.randomUUID();
  const [updated] = await d1.batch([
    d1
      .prepare(
        `UPDATE direct_invites SET status = 'confirmed', decided_at = ?1, transition_id = ?2
         WHERE id = ?3 AND sender_id = ?4 AND status = 'counter_proposed' AND counter_starts_at > ?1
           AND NOT EXISTS (SELECT 1 FROM users WHERE id IN (sender_id, recipient_id) AND withdrawn_at IS NOT NULL)`,
      )
      .bind(now, tid, invite.id, invite.senderId),
    ...meetupStatements(
      d1,
      invite,
      { id: meetupId, startsAt: invite.counterStartsAt, endsAt: invite.counterEndsAt },
      tid,
      event,
      now,
    ),
  ]);
  return updated?.meta.changes === 1;
}

/** 決定の「見送る」 */
export async function decideSkip(d1: D1Database, invite: InviteRef, event: Event, now: number) {
  const tid = crypto.randomUUID();
  const [updated] = await d1.batch([
    d1
      .prepare(
        `UPDATE direct_invites SET status = 'skipped', decided_at = ?1, transition_id = ?2
         WHERE id = ?3 AND sender_id = ?4 AND status = 'counter_proposed' AND counter_starts_at > ?1`,
      )
      .bind(now, tid, invite.id, invite.senderId),
    outboxIfTransition(d1, "direct_invites", invite.id, tid, event, now),
  ]);
  return updated?.meta.changes === 1;
}

// 誘いの予定は誘いの、募集の予定は募集のエリア・ひとこと・リンクを返す
const MEETUP_COLUMNS = `m.id, m.direct_invite_id, m.broadcast_id, m.starts_at, m.ends_at, m.status, m.created_at,
  COALESCE(i.area, b.area) AS area, COALESCE(i.message, b.message) AS message, COALESCE(i.url, b.url) AS url,
  p.left_at AS my_left_at`;
const MEETUP_SOURCES = `LEFT JOIN direct_invites i ON i.id = m.direct_invite_id
       LEFT JOIN broadcasts b ON b.id = m.broadcast_id`;

/** 閲覧者が参加者の予定だけ（募集の予定から抜けた人も読める。状態は application で cancelled にする） */
export async function findMeetupFor(d1: D1Database, viewerId: string, id: string) {
  return d1
    .prepare(
      `SELECT ${MEETUP_COLUMNS} FROM meetups m
       JOIN meetup_participants p ON p.meetup_id = m.id AND p.user_id = ?2
       ${MEETUP_SOURCES}
       WHERE m.id = ?1`,
    )
    .bind(id, viewerId)
    .first<MeetupRow>();
}

/** これからの成立した予定。開始日時の古い順、同じなら id の昇順。limit + 1 件読む */
export async function listMeetups(
  d1: D1Database,
  viewerId: string,
  now: number,
  limit: number,
  cursor: { k: number; id: string } | null,
) {
  const { results } = await d1
    .prepare(
      `SELECT ${MEETUP_COLUMNS} FROM meetups m
       JOIN meetup_participants p ON p.meetup_id = m.id AND p.user_id = ?1 AND p.left_at IS NULL
       ${MEETUP_SOURCES}
       WHERE m.status = 'confirmed' AND m.ends_at > ?2
         AND (?3 IS NULL OR m.starts_at > ?3 OR (m.starts_at = ?3 AND m.id > ?4))
       ORDER BY m.starts_at, m.id LIMIT ?5`,
    )
    .bind(viewerId, now, cursor?.k ?? null, cursor?.id ?? "", limit + 1)
    .all<MeetupRow>();
  return results;
}

/** 予定ごとの参加者のID（募集の予定から抜けた人を除く） */
export async function participantsOf(d1: D1Database, meetupIds: string[]) {
  const map = new Map<string, string[]>();
  for (let i = 0; i < meetupIds.length; i += 90) {
    const ids = meetupIds.slice(i, i + 90);
    const { results } = await d1
      .prepare(
        `SELECT meetup_id, user_id FROM meetup_participants
         WHERE left_at IS NULL AND meetup_id IN (${ids.map((_, j) => `?${j + 1}`).join(", ")})`,
      )
      .bind(...ids)
      .all<{ meetup_id: string; user_id: string }>();
    for (const r of results) {
      const list = map.get(r.meetup_id) ?? [];
      list.push(r.user_id);
      map.set(r.meetup_id, list);
    }
  }
  return map;
}

/** 「やっぱり難しい」。参加者で、confirmed で開始前のときだけ。元の誘いも同じ batch で cancelled にする */
export async function cancelMeetup(d1: D1Database, viewerId: string, meetupId: string, event: Event, now: number) {
  const tid = crypto.randomUUID();
  const [updated] = await d1.batch([
    d1
      .prepare(
        `UPDATE meetups SET status = 'cancelled', cancelled_at = ?1, transition_id = ?2
         WHERE id = ?3 AND status = 'confirmed' AND starts_at > ?1
           AND EXISTS (SELECT 1 FROM meetup_participants WHERE meetup_id = ?3 AND user_id = ?4 AND left_at IS NULL)`,
      )
      .bind(now, tid, meetupId, viewerId),
    d1
      .prepare(
        `UPDATE direct_invites SET status = 'cancelled', transition_id = ?1
         WHERE status = 'confirmed'
           AND id = (SELECT direct_invite_id FROM meetups WHERE id = ?2 AND transition_id = ?1)`,
      )
      .bind(tid, meetupId),
    outboxIfTransition(d1, "meetups", meetupId, tid, event, now),
  ]);
  return updated?.meta.changes === 1;
}

/**
 * 募集の予定の「やっぱり難しい」（T-05 決定事項3）。押した人だけが抜け、募集者が抜けたとき、または残りが
 * 1人以下になったときは予定ごと取り消す。後続の文は left_transition_id／transition_id を EXISTS で確かめて書く
 */
export async function leaveMeetup(
  d1: D1Database,
  viewerId: string,
  meetupId: string,
  events: { cancelledId: string; leftId: string },
  now: number,
) {
  const tid = crypto.randomUUID();
  const occurredAt = new Date(now).toISOString();
  const [left] = await d1.batch([
    d1
      .prepare(
        `UPDATE meetup_participants SET left_at = ?1, left_transition_id = ?2
         WHERE meetup_id = ?3 AND user_id = ?4 AND left_at IS NULL
           AND EXISTS (SELECT 1 FROM meetups WHERE id = ?3 AND status = 'confirmed' AND starts_at > ?1
                       AND broadcast_id IS NOT NULL)`,
      )
      .bind(now, tid, meetupId, viewerId),
    d1
      .prepare(
        `UPDATE meetups SET status = 'cancelled', cancelled_at = ?1, transition_id = ?2
         WHERE id = ?3 AND status = 'confirmed'
           AND EXISTS (SELECT 1 FROM meetup_participants WHERE meetup_id = ?3 AND left_transition_id = ?2)
           AND ((SELECT owner_id FROM broadcasts WHERE id = meetups.broadcast_id) = ?4
                OR (SELECT COUNT(*) FROM meetup_participants WHERE meetup_id = ?3 AND left_at IS NULL) <= 1)`,
      )
      .bind(now, tid, meetupId, viewerId),
    // 予定ごと取り消したとき：この遷移の前に抜けていなかった人全員（押した人を含む）
    d1
      .prepare(
        `INSERT INTO outbox (id, type, payload, created_at)
         SELECT ?1, 'MeetupCancelled', json_object('meetupId', ?2, 'actorId', ?3,
           'participantIds', json((SELECT json_group_array(user_id) FROM meetup_participants
                                   WHERE meetup_id = ?2 AND (left_at IS NULL OR left_transition_id = ?4))),
           'occurredAt', ?5), ?6
         WHERE EXISTS (SELECT 1 FROM meetups WHERE id = ?2 AND transition_id = ?4)`,
      )
      .bind(events.cancelledId, meetupId, viewerId, tid, occurredAt, now),
    // 抜けただけのとき：残った人
    d1
      .prepare(
        `INSERT INTO outbox (id, type, payload, created_at)
         SELECT ?1, 'MeetupLeft', json_object('meetupId', ?2, 'actorId', ?3,
           'participantIds', json((SELECT json_group_array(user_id) FROM meetup_participants
                                   WHERE meetup_id = ?2 AND left_at IS NULL)),
           'occurredAt', ?5), ?6
         WHERE EXISTS (SELECT 1 FROM meetup_participants WHERE meetup_id = ?2 AND left_transition_id = ?4)
           AND NOT EXISTS (SELECT 1 FROM meetups WHERE id = ?2 AND transition_id = ?4)`,
      )
      .bind(events.leftId, meetupId, viewerId, tid, occurredAt, now),
  ]);
  return left?.meta.changes === 1;
}

// ---- カレンダー連携（T-06）から使う読み取り ----

export type MeetupForCalendarRow = {
  id: string;
  status: MeetupStatus;
  starts_at: number;
  ends_at: number;
  area: string | null;
  url: string | null;
};

/** 誘い・募集のリンク（閲覧者で絞らない。consumer が LinkAttached を処理するときだけ使う）。行がない・リンクがなければ null */
export async function linkOf(d1: D1Database, subject: { type: "direct_invite" | "broadcast"; id: string }) {
  const table = subject.type === "direct_invite" ? "direct_invites" : "broadcasts";
  const row = await d1.prepare(`SELECT url FROM ${table} WHERE id = ?1`).bind(subject.id).first<{ url: string | null }>();
  return row?.url ?? null;
}

/** 予定1つ（閲覧者で絞らない。consumer が payload の予定を読むときだけ使う） */
export async function findMeetupById(d1: D1Database, meetupId: string) {
  return d1
    .prepare(
      `SELECT m.id, m.status, m.starts_at, m.ends_at, COALESCE(i.area, b.area) AS area, COALESCE(i.url, b.url) AS url
       FROM meetups m ${MEETUP_SOURCES} WHERE m.id = ?1`,
    )
    .bind(meetupId)
    .first<MeetupForCalendarRow>();
}

/** 予定の参加者（抜けた人を含む） */
export async function allParticipantsOf(d1: D1Database, meetupId: string) {
  const { results } = await d1
    .prepare("SELECT user_id, left_at FROM meetup_participants WHERE meetup_id = ?1 ORDER BY user_id")
    .bind(meetupId)
    .all<{ user_id: string; left_at: number | null }>();
  return results;
}

/** 閲覧者が抜けていない参加者の予定だけ（.ics） */
export async function findMeetupForActiveParticipant(d1: D1Database, viewerId: string, meetupId: string) {
  return d1
    .prepare(
      `SELECT m.id, m.status, m.starts_at, m.ends_at, COALESCE(i.area, b.area) AS area, COALESCE(i.url, b.url) AS url
       FROM meetups m
       JOIN meetup_participants p ON p.meetup_id = m.id AND p.user_id = ?2 AND p.left_at IS NULL
       ${MEETUP_SOURCES}
       WHERE m.id = ?1`,
    )
    .bind(meetupId, viewerId)
    .first<MeetupForCalendarRow>();
}

/**
 * 自動の「今回は難しい」の対象（docs/specs/T-06-calendar.md）。受信者が userId、pending、返事の期限前、
 * 取り消しの前（occurredAt より前）に作られ、時間が ranges のどれかと1分以上重なる誘い
 */
export async function pendingInvitesOverlapping(
  d1: D1Database,
  userId: string,
  ranges: { startsAt: number; endsAt: number }[],
  createdBefore: number,
  now: number,
) {
  const { results } = await d1
    .prepare(
      `SELECT ${INVITE_COLUMNS} FROM direct_invites i
       WHERE i.recipient_id = ?1 AND i.status = 'pending' AND i.expires_at > ?3 AND i.created_at < ?4
         AND EXISTS (
           SELECT 1 FROM json_each(?2) r
           WHERE MIN(i.ends_at, json_extract(r.value, '$[1]')) - MAX(i.starts_at, json_extract(r.value, '$[0]')) >= 60000
         )`,
    )
    .bind(userId, JSON.stringify(ranges.map((r) => [r.startsAt, r.endsAt])), now, createdBefore)
    .all<InviteRow>();
  return results;
}

// ---- 通知（T-07）から使う読み取り（閲覧者で絞らない。consumer が payload の ID を読むときだけ使う） ----

export async function findBroadcastOwner(d1: D1Database, broadcastId: string) {
  const row = await d1.prepare("SELECT owner_id FROM broadcasts WHERE id = ?1").bind(broadcastId).first<{ owner_id: string }>();
  return row?.owner_id ?? null;
}

/** 予定を成立させた操作をした人：送信者が「決める」を押した（decided_at がある）なら送信者、そうでなければ受信者 */
export async function findInviteActor(d1: D1Database, inviteId: string) {
  const row = await d1
    .prepare("SELECT sender_id, recipient_id, decided_at FROM direct_invites WHERE id = ?1")
    .bind(inviteId)
    .first<{ sender_id: string; recipient_id: string; decided_at: number | null }>();
  if (!row) return null;
  return row.decided_at !== null ? row.sender_id : row.recipient_id;
}

export type SlotType = "direct_invite" | "counter" | "broadcast" | "meetup";

/**
 * お知らせ一覧の行に出す、予定の日付（開始。docs/specs/T-115-wording.md「1.」）。findSlotStart を種類ごとに1つの文でまとめて読む。
 * 返すのは「種類:ID」→ 開始（Unixミリ秒）。行がない・開始がないものは入れない。閲覧者で絞らない：閲覧者のお知らせの対象の ID だけを渡すこと
 */
export async function findSlotStarts(d1: D1Database, subjects: { type: SlotType; id: string }[]) {
  const sql: Record<SlotType, string> = {
    direct_invite: "SELECT id, starts_at AS s FROM direct_invites WHERE id IN (SELECT value FROM json_each(?1))",
    counter: "SELECT id, counter_starts_at AS s FROM direct_invites WHERE id IN (SELECT value FROM json_each(?1))",
    broadcast: "SELECT id, starts_at AS s FROM broadcasts WHERE id IN (SELECT value FROM json_each(?1))",
    meetup: "SELECT id, starts_at AS s FROM meetups WHERE id IN (SELECT value FROM json_each(?1))",
  };
  const starts = new Map<string, number>();
  const types = [...new Set(subjects.map((x) => x.type))];
  await Promise.all(
    types.map(async (type) => {
      const ids = [...new Set(subjects.filter((x) => x.type === type).map((x) => x.id))];
      const { results } = await d1.prepare(sql[type]).bind(JSON.stringify(ids)).all<{ id: string; s: number | null }>();
      for (const r of results) if (r.s !== null) starts.set(`${type}:${r.id}`, r.s);
    }),
  );
  return starts;
}

/**
 * お知らせのプッシュに出す日時（T-35。ロック画面に中身を出すと選んだ人だけ）。開始の時刻だけを返す。
 * counter は「この時間なら」の代わりの時間。行がなければ null
 */
export async function findSlotStart(
  d1: D1Database,
  subject: { type: "direct_invite" | "counter" | "broadcast" | "meetup"; id: string },
) {
  const sql = {
    direct_invite: "SELECT starts_at AS s FROM direct_invites WHERE id = ?1",
    counter: "SELECT counter_starts_at AS s FROM direct_invites WHERE id = ?1",
    broadcast: "SELECT starts_at AS s FROM broadcasts WHERE id = ?1",
    meetup: "SELECT starts_at AS s FROM meetups WHERE id = ?1",
  }[subject.type];
  const row = await d1.prepare(sql).bind(subject.id).first<{ s: number | null }>();
  return row?.s ?? null;
}

// ---- 会う前日・当日の知らせ（docs/specs/T-110-meetup-reminder.md） ----

/**
 * 知らせをまだ決めていない、これからの予定（開始が now より後で before より前）。開始の早い順、上限つき。
 * 閲覧者のいない定期処理だけが使う。インデックス meetups_starts_at の範囲で読む
 */
export async function meetupsToRemind(d1: D1Database, now: number, before: number, limit: number) {
  const { results } = await d1
    .prepare(
      `SELECT id, starts_at, created_at FROM meetups
       WHERE starts_at > ?1 AND starts_at < ?2 AND status = 'confirmed' AND reminder_handled_at IS NULL
       ORDER BY starts_at, id LIMIT ?3`,
    )
    .bind(now, before, limit)
    .all<{ id: string; starts_at: number; created_at: number }>();
  return results;
}

/**
 * 予定ごとの、抜けていない参加者（定期処理が知らせの行を作るときだけ使う）。
 * 退会した人は、後始末（予定から抜ける）の前でも除く（知らせの行を積まず、相手にも数えない。T-16）
 */
export async function activeParticipantsOf(d1: D1Database, meetupIds: string[]) {
  if (meetupIds.length === 0) return [];
  const { results } = await d1
    .prepare(
      `SELECT meetup_id, user_id FROM meetup_participants
       WHERE meetup_id IN (SELECT value FROM json_each(?1)) AND left_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = meetup_participants.user_id AND u.withdrawn_at IS NOT NULL)
       ORDER BY meetup_id, user_id`,
    )
    .bind(JSON.stringify(meetupIds))
    .all<{ meetup_id: string; user_id: string }>();
  return results;
}

/**
 * 知らせの outbox の行（参加者ごとの MeetupReminderDue）と、予定の印（reminder_handled_at）を、1つの batch（1つのトランザクション）で書く。
 * outbox の行は、印がまだなく、confirmed で、まだ始まっていない予定の、抜けていない参加者にだけ書く。そのあとで、知らせる予定と
 * 知らせないと決めた予定（skip）の両方に、印がまだないときだけ印を入れる（同時に動いた定期処理が同じ予定を積んでも、行は1人1つ）。
 * 行の一覧は [{ id, meetupId, userId }] の JSON 1つで渡す（バインド変数の数が人数で増えない）。書いた outbox の行の数
 */
export async function queueMeetupReminders(
  d1: D1Database,
  q: { rows: { id: string; meetupId: string; userId: string }[]; handled: string[]; now: number },
) {
  if (q.handled.length === 0) return 0;
  const [queued] = await d1.batch([
    d1
      .prepare(
        `INSERT INTO outbox (id, type, payload, created_at)
         SELECT json_extract(r.value, '$.id'), 'MeetupReminderDue',
           json_object('userId', p.user_id, 'meetupId', m.id, 'occurredAt', ?2), ?3
         FROM json_each(?1) r
         JOIN meetups m ON m.id = json_extract(r.value, '$.meetupId')
         JOIN meetup_participants p
           ON p.meetup_id = m.id AND p.user_id = json_extract(r.value, '$.userId') AND p.left_at IS NULL
         WHERE m.status = 'confirmed' AND m.reminder_handled_at IS NULL AND m.starts_at > ?3
           AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = p.user_id AND u.withdrawn_at IS NOT NULL)`,
      )
      .bind(JSON.stringify(q.rows), new Date(q.now).toISOString(), q.now),
    d1
      .prepare(
        `UPDATE meetups SET reminder_handled_at = ?2
         WHERE id IN (SELECT value FROM json_each(?1)) AND status = 'confirmed' AND reminder_handled_at IS NULL`,
      )
      .bind(JSON.stringify(q.handled), q.now),
  ]);
  return queued?.meta.changes ?? 0;
}

/**
 * 知らせを届ける相手の、その予定（閲覧者＝受け取り手が抜けていない参加者のときだけ）。状態・開始と、ほかの抜けていない参加者。
 * 受け取り手が参加者でない・抜けた・予定がないときは null
 */
export async function findReminderTarget(d1: D1Database, viewerId: string, meetupId: string) {
  const row = await d1
    .prepare(
      `SELECT m.status, m.starts_at FROM meetups m
       JOIN meetup_participants p ON p.meetup_id = m.id AND p.user_id = ?2 AND p.left_at IS NULL
       WHERE m.id = ?1 AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = p.user_id AND u.withdrawn_at IS NOT NULL)`,
    )
    .bind(meetupId, viewerId)
    .first<{ status: MeetupStatus; starts_at: number }>();
  if (!row) return null;
  const { results } = await d1
    .prepare(
      `SELECT user_id FROM meetup_participants
       WHERE meetup_id = ?1 AND user_id <> ?2 AND left_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = meetup_participants.user_id AND u.withdrawn_at IS NOT NULL)
       ORDER BY user_id`,
    )
    .bind(meetupId, viewerId)
    .all<{ user_id: string }>();
  return { status: row.status, startsAt: row.starts_at, others: results.map((r) => r.user_id) };
}

// ---- 退会の後始末（T-16） ----

async function idsOf(d1: D1Database, sql: string, ...binds: unknown[]) {
  const { results } = await d1.prepare(sql).bind(...binds).all<{ id: string }>();
  return results.map((r) => r.id);
}

/** 退会した人が参加者（抜けていない）で、開始が now より後の confirmed の予定 */
export function upcomingMeetupsToCancel(d1: D1Database, userId: string, now: number, limit: number) {
  return idsOf(
    d1,
    `SELECT m.id FROM meetups m JOIN meetup_participants p ON p.meetup_id = m.id
     WHERE p.user_id = ?1 AND p.left_at IS NULL AND m.status = 'confirmed' AND m.starts_at > ?2
     ORDER BY m.starts_at, m.id LIMIT ?3`,
    userId,
    now,
    limit,
  );
}

/** 退会した人が受信者の、期限前の pending */
export function receivedPendingInvites(d1: D1Database, userId: string, now: number, limit: number) {
  return idsOf(
    d1,
    `SELECT id FROM direct_invites WHERE recipient_id = ?1 AND status = 'pending' AND expires_at > ?2
     ORDER BY expires_at, id LIMIT ?3`,
    userId,
    now,
    limit,
  );
}

/** 送った pending・募集者の open の打ち切りと、counter_proposed の skipped（通知なし。どれも期限前のものだけ） */
export function withdrawalCloseStatements(d1: D1Database, userId: string, now: number): D1PreparedStatement[] {
  return [
    d1
      .prepare("UPDATE direct_invites SET expires_at = ?2 WHERE sender_id = ?1 AND status = 'pending' AND expires_at > ?2")
      .bind(userId, now),
    // 退会した人が送信者の counter_proposed は、決める人がいなくなるので skipped（受信者には「見送りになりました」）。
    // 退会した人が受信者のものは触らない（送信者に「見送りました」と出さない。代わりの時間の開始で期限切れになる。
    // それまでの「決める」は、退会した人を含むので409）
    d1
      .prepare(
        `UPDATE direct_invites SET status = 'skipped', decided_at = ?2
         WHERE sender_id = ?1 AND status = 'counter_proposed' AND counter_starts_at > ?2`,
      )
      .bind(userId, now),
    // 募集者の退会による打ち切りは、期限前の decided の募集にも行う（status は変えない）。open だけを締めると、
    // 参加者でない宛先の人に、決まったかどうか（誰かが応じたかどうか）が伝わる（T-16 決定事項11。pryusei/kokohima-app#112）
    d1
      .prepare("UPDATE broadcasts SET expires_at = ?2 WHERE owner_id = ?1 AND status IN ('open', 'decided') AND expires_at > ?2")
      .bind(userId, now),
  ];
}

/** 退会した人が送った誘い・作った募集の、書いた内容（エリア・ひとこと・リンク）を消す */
export function withdrawalEraseContentStatements(d1: D1Database, userId: string): D1PreparedStatement[] {
  return [
    d1.prepare("UPDATE direct_invites SET area = NULL, message = NULL, url = NULL WHERE sender_id = ?").bind(userId),
    d1.prepare("UPDATE broadcasts SET area = NULL, message = NULL, url = NULL WHERE owner_id = ?").bind(userId),
  ];
}

// ---- 終わった誘いの掃除（docs/specs/T-17-retention.md「2.」） ----

/**
 * 時間の終わり（代わりの時間があれば、その終わりも）が cutoff より前の誘いを消す（上限つき）。状態では絞らない。
 * 予定・参加者・.ics の鍵・リンクの参照は外部キーの CASCADE で一緒に消える。消した数
 */
export async function deleteInvitesEndedBefore(d1: D1Database, cutoff: number, limit: number) {
  const r = await d1
    .prepare(
      `DELETE FROM direct_invites WHERE id IN (
         SELECT id FROM direct_invites
         WHERE ends_at < ?1 AND (counter_ends_at IS NULL OR counter_ends_at < ?1)
         ORDER BY ends_at LIMIT ?2
       )`,
    )
    .bind(cutoff, limit)
    .run();
  return r.meta.changes;
}
