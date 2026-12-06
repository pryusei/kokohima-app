import { RING_MAX_MEMBERS } from "../domain/ring";
import { friendshipEstablishStatements, noBlockBetween } from "./repository";

// 輪のリンクの D1 アクセス（docs/specs/T-38-ring-link.md「データ」「振る舞い」）
// 作った人の操作は rings.owner_id = 閲覧者、入った人の操作は ring_members.user_id = 閲覧者 を、必ず SQL の条件に入れる

/** 輪が有効か（止めていない・期限内・作った人が退会していない）。r は rings の別名 */
const RING_OPEN = (now: string) =>
  `r.revoked_at IS NULL AND r.expires_at > ${now} AND EXISTS (SELECT 1 FROM users o WHERE o.id = r.owner_id AND o.withdrawn_at IS NULL)`;

/**
 * その輪で、組（a・b）に解除の記録（T-89）がないことの条件。ring・a・b は呼び出し側の文の中の式（値の番号か列の名前）。
 * 組は ID の小さいほう・大きいほうで引くので、どちらが解除したかによらない（docs/specs/T-89-ring-rejoin-session.md 決めたこと4）
 */
const noRingUnfriendRecord = (ring: string, a: string, b: string) =>
  `NOT EXISTS (SELECT 1 FROM ring_unfriended_pairs WHERE ring_id = ${ring} AND user_low = MIN(${a}, ${b}) AND user_high = MAX(${a}, ${b}))`;

/**
 * 解除（T-02）・ブロック（T-33）の batch に足す文（docs/specs/T-89-ring-rejoin-session.md「データ」）：
 * 2人（a・b）がどちらも行を持つ輪（抜けた・外された行も含む）のすべてに、組の記録を書く。すでにあれば何もしない。
 * requireFriendship：a 側の friendships の行があるときだけ書く（解除。batch の中で友達の行を消す文より前に置く）
 */
export function ringUnfriendRecordStatement(d1: D1Database, a: string, b: string, opts: { requireFriendship: boolean }) {
  const friendship = opts.requireFriendship ? "AND EXISTS (SELECT 1 FROM friendships WHERE user_id = ?1 AND friend_id = ?2)" : "";
  return d1
    .prepare(
      `INSERT OR IGNORE INTO ring_unfriended_pairs (ring_id, user_low, user_high)
       SELECT ma.ring_id, MIN(?1, ?2), MAX(?1, ?2)
       FROM ring_members ma JOIN ring_members mb ON mb.ring_id = ma.ring_id AND mb.user_id = ?2
       WHERE ma.user_id = ?1 AND ?1 <> ?2 ${friendship}`,
    )
    .bind(a, b);
}

// ---- 作る ----

/**
 * 輪を作り、作った人を connects = 1 で入れ、作った記録（ring_link_issues）を1行書く（1つの batch）。
 * 直近24時間の招待リンクと ring_link_issues の本数が limit 未満のときだけ（同時に送られても超えない。T-38 決めたこと10）。
 * rings の行では数えない（グループをなくしても本数は戻らない。docs/specs/T-68-ring-group.md「データ」）。作れたら true
 */
export async function insertRingWithinLimit(
  d1: D1Database,
  row: { id: string; ownerId: string; name: string; tokenHash: string; expiresAt: number; createdAt: number; ownerRef: string },
  since: number,
  limit: number,
) {
  const [inserted] = await d1.batch([
    d1
      .prepare(
        `INSERT INTO rings (id, owner_id, name, token_hash, expires_at, created_at)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6
         WHERE ((SELECT COUNT(*) FROM invite_links WHERE owner_id = ?2 AND created_at > ?7)
             + (SELECT COUNT(*) FROM ring_link_issues WHERE owner_id = ?2 AND created_at > ?7)) < ?8
           AND EXISTS (SELECT 1 FROM users WHERE id = ?2 AND withdrawn_at IS NULL)`,
      )
      .bind(row.id, row.ownerId, row.name, row.tokenHash, row.expiresAt, row.createdAt, since, limit),
    d1
      .prepare(
        `INSERT INTO ring_members (ring_id, user_id, ref, connects, joined_at)
         SELECT ?1, ?2, ?3, 1, ?4 WHERE EXISTS (SELECT 1 FROM rings WHERE id = ?1 AND owner_id = ?2)`,
      )
      .bind(row.id, row.ownerId, row.ownerRef, row.createdAt),
    // 作った記録。グループの id を記録の id にする（rings が書けたときだけ）
    d1
      .prepare(
        `INSERT INTO ring_link_issues (id, owner_id, created_at)
         SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM rings WHERE id = ?1 AND owner_id = ?2)`,
      )
      .bind(row.id, row.ownerId, row.createdAt),
  ]);
  return inserted?.meta.changes === 1;
}

// ---- 開く・入る ----

export type RingRow = {
  id: string;
  ownerId: string;
  name: string;
  expiresAt: number;
  revokedAt: number | null;
  ownerWithdrawn: boolean;
  seats: number;
};

/** トークンのハッシュで輪を引く（ID では引かない） */
export async function findRingByTokenHash(d1: D1Database, tokenHash: string): Promise<RingRow | null> {
  const r = await d1
    .prepare(
      `SELECT r.id, r.owner_id, r.name, r.expires_at, r.revoked_at,
         EXISTS (SELECT 1 FROM users o WHERE o.id = r.owner_id AND o.withdrawn_at IS NOT NULL) AS owner_withdrawn,
         (SELECT COUNT(*) FROM ring_members m WHERE m.ring_id = r.id AND m.removed_at IS NULL) AS seats
       FROM rings r WHERE r.token_hash = ?1`,
    )
    .bind(tokenHash)
    .first<{ id: string; owner_id: string; name: string; expires_at: number; revoked_at: number | null; owner_withdrawn: number; seats: number }>();
  if (!r) return null;
  return {
    id: r.id,
    ownerId: r.owner_id,
    name: r.name,
    expiresAt: r.expires_at,
    revokedAt: r.revoked_at,
    ownerWithdrawn: r.owner_withdrawn === 1,
    seats: r.seats,
  };
}

export type ViewerInRing = { removed: boolean; active: boolean; left: boolean; blockedWithOwner: boolean; unfriendedWithOwner: boolean };

/** 閲覧者とこの輪の関係（外された・今も入っている・抜けた・作った人とのブロック・作った人との解除の記録） */
export async function viewerInRing(d1: D1Database, ringId: string, viewerId: string): Promise<ViewerInRing> {
  const row = await d1
    .prepare(
      `SELECT
         EXISTS (SELECT 1 FROM ring_members WHERE ring_id = ?1 AND user_id = ?2 AND removed_at IS NOT NULL) AS removed,
         EXISTS (SELECT 1 FROM ring_members WHERE ring_id = ?1 AND user_id = ?2 AND left_at IS NULL AND removed_at IS NULL) AS active,
         EXISTS (SELECT 1 FROM ring_members WHERE ring_id = ?1 AND user_id = ?2 AND left_at IS NOT NULL AND removed_at IS NULL) AS left_ring,
         NOT (SELECT ${noBlockBetween("?2", "r.owner_id")} FROM rings r WHERE r.id = ?1) AS blocked,
         NOT (SELECT ${noRingUnfriendRecord("r.id", "?2", "r.owner_id")} FROM rings r WHERE r.id = ?1) AS unfriended`,
    )
    .bind(ringId, viewerId)
    .first<{ removed: number; active: number; left_ring: number; blocked: number; unfriended: number }>();
  return {
    removed: row?.removed === 1,
    active: row?.active === 1,
    left: row?.left_ring === 1,
    blockedWithOwner: row?.blocked === 1,
    unfriendedWithOwner: row?.unfriended === 1,
  };
}

/**
 * lookup で見せる輪の人：作った人と閲覧者を除き、「この輪の人と友達になる」で入って今も入っている人（入った日時の古い順）。
 * viewerId があれば、閲覧者との間にどちらかの向きのブロックがある人と、閲覧者との組にこの輪の解除の記録がある人（T-89）も除く
 */
export async function lookupMembers(d1: D1Database, ringId: string, viewerId: string | null) {
  const viewerCondition = viewerId
    ? `AND m.user_id <> ?2 AND ${noBlockBetween("?2", "m.user_id")} AND ${noRingUnfriendRecord("?1", "?2", "m.user_id")}`
    : "";
  const stmt = d1.prepare(
    `SELECT m.ref, m.user_id FROM ring_members m JOIN rings r ON r.id = m.ring_id
     WHERE m.ring_id = ?1 AND m.user_id <> r.owner_id AND m.connects = 1 AND m.left_at IS NULL AND m.removed_at IS NULL
       ${viewerCondition}
     ORDER BY m.joined_at ASC, m.ref ASC`,
  );
  const { results } = await (viewerId ? stmt.bind(ringId, viewerId) : stmt.bind(ringId)).all<{ ref: string; user_id: string }>();
  return results.map((r) => ({ ref: r.ref, userId: r.user_id }));
}

/**
 * join の前に、本文の ref をこの輪の行と突き合わせる（抜けた・外された・connects = 0 の行も読む）。
 * blocked は閲覧者との間にどちらかの向きのブロックがあるか、unfriended は閲覧者との組にこの輪の解除の記録があるか（T-89）。
 * 誰と友達になるかは domain の connectTargets が決め、守りは joinInBatch の SQL
 */
export async function membersByRefs(d1: D1Database, ringId: string, viewerId: string, refs: string[]) {
  if (refs.length === 0) return [];
  const { results } = await d1
    .prepare(
      `SELECT user_id, ref, connects, left_at IS NOT NULL AS left_, removed_at IS NOT NULL AS removed_,
         NOT (${noBlockBetween("?2", "user_id")}) AS blocked,
         NOT (${noRingUnfriendRecord("?1", "?2", "user_id")}) AS unfriended
       FROM ring_members
       WHERE ring_id = ?1 AND ref IN (SELECT value FROM json_each(?3))`,
    )
    .bind(ringId, viewerId, JSON.stringify(refs))
    .all<{ user_id: string; ref: string; connects: number; left_: number; removed_: number; blocked: number; unfriended: number }>();
  return results.map((r) => ({
    userId: r.user_id,
    ref: r.ref,
    connects: r.connects === 1,
    left: r.left_ === 1,
    removed: r.removed_ === 1,
    blocked: r.blocked === 1,
    unfriended: r.unfriended === 1,
  }));
}

export type JoinOutcome = { kind: "joined"; newFriendIds: string[] } | { kind: "already_member" } | { kind: "unusable" };

/**
 * 輪に入る（「振る舞い 3.」の5）。1つの batch で：
 * 1. 閲覧者の行を入れる（抜けた行があれば戻す）。新しい ref が効いたかの印になる
 * 2. 友達になる相手（作った人と、memberRefs のうち今も connects = 1 で入っている人。閲覧者とのブロック・前から友達の人・
 *    閲覧者との組にこの輪の解除の記録がある人（T-89）を除く）について、
 *    ring_connections に両方向の行を join_id つきで書く
 * 3. join_id の組ごとに、両方向の friendships と FriendshipEstablished を2件（閲覧者あては quiet）
 * candidateIds は domain の connectTargets の結果。2 の文はこの中から SQL の条件を満たす人だけに書き、3 の文は 2 の行があるかで決まる
 */
export async function joinInBatch(
  d1: D1Database,
  params: {
    ringId: string;
    tokenHash: string;
    viewerId: string;
    connects: boolean;
    memberRefs: string[];
    candidateIds: string[];
    now: number;
  },
): Promise<JoinOutcome> {
  const { ringId, tokenHash, viewerId, connects, memberRefs, candidateIds, now } = params;
  const ref = crypto.randomUUID();
  const joinId = crypto.randomUUID();
  // 2 の文と 3 の文に同じ相手を渡す（domain が決めた相手のうち、SQL の条件を満たす人だけに書く）
  const targetIds = [...new Set(candidateIds)].filter((id) => id !== viewerId);
  // 輪が有効で、作った人との間にブロックも解除の記録（T-89 決めたこと3）もない（1つの文の中で確かめる）
  const ringOk = `EXISTS (SELECT 1 FROM rings r WHERE r.id = ?1 AND r.token_hash = ?2 AND ${RING_OPEN("?3")}
      AND ${noBlockBetween("?4", "r.owner_id")} AND ${noRingUnfriendRecord("r.id", "?4", "r.owner_id")})
    AND EXISTS (SELECT 1 FROM users v WHERE v.id = ?4 AND v.withdrawn_at IS NULL)`;
  const results = await d1.batch([
    // 抜けた行を戻す（人数の条件はなし。席はもう持っている。決めたこと18）
    d1
      .prepare(
        `UPDATE ring_members SET left_at = NULL, connects = ?5, ref = ?6, joined_at = ?3
         WHERE ring_id = ?1 AND user_id = ?4 AND left_at IS NOT NULL AND removed_at IS NULL AND ${ringOk}`,
      )
      .bind(ringId, tokenHash, now, viewerId, connects ? 1 : 0, ref),
    d1
      .prepare(
        `INSERT INTO ring_members (ring_id, user_id, ref, connects, joined_at)
         SELECT ?1, ?4, ?6, ?5, ?3
         WHERE ${ringOk}
           AND (SELECT COUNT(*) FROM ring_members WHERE ring_id = ?1 AND removed_at IS NULL) < ?7
           AND NOT EXISTS (SELECT 1 FROM ring_members WHERE ring_id = ?1 AND user_id = ?4)`,
      )
      .bind(ringId, tokenHash, now, viewerId, connects ? 1 : 0, ref, RING_MAX_MEMBERS),
    d1
      .prepare(
        `WITH targets(id) AS (
           SELECT owner_id FROM rings WHERE id = ?1
           UNION
           SELECT m.user_id FROM ring_members m
           WHERE ?5 = 1 AND m.ring_id = ?1 AND m.ref IN (SELECT value FROM json_each(?6))
             AND m.connects = 1 AND m.left_at IS NULL AND m.removed_at IS NULL
         ), eligible(id) AS (
           SELECT t.id FROM targets t
           WHERE t.id <> ?2
             AND t.id IN (SELECT value FROM json_each(?8))
             AND EXISTS (SELECT 1 FROM ring_members me WHERE me.ring_id = ?1 AND me.user_id = ?2 AND me.ref = ?3)
             AND NOT EXISTS (SELECT 1 FROM friendships f WHERE f.user_id = ?2 AND f.friend_id = t.id)
             AND EXISTS (SELECT 1 FROM users u WHERE u.id = t.id AND u.withdrawn_at IS NULL)
             AND ${noBlockBetween("?2", "t.id")}
             AND ${noRingUnfriendRecord("?1", "?2", "t.id")}
         )
         INSERT OR IGNORE INTO ring_connections (ring_id, user_id, friend_id, join_id, created_at)
         SELECT ?1, ?2, id, ?4, ?7 FROM eligible
         UNION ALL
         SELECT ?1, id, ?2, ?4, ?7 FROM eligible`,
      )
      .bind(ringId, viewerId, ref, joinId, connects ? 1 : 0, JSON.stringify(memberRefs), now, JSON.stringify(targetIds)),
    ...targetIds.flatMap((otherId) =>
        friendshipEstablishStatements(d1, {
          viewerId,
          otherId,
          now,
          guard: {
            sql: "EXISTS (SELECT 1 FROM ring_connections WHERE join_id = ? AND user_id = ? AND friend_id = ?)",
            values: [joinId, viewerId, otherId],
          },
          quietForViewer: true,
        }),
      ),
  ]);
  const joined = (results[0]?.meta.changes ?? 0) + (results[1]?.meta.changes ?? 0) === 1;
  if (joined) {
    const { results: rows } = await d1
      .prepare("SELECT friend_id FROM ring_connections WHERE join_id = ?1 AND user_id = ?2 ORDER BY created_at, friend_id")
      .bind(joinId, viewerId)
      .all<{ friend_id: string }>();
    return { kind: "joined", newFriendIds: rows.map((r) => r.friend_id) };
  }
  const active = await d1
    .prepare("SELECT 1 FROM ring_members WHERE ring_id = ?1 AND user_id = ?2 AND left_at IS NULL AND removed_at IS NULL")
    .bind(ringId, viewerId)
    .first();
  return active ? { kind: "already_member" } : { kind: "unusable" };
}

// ---- 一覧 ----

export type RingListRow = { id: string; name: string; ownerId: string; expiresAt: number; revokedAt: number | null; joinedAt: number };

/** 閲覧者が今も入っている輪（入った日時の新しい順、同じなら id の降順） */
export async function listRingsOf(d1: D1Database, viewerId: string, limit: number, cursor: { k: number; id: string } | null) {
  const where = cursor ? "AND (m.joined_at < ?3 OR (m.joined_at = ?3 AND r.id < ?4))" : "";
  const stmt = d1.prepare(
    `SELECT r.id, r.name, r.owner_id, r.expires_at, r.revoked_at, m.joined_at
     FROM ring_members m JOIN rings r ON r.id = m.ring_id
     WHERE m.user_id = ?1 AND m.left_at IS NULL AND m.removed_at IS NULL ${where}
     ORDER BY m.joined_at DESC, r.id DESC LIMIT ?2`,
  );
  const bound = cursor ? stmt.bind(viewerId, limit + 1, cursor.k, cursor.id) : stmt.bind(viewerId, limit + 1);
  const { results } = await bound.all<{ id: string; name: string; owner_id: string; expires_at: number; revoked_at: number | null; joined_at: number }>();
  return results.map(
    (r): RingListRow => ({ id: r.id, name: r.name, ownerId: r.owner_id, expiresAt: r.expires_at, revokedAt: r.revoked_at, joinedAt: r.joined_at }),
  );
}

/** 閲覧者がこのグループに今も入っている（抜けていない・外されていない）。r は rings の別名 */
const VIEWER_ACTIVE = (ring: string, viewer: string) =>
  `EXISTS (SELECT 1 FROM ring_members me WHERE me.ring_id = ${ring} AND me.user_id = ${viewer} AND me.left_at IS NULL AND me.removed_at IS NULL)`;

/**
 * 閲覧者に見せるグループの人（docs/specs/T-68-ring-group.md「前提」の ringMembersVisibleTo）。
 * グループの人の一覧・「みんな」の絞り込み・募集のチップは、どれもこの部品で範囲を決める（一覧に出ない人が絞り込みに出ないように）。
 * - 閲覧者が今も入っているときだけ。閲覧者自身は除く
 * - 今も入っている人だけ（作った人にも、抜けた人は返さない）
 * - 作った人には全員。ほかの閲覧者には、作った人（作った人とのブロックはグループから外すのと同じになるので、ここには来ない。T-38）と、
 *   「このグループの人と友達になる」で入り、閲覧者とのブロックも、閲覧者との組のグループの中の解除の記録（T-89）もない人
 *   （受け口で見えるのと同じ範囲。決めたこと7）
 * SELECT m.user_id … の部分。ring・viewer はバインドの名前（`?1` など）
 */
export const ringMembersVisibleTo = (ring: string, viewer: string) =>
  `SELECT m.user_id FROM ring_members m JOIN rings r ON r.id = m.ring_id
   WHERE m.ring_id = ${ring} AND m.left_at IS NULL AND m.removed_at IS NULL AND m.user_id <> ${viewer}
     AND ${VIEWER_ACTIVE(ring, viewer)}
     AND (r.owner_id = ${viewer} OR m.user_id = r.owner_id
       OR (m.connects = 1 AND ${noBlockBetween(viewer, "m.user_id")} AND ${noRingUnfriendRecord(ring, viewer, "m.user_id")}))`;

/** 両方向の友達か（a・b はバインドの名前か列） */
const MUTUAL_FRIEND = (a: string, b: string) =>
  `EXISTS (SELECT 1 FROM friendships f1 WHERE f1.user_id = ${a} AND f1.friend_id = ${b})
   AND EXISTS (SELECT 1 FROM friendships f2 WHERE f2.user_id = ${b} AND f2.friend_id = ${a})`;

export type RingDetailRow = { id: string; name: string; ownerId: string; expiresAt: number; revokedAt: number | null; seats: number };

/** 閲覧者が今も入っているグループの1件。入っていない・存在しないなら null（404） */
export async function ringDetailFor(d1: D1Database, ringId: string, viewerId: string): Promise<RingDetailRow | null> {
  const r = await d1
    .prepare(
      `SELECT r.id, r.name, r.owner_id, r.expires_at, r.revoked_at,
         (SELECT COUNT(*) FROM ring_members m WHERE m.ring_id = r.id AND m.removed_at IS NULL) AS seats
       FROM rings r WHERE r.id = ?1 AND ${VIEWER_ACTIVE("?1", "?2")}`,
    )
    .bind(ringId, viewerId)
    .first<{ id: string; name: string; owner_id: string; expires_at: number; revoked_at: number | null; seats: number }>();
  if (!r) return null;
  return { id: r.id, name: r.name, ownerId: r.owner_id, expiresAt: r.expires_at, revokedAt: r.revoked_at, seats: r.seats };
}

export type RingMemberRow = {
  ref: string;
  userId: string;
  joinedAt: number;
  isOwner: boolean;
  /** 絞り込みと募集のチップに入れる人（ringMembersVisibleTo の中で、閲覧者の友達）なら、閲覧者がその人に見せているか。ほかは null */
  sharesMine: boolean | null;
};

/**
 * 閲覧者に見せるグループの人（入った日時の古い順。作った人が先頭）。閲覧者が入っていなければ null（404）。
 * 作った人には、外すために、抜けた人もこの部品の外で足す（外された人は出ない。T-38 決めたこと18）。
 * 抜けた人は友達でも sharesMine を null にする（絞り込みと募集のチップに入れない）
 */
export async function membersFor(d1: D1Database, ringId: string, viewerId: string): Promise<RingMemberRow[] | null> {
  const [own, rows] = await d1.batch([
    d1.prepare(`SELECT 1 AS ok FROM rings r WHERE r.id = ?1 AND ${VIEWER_ACTIVE("?1", "?2")}`).bind(ringId, viewerId),
    d1
      .prepare(
        `SELECT m.ref, m.user_id, m.joined_at, (m.user_id = r.owner_id) AS is_owner,
           CASE WHEN m.user_id IN (${ringMembersVisibleTo("?1", "?2")}) AND ${MUTUAL_FRIEND("?2", "m.user_id")}
             THEN NOT EXISTS (SELECT 1 FROM sharing_policies sp WHERE sp.owner_id = ?2 AND sp.target_id = m.user_id AND sp.visible = 0)
           END AS shares_mine
         FROM ring_members m JOIN rings r ON r.id = m.ring_id
         WHERE m.ring_id = ?1
           AND (m.user_id IN (${ringMembersVisibleTo("?1", "?2")})
             OR (r.owner_id = ?2 AND m.user_id <> ?2 AND m.left_at IS NOT NULL AND m.removed_at IS NULL))
         ORDER BY is_owner DESC, m.joined_at ASC, m.ref ASC`,
      )
      .bind(ringId, viewerId),
  ]);
  if ((own?.results.length ?? 0) === 0) return null;
  return (rows?.results as { ref: string; user_id: string; joined_at: number; is_owner: number; shares_mine: number | null }[]).map(
    (r) => ({
      ref: r.ref,
      userId: r.user_id,
      joinedAt: r.joined_at,
      isOwner: r.is_owner === 1,
      sharesMine: r.shares_mine === null ? null : r.shares_mine === 1,
    }),
  );
}

// ---- 名前・なくす・新しいリンク（作った人。T-68） ----

/** 名前を変える。作った人のグループなら（同じ名前でも）true */
export async function renameOwnRing(d1: D1Database, ringId: string, viewerId: string, name: string) {
  const r = await d1.prepare("UPDATE rings SET name = ?3 WHERE id = ?1 AND owner_id = ?2").bind(ringId, viewerId, name).run();
  return r.meta.changes === 1;
}

/**
 * グループをなくす（1つの batch）。グループでできた組の記録・人の行・グループの中の解除の記録（T-89）・グループを消す。friendships と公開設定は消さない。
 * 作った回数の記録（ring_link_issues）は残す（本数は戻らない）。消せたら true
 */
export async function deleteOwnRing(d1: D1Database, ringId: string, viewerId: string) {
  const own = "EXISTS (SELECT 1 FROM rings WHERE id = ?1 AND owner_id = ?2)";
  const results = await d1.batch([
    d1.prepare(`DELETE FROM ring_connections WHERE ring_id = ?1 AND ${own}`).bind(ringId, viewerId),
    d1.prepare(`DELETE FROM ring_members WHERE ring_id = ?1 AND ${own}`).bind(ringId, viewerId),
    // グループの中の解除の記録（T-89）も先に消す（CASCADE に任せると、rings の文の changes に数えられ、消せたかを読めない）
    d1.prepare(`DELETE FROM ring_unfriended_pairs WHERE ring_id = ?1 AND ${own}`).bind(ringId, viewerId),
    d1.prepare("DELETE FROM rings WHERE id = ?1 AND owner_id = ?2").bind(ringId, viewerId),
  ]);
  return results[3]?.meta.changes === 1;
}

/** 作った人のグループか（新しいリンクの404の判定） */
export async function ownsRing(d1: D1Database, ringId: string, viewerId: string) {
  return (await d1.prepare("SELECT 1 AS ok FROM rings WHERE id = ?1 AND owner_id = ?2").bind(ringId, viewerId).first()) !== null;
}

/**
 * 新しいリンク（docs/specs/T-68-ring-group.md「データ」）。1つの batch で：
 * 1. 直近24時間の本数が limit 未満で、作った人のグループなら、ring_link_issues に1行書く
 * 2. 1の行があるときだけ、トークンと期限を新しくし、止めたのを戻す（前のトークンのハッシュは残らない）
 * 書けたら true（false なら呼び出し側が読み直して429か404にする）
 */
export async function renewLinkWithinLimit(
  d1: D1Database,
  params: { issueId: string; ringId: string; viewerId: string; tokenHash: string; expiresAt: number; now: number; since: number; limit: number },
) {
  const { issueId, ringId, viewerId, tokenHash, expiresAt, now, since, limit } = params;
  const [issued] = await d1.batch([
    d1
      .prepare(
        `INSERT INTO ring_link_issues (id, owner_id, created_at)
         SELECT ?1, ?2, ?3
         WHERE ((SELECT COUNT(*) FROM invite_links WHERE owner_id = ?2 AND created_at > ?4)
             + (SELECT COUNT(*) FROM ring_link_issues WHERE owner_id = ?2 AND created_at > ?4)) < ?5
           AND EXISTS (SELECT 1 FROM rings WHERE id = ?6 AND owner_id = ?2)
           AND EXISTS (SELECT 1 FROM users WHERE id = ?2 AND withdrawn_at IS NULL)`,
      )
      .bind(issueId, viewerId, now, since, limit, ringId),
    d1
      .prepare(
        `UPDATE rings SET token_hash = ?3, expires_at = ?4, revoked_at = NULL
         WHERE id = ?1 AND owner_id = ?2 AND EXISTS (SELECT 1 FROM ring_link_issues WHERE id = ?5)`,
      )
      .bind(ringId, viewerId, tokenHash, expiresAt, issueId),
  ]);
  return issued?.meta.changes === 1;
}

// ---- 外す・抜ける・止める ----

/**
 * ブロックの組（a・b）のうち、片方が作った輪の、もう片方の ring_connections の行（どちらの向きでも）。
 * ?1 = a、?2 = b を bind する文の中の条件
 */
const BLOCK_RING_CONNECTIONS = `(ring_id IN (SELECT id FROM rings WHERE owner_id = ?1) AND ?2 IN (user_id, friend_id))
  OR (ring_id IN (SELECT id FROM rings WHERE owner_id = ?2) AND ?1 IN (user_id, friend_id))`;

/**
 * ブロックで外す前に、外される人のその輪でできた組を読む（公開設定の文を組むため。外すときの removalTarget と同じ）。
 * 組は1つにまとめる（[小さい ID, 大きい ID]）
 */
export async function blockRemovalPairs(d1: D1Database, a: string, b: string) {
  const { results } = await d1
    .prepare(
      `SELECT DISTINCT MIN(user_id, friend_id) AS x, MAX(user_id, friend_id) AS y FROM ring_connections WHERE ${BLOCK_RING_CONNECTIONS}`,
    )
    .bind(a, b)
    .all<{ x: string; y: string }>();
  return results.map((r) => [r.x, r.y] as const);
}

/**
 * ブロック（T-33）の batch に足す文：作った人と相手の間のブロック（どちらの向きでも）を、作った人の輪からの「外す」と同じに扱う
 * （docs/specs/T-38-ring-link.md「認可と秘匿」のブロックとの関係）。片方が作った輪にいるもう片方に removed_at を入れ
 * （抜けた人も。外された人はもう入れない。決めたこと12）、その人のその輪でできた友達（両方向）と ring_connections を消す（決めたこと11）。
 * ブロックの行がある（この batch で書けた、または前からある）ときだけ効く
 */
export function blockRemovalStatements(d1: D1Database, a: string, b: string, now: number): D1PreparedStatement[] {
  const blocked = "EXISTS (SELECT 1 FROM blocks WHERE blocker_id = ?1 AND blocked_id = ?2)";
  return [
    d1
      .prepare(
        `DELETE FROM friendships WHERE ${blocked} AND (user_id, friend_id) IN (
           SELECT user_id, friend_id FROM ring_connections WHERE ${BLOCK_RING_CONNECTIONS})`,
      )
      .bind(a, b),
    d1
      .prepare(
        `UPDATE ring_members SET removed_at = ?3
         WHERE removed_at IS NULL AND ${blocked}
           AND ((user_id = ?2 AND ring_id IN (SELECT id FROM rings WHERE owner_id = ?1))
             OR (user_id = ?1 AND ring_id IN (SELECT id FROM rings WHERE owner_id = ?2)))`,
      )
      .bind(a, b, now),
    d1.prepare(`DELETE FROM ring_connections WHERE ${blocked} AND (${BLOCK_RING_CONNECTIONS})`).bind(a, b),
  ];
}

/** 外す前に、作った人の輪のその ref の人と、その人の ring_connections の相手を読む（公開設定の文を組むため） */
export async function removalTarget(d1: D1Database, ringId: string, ref: string, viewerId: string) {
  const target = await d1
    .prepare(
      `SELECT m.user_id, (m.user_id = r.owner_id) AS is_owner, (m.removed_at IS NOT NULL) AS removed
       FROM ring_members m JOIN rings r ON r.id = m.ring_id
       WHERE m.ring_id = ?1 AND m.ref = ?2 AND r.owner_id = ?3`,
    )
    .bind(ringId, ref, viewerId)
    .first<{ user_id: string; is_owner: number; removed: number }>();
  if (!target) return null;
  const { results } = await d1
    .prepare("SELECT friend_id FROM ring_connections WHERE ring_id = ?1 AND user_id = ?2")
    .bind(ringId, target.user_id)
    .all<{ friend_id: string }>();
  return {
    userId: target.user_id,
    isOwner: target.is_owner === 1,
    removed: target.removed === 1,
    friendIds: results.map((r) => r.friend_id),
  };
}

/**
 * 外す（「振る舞い 4.」）。1つの batch で、removed_at を入れ、その人のこの輪の ring_connections の組の friendships を両方向とも消し、
 * その ring_connections を消す。also は同じ batch で走らせる文（公開設定の「見せる」の行を消す文。解除と同じ）。
 * 外せたら true。前から友達だった組（ring_connections にない組）は消さない
 */
export async function removeInBatch(
  d1: D1Database,
  params: { ringId: string; ref: string; viewerId: string; now: number },
  also: D1PreparedStatement[] = [],
) {
  const { ringId, ref, viewerId, now } = params;
  // 外された人（この batch の最初の文のあと）。作った人の輪の、その ref の人
  const target = `(SELECT m.user_id FROM ring_members m JOIN rings r ON r.id = m.ring_id
     WHERE m.ring_id = ?1 AND m.ref = ?2 AND r.owner_id = ?3 AND m.removed_at IS NOT NULL AND m.user_id <> r.owner_id)`;
  const [removed] = await d1.batch([
    d1
      .prepare(
        `UPDATE ring_members SET removed_at = ?4
         WHERE ring_id = ?1 AND ref = ?2 AND removed_at IS NULL
           AND EXISTS (SELECT 1 FROM rings r WHERE r.id = ?1 AND r.owner_id = ?3 AND r.owner_id <> ring_members.user_id)`,
      )
      .bind(ringId, ref, viewerId, now),
    d1
      .prepare(
        `DELETE FROM friendships WHERE (user_id, friend_id) IN (
           SELECT user_id, friend_id FROM ring_connections
           WHERE ring_id = ?1 AND (user_id = ${target} OR friend_id = ${target}))`,
      )
      .bind(ringId, ref, viewerId),
    d1
      .prepare(`DELETE FROM ring_connections WHERE ring_id = ?1 AND (user_id = ${target} OR friend_id = ${target})`)
      .bind(ringId, ref, viewerId),
    ...also,
  ]);
  return removed?.meta.changes === 1;
}

/** 抜ける（「振る舞い 5.」）。行・友達・ring_connections は消さない。抜けられたら true */
export async function leaveRing(d1: D1Database, ringId: string, viewerId: string, now: number) {
  const r = await d1
    .prepare(
      `UPDATE ring_members SET left_at = ?3
       WHERE ring_id = ?1 AND user_id = ?2 AND left_at IS NULL AND removed_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM rings r WHERE r.id = ?1 AND r.owner_id = ?2)`,
    )
    .bind(ringId, viewerId, now)
    .run();
  return r.meta.changes === 1;
}

/** 抜けるの0行のときの読み直し：閲覧者のこの輪の行 */
export async function ownRow(d1: D1Database, ringId: string, viewerId: string) {
  const row = await d1
    .prepare(
      `SELECT (m.user_id = r.owner_id) AS is_owner, (m.left_at IS NOT NULL) AS left_ring, (m.removed_at IS NOT NULL) AS removed
       FROM ring_members m JOIN rings r ON r.id = m.ring_id WHERE m.ring_id = ?1 AND m.user_id = ?2`,
    )
    .bind(ringId, viewerId)
    .first<{ is_owner: number; left_ring: number; removed: number }>();
  return row ? { isOwner: row.is_owner === 1, left: row.left_ring === 1, removed: row.removed === 1 } : null;
}

/** 止める（「振る舞い 6.」）。作った人の輪なら（止めてあっても・期限切れでも）true */
export async function revokeOwnRing(d1: D1Database, ringId: string, viewerId: string, now: number) {
  const [, own] = await d1.batch([
    d1.prepare("UPDATE rings SET revoked_at = ?3 WHERE id = ?1 AND owner_id = ?2 AND revoked_at IS NULL").bind(ringId, viewerId, now),
    d1.prepare("SELECT 1 AS ok FROM rings WHERE id = ?1 AND owner_id = ?2").bind(ringId, viewerId),
  ]);
  return (own?.results.length ?? 0) > 0;
}

/** 全端末ログアウト：作った輪のリンクをすべて止める */
export async function revokeAllOwnRings(d1: D1Database, viewerId: string, now: number) {
  await d1.prepare("UPDATE rings SET revoked_at = ?2 WHERE owner_id = ?1 AND revoked_at IS NULL").bind(viewerId, now).run();
}

/**
 * 掃除（T-17「1.」）：リンクの期限が expiredBefore より前で、作った人のほかに今も入っている人がいないグループを、止めたものも消す
 * （上限つき。人の行と組の記録も一緒に消える。グループでできた友達は残る。docs/specs/T-68-ring-group.md「データ」）。消した数
 */
export async function deleteRingsExpiredBefore(d1: D1Database, expiredBefore: number, limit: number) {
  const r = await d1
    .prepare(
      `DELETE FROM rings WHERE id IN (
         SELECT r.id FROM rings r
         WHERE r.expires_at < ?1
           AND NOT EXISTS (SELECT 1 FROM ring_members m
             WHERE m.ring_id = r.id AND m.user_id <> r.owner_id AND m.left_at IS NULL AND m.removed_at IS NULL)
         LIMIT ?2)`,
    )
    .bind(expiredBefore, limit)
    .run();
  return r.meta.changes;
}

/**
 * 掃除：抜けてから leftBefore より前の行を、そのグループのその人の ring_connections（両方向）と一緒に消す（上限つき）。
 * friendships は消さない（グループでできた友達は、ふつうの友達として残る）。外された行は消さない（入り直しを防ぐ）。消した行の数
 */
export async function deleteLeftMembersBefore(d1: D1Database, leftBefore: number, limit: number) {
  const picked = `SELECT ring_id, user_id FROM ring_members
    WHERE left_at IS NOT NULL AND left_at < ?1 AND removed_at IS NULL
    ORDER BY left_at, ring_id, user_id LIMIT ?2`;
  const [, removed] = await d1.batch([
    d1
      .prepare(
        `DELETE FROM ring_connections
         WHERE (ring_id, user_id) IN (${picked}) OR (ring_id, friend_id) IN (${picked})`,
      )
      .bind(leftBefore, limit),
    d1.prepare(`DELETE FROM ring_members WHERE (ring_id, user_id) IN (${picked})`).bind(leftBefore, limit),
  ]);
  return removed?.meta.changes ?? 0;
}

/** 掃除：作った回数の記録（ring_link_issues）のうち、createdBefore より前のもの（上限つき）。消した数 */
export async function deleteRingLinkIssuesBefore(d1: D1Database, createdBefore: number, limit: number) {
  const r = await d1
    .prepare("DELETE FROM ring_link_issues WHERE id IN (SELECT id FROM ring_link_issues WHERE created_at < ?1 LIMIT ?2)")
    .bind(createdBefore, limit)
    .run();
  return r.meta.changes;
}
