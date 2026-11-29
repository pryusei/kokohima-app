import type { StoredStatus } from "../domain/directInvite";
import { linkAttached, meetupStatements, oldestSentSql, outboxIfTransition, sentCountSql, type Event } from "./repository";

// 誘いのリンクの永続化（docs/specs/T-37-invite-from-invitation.md「データ」「振る舞い」）。
// 送り手の操作は送り手の ID を条件に入れる。受け手の操作はトークンのハッシュと閲覧者の ID を UPDATE の条件に入れる。
// 返事の batch の後続の文は「この返事で書いた claim_id がそこにあるか」を EXISTS で見て書く（changes() は使わない）

export type LinkInviteRow = {
  id: string;
  sender_id: string;
  starts_at: number;
  ends_at: number;
  area: string | null;
  message: string | null;
  url: string | null;
  expires_at: number;
  revoked_at: number | null;
  claimed_at: number | null;
  created_at: number;
};

const COLUMNS = "id, sender_id, starts_at, ends_at, area, message, url, expires_at, revoked_at, claimed_at, created_at";

/** 返事待ちのリンクの数（?S 送り手、?N 現在） */
const pendingCountSql = (s: number, n: number) =>
  `(SELECT COUNT(*) FROM link_invites WHERE sender_id = ?${s} AND claimed_at IS NULL AND revoked_at IS NULL AND expires_at > ?${n})`;

export type NewLinkInvite = {
  id: string;
  senderId: string;
  tokenHash: string;
  startsAt: number;
  endsAt: number;
  area: string | null;
  message: string | null;
  url: string | null;
  expiresAt: number;
  now: number;
};

/**
 * 上限（24時間の送信と、返事待ちの本数）を、追加と同じ1つの文で数えて書く（同時に送られても超えない）。
 * 送り手が退会していれば書かない。outbox には何も書かない。追加できたら true
 */
export async function insertLinkInvite(
  d1: D1Database,
  row: NewLinkInvite,
  limits: { since: number; sendLimit: number; pendingLimit: number },
) {
  const r = await d1
    .prepare(
      `INSERT INTO link_invites (id, sender_id, token_hash, starts_at, ends_at, area, message, url, expires_at, created_at)
       SELECT ?2, ?1, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10
       WHERE ${sentCountSql(1, 11)} < ?12
         AND ${pendingCountSql(1, 10)} < ?13
         AND EXISTS (SELECT 1 FROM users WHERE id = ?1 AND withdrawn_at IS NULL)`,
    )
    .bind(
      row.senderId,
      row.id,
      row.tokenHash,
      row.startsAt,
      row.endsAt,
      row.area,
      row.message,
      row.url,
      row.expiresAt,
      row.now,
      limits.since,
      limits.sendLimit,
      limits.pendingLimit,
    )
    .run();
  return r.meta.changes === 1;
}

/** 追加が0行だったときに、どちらの上限かと Retry-After の元を読み直す */
export async function diagnoseLinkInviteLimits(d1: D1Database, senderId: string, since: number, now: number) {
  const r = await d1
    .prepare(
      `SELECT ${sentCountSql(1, 2)} AS sent, ${oldestSentSql(1, 2)} AS oldest, ${pendingCountSql(1, 3)} AS pending,
         (SELECT MIN(expires_at) FROM link_invites
          WHERE sender_id = ?1 AND claimed_at IS NULL AND revoked_at IS NULL AND expires_at > ?3) AS earliest`,
    )
    .bind(senderId, since, now)
    .first<{ sent: number; oldest: number | null; pending: number; earliest: number | null }>();
  return { sent: r?.sent ?? 0, oldest: r?.oldest ?? null, pending: r?.pending ?? 0, earliest: r?.earliest ?? null };
}

/** 送り手の返事待ちのリンク（作成日時の新しい順、同じなら id の降順）。limit + 1 件読む */
export async function listPendingLinkInvites(
  d1: D1Database,
  senderId: string,
  now: number,
  limit: number,
  cursor: { k: number; id: string } | null,
) {
  const { results } = await d1
    .prepare(
      `SELECT ${COLUMNS} FROM link_invites
       WHERE sender_id = ?1 AND claimed_at IS NULL AND revoked_at IS NULL AND expires_at > ?2
         AND (?3 IS NULL OR created_at < ?3 OR (created_at = ?3 AND id < ?4))
       ORDER BY created_at DESC, id DESC LIMIT ?5`,
    )
    .bind(senderId, now, cursor?.k ?? null, cursor?.id ?? "", limit + 1)
    .all<LinkInviteRow>();
  return results;
}

/** 送り手のリンクだけ（無効化の読み直し） */
export async function findOwnLinkInvite(d1: D1Database, senderId: string, id: string) {
  return d1
    .prepare(`SELECT ${COLUMNS} FROM link_invites WHERE id = ?1 AND sender_id = ?2`)
    .bind(id, senderId)
    .first<LinkInviteRow>();
}

/** 送り手の返事待ちのリンクを無効にし、中身を消す。無効にできたら true */
export async function revokeOwnLinkInvite(d1: D1Database, senderId: string, id: string, now: number) {
  const r = await d1
    .prepare(
      `UPDATE link_invites SET revoked_at = ?3, area = NULL, message = NULL, url = NULL
       WHERE id = ?1 AND sender_id = ?2 AND claimed_at IS NULL AND revoked_at IS NULL`,
    )
    .bind(id, senderId, now)
    .run();
  return r.meta.changes === 1;
}

/** 全端末ログアウト（決めたこと15）：送り手の返事待ちのリンクをすべて無効にし、中身を消す */
export async function revokeAllPendingLinkInvites(d1: D1Database, senderId: string, now: number) {
  await d1
    .prepare(
      `UPDATE link_invites SET revoked_at = ?2, area = NULL, message = NULL, url = NULL
       WHERE sender_id = ?1 AND claimed_at IS NULL AND revoked_at IS NULL`,
    )
    .bind(senderId, now)
    .run();
}

/** トークンのハッシュでリンクを引く（ID では引かない）。送り手が退会していれば null */
export async function findLinkInviteByTokenHash(d1: D1Database, tokenHash: string) {
  return d1
    .prepare(
      `SELECT ${COLUMNS} FROM link_invites l
       WHERE token_hash = ?1 AND NOT EXISTS (SELECT 1 FROM users WHERE id = l.sender_id AND withdrawn_at IS NOT NULL)`,
    )
    .bind(tokenHash)
    .first<LinkInviteRow>();
}

/** 同じ batch の後続の文の WHERE に入れる条件と、その中の `?` に順に当てる値（social の friendshipEstablishStatements の guard と同じ形） */
type Guard = { sql: string; values: unknown[] };

export type Claim = {
  linkInviteId: string;
  tokenHash: string;
  senderId: string;
  viewerId: string;
  inviteId: string;
  status: Extract<StoredStatus, "confirmed" | "declined" | "counter_proposed">;
  counter: { startsAt: number; endsAt: number } | null;
  /** 成立（accept）のときの予定。時間はリンクのもの */
  meetup: { id: string; startsAt: number; endsAt: number; event: Event } | null;
  /** 送り手あての知らせ（DirectInviteDeclined・DirectInviteCounterProposed）。accept は meetup の MeetupConfirmed */
  event: Event | null;
  hasUrl: boolean;
  now: number;
};

/** この返事で使い切ったか（後続の文の条件。changes() の代わり） */
export const claimedBy = (linkInviteId: string, claimId: string): Guard => ({
  sql: "EXISTS (SELECT 1 FROM link_invites WHERE id = ? AND claim_id = ?)",
  values: [linkInviteId, claimId],
});

/**
 * 友達になる文（social の friendshipEstablishStatements）の条件：この返事で使い切った、かつ送り手から閲覧者への行がまだない
 * （すでに友達なら FriendshipEstablished を書かない。「振る舞い 3.」の手順5の4）。
 * friendshipEstablishStatements は送り手側の行を最後に書くので、それまでの文ではこの条件は変わらない
 */
export const befriendGuard = (linkInviteId: string, claimId: string, senderId: string, viewerId: string): Guard => {
  const claimed = claimedBy(linkInviteId, claimId);
  return {
    sql: `${claimed.sql} AND NOT EXISTS (SELECT 1 FROM friendships WHERE user_id = ? AND friend_id = ?)`,
    values: [...claimed.values, senderId, viewerId],
  };
};

/**
 * 返事（「振る舞い 3.」の手順5）。1つの batch で、使い切る → 誘い → 予定 → 友達 → outbox → 中身を消す。
 * friendship は befriendGuard を条件にした友達になる文（social の friendshipEstablishStatements）。
 * noBlock は social の noBlockBetween（2つの式の間にブロックがない条件の文字列を作る）。使い切れたら true
 */
export async function claimLinkInvite(
  d1: D1Database,
  claim: Claim,
  claimId: string,
  noBlock: (a: string, b: string) => string,
  friendship: D1PreparedStatement[],
) {
  const { now } = claim;
  const tid = crypto.randomUUID();
  const statements: D1PreparedStatement[] = [
    // 1. 使い切る（中身はまだ消さない）
    d1
      .prepare(
        `UPDATE link_invites SET claimed_at = ?1, claim_id = ?2
         WHERE id = ?3 AND token_hash = ?4 AND sender_id = ?5 AND claimed_at IS NULL AND revoked_at IS NULL AND expires_at > ?1
           AND sender_id <> ?6
           AND NOT EXISTS (SELECT 1 FROM users WHERE id IN (?5, ?6) AND withdrawn_at IS NOT NULL)
           AND ${noBlock("?6", "?5")}`,
      )
      .bind(now, claimId, claim.linkInviteId, claim.tokenHash, claim.senderId, claim.viewerId),
    // 2. 誘い（中身はリンクから写す）。受け手はいつも閲覧者。from_link = 1 で送信の上限に二重に数えない
    d1
      .prepare(
        `INSERT INTO direct_invites
           (id, sender_id, recipient_id, kind, starts_at, ends_at, area, message, url, status, expires_at,
            counter_starts_at, counter_ends_at, responded_at, transition_id, created_at, from_link)
         SELECT ?, sender_id, ?, 'kokodou', starts_at, ends_at, area, message, url, ?, expires_at, ?, ?, ?, ?, ?, 1
         FROM link_invites WHERE id = ? AND claim_id = ?`,
      )
      .bind(
        claim.inviteId,
        claim.viewerId,
        claim.status,
        claim.counter?.startsAt ?? null,
        claim.counter?.endsAt ?? null,
        now,
        tid,
        now,
        claim.linkInviteId,
        claimId,
      ),
  ];
  // 3. 成立なら予定と参加者2人と MeetupConfirmed（誘いがこの遷移で confirmed になったときだけ）
  if (claim.meetup) {
    statements.push(
      ...meetupStatements(
        d1,
        { id: claim.inviteId, senderId: claim.senderId, recipientId: claim.viewerId },
        { id: claim.meetup.id, startsAt: claim.meetup.startsAt, endsAt: claim.meetup.endsAt },
        tid,
        claim.meetup.event,
        now,
      ),
    );
  }
  // 4. 友達になる
  statements.push(...friendship);
  // 5. 送り手への知らせと、リンクのプレビューの取得のきっかけ（DirectInviteSent は書かない）
  if (claim.event) statements.push(outboxIfTransition(d1, "direct_invites", claim.inviteId, tid, claim.event, now));
  if (claim.hasUrl) statements.push(linkAttached(d1, "direct_invites", "direct_invite", claim.inviteId, now));
  // 6. 最後に中身を消し、できた誘いを指す（同じ batch の前の文が中身を読み終わってから）
  statements.push(
    d1
      .prepare("UPDATE link_invites SET direct_invite_id = ?, area = NULL, message = NULL, url = NULL WHERE id = ? AND claim_id = ?")
      .bind(claim.inviteId, claim.linkInviteId, claimId),
  );
  const [claimed] = await d1.batch(statements);
  return claimed?.meta.changes === 1;
}

/** 退会（T-16 入口を止める段）：送り手のリンクをすべて消す文（返事待ちのリンクも使えなくなる） */
export function withdrawalPurgeLinkInviteStatements(d1: D1Database, userId: string): D1PreparedStatement[] {
  return [d1.prepare("DELETE FROM link_invites WHERE sender_id = ?1").bind(userId)];
}

/**
 * 掃除（T-17「1.」）：返事が来た・無効にした・期限が過ぎたリンクのうち、作ってから keepMs を過ぎたものを消す（上限つき）。
 * 返事待ちで期限前のものは消さない。消した数
 */
export async function deleteFinishedLinkInvites(d1: D1Database, now: number, keepMs: number, limit: number) {
  const r = await d1
    .prepare(
      `DELETE FROM link_invites WHERE id IN (
         SELECT id FROM link_invites
         WHERE created_at < ?1 AND (claimed_at IS NOT NULL OR revoked_at IS NOT NULL OR expires_at <= ?2)
         LIMIT ?3
       )`,
    )
    .bind(now - keepMs, now, limit)
    .run();
  return r.meta.changes;
}
