import { and, desc, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import type { Cursor } from "../../shared/cursor";
import { friendships, inviteLinks } from "./schema";

// social のD1アクセス。条件つきの消費は単独で実行し、結果を見てから残りを書く

export type Db = DrizzleD1Database;
export const db = (d1: D1Database): Db => drizzle(d1);

/**
 * 直近24時間（since 以降）に作った本数（招待リンクと輪のリンクをあわせて。T-38 決めたこと10）が limit 未満のときだけ、1つの文で追加する。
 * 数えてから追加するまでの間に同時に送られても、上限を超えない。追加できたら true
 */
export async function insertInviteLinkWithinLimit(
  db: Db,
  row: Required<Omit<typeof inviteLinks.$inferInsert, "revokedAt">>,
  since: number,
  limit: number,
) {
  const result = await db.run(sql`
    INSERT INTO invite_links (id, owner_id, token_hash, max_uses, uses, expires_at, created_at)
    SELECT ${row.id}, ${row.ownerId}, ${row.tokenHash}, ${row.maxUses}, ${row.uses}, ${row.expiresAt}, ${row.createdAt}
    WHERE ((SELECT COUNT(*) FROM invite_links WHERE owner_id = ${row.ownerId} AND created_at > ${since})
        + (SELECT COUNT(*) FROM ring_link_issues WHERE owner_id = ${row.ownerId} AND created_at > ${since})) < ${limit}
      AND EXISTS (SELECT 1 FROM users WHERE id = ${row.ownerId} AND withdrawn_at IS NULL)
  `);
  return result.meta.changes === 1;
}

/**
 * 閲覧者が直近（since 以降）に作った招待リンクと、グループの作成・新しいリンクの日時（無効化したもの・止めたもの・なくしたグループも数える。
 * グループは rings ではなく ring_link_issues で数える。docs/specs/T-68-ring-group.md「データ」）
 */
export async function recentInviteCreatedAts(db: Db, ownerId: string, since: number) {
  const rows = await db.all<{ created_at: number }>(sql`
    SELECT created_at FROM invite_links WHERE owner_id = ${ownerId} AND created_at > ${since}
    UNION ALL
    SELECT created_at FROM ring_link_issues WHERE owner_id = ${ownerId} AND created_at > ${since}
  `);
  return rows.map((r) => r.created_at);
}

/** 閲覧者の有効なリンク（作成日時の新しい順、同じなら id の降順） */
export async function listUsableInviteLinks(db: Db, ownerId: string, now: number, limit: number, cursor: Cursor | null) {
  return db
    .select()
    .from(inviteLinks)
    .where(
      and(
        eq(inviteLinks.ownerId, ownerId),
        isNull(inviteLinks.revokedAt),
        gt(inviteLinks.expiresAt, now),
        lt(inviteLinks.uses, inviteLinks.maxUses),
        cursor
          ? or(
              lt(inviteLinks.createdAt, cursor.k),
              and(eq(inviteLinks.createdAt, cursor.k), lt(inviteLinks.id, cursor.id)),
            )
          : undefined,
      ),
    )
    .orderBy(desc(inviteLinks.createdAt), desc(inviteLinks.id))
    .limit(limit + 1);
}

/** 閲覧者の未無効のリンクをすべて無効化する（全端末ログアウト用） */
export async function revokeAllOwnInviteLinks(db: Db, ownerId: string, now: number) {
  await db
    .update(inviteLinks)
    .set({ revokedAt: now })
    .where(and(eq(inviteLinks.ownerId, ownerId), isNull(inviteLinks.revokedAt)));
}

/** 閲覧者のリンクだけを無効化する。閲覧者のリンクなら（無効化済みでも）true */
export async function revokeOwnInviteLink(db: Db, ownerId: string, id: string, now: number) {
  const own = await db
    .select({ id: inviteLinks.id })
    .from(inviteLinks)
    .where(and(eq(inviteLinks.id, id), eq(inviteLinks.ownerId, ownerId)))
    .get();
  if (!own) return false;
  await db
    .update(inviteLinks)
    .set({ revokedAt: now })
    .where(and(eq(inviteLinks.id, id), eq(inviteLinks.ownerId, ownerId), isNull(inviteLinks.revokedAt)));
  return true;
}

export async function findInviteLinkByTokenHash(db: Db, tokenHash: string) {
  return (await db.select().from(inviteLinks).where(eq(inviteLinks.tokenHash, tokenHash)).get()) ?? null;
}






/**
 * ブロックがないことの条件（T-33。招待リンク・輪のリンクの共通の部品。docs/specs/T-38-ring-link.md「前提」）。
 * a・b は呼び出し側の文の中の式（`?1` などの値の番号か、列の名前）。どちらの向きの blocks の行もないとき真
 */
export const noBlockBetween = (a: string, b: string) =>
  `NOT EXISTS (SELECT 1 FROM blocks WHERE (blocker_id = ${a} AND blocked_id = ${b}) OR (blocker_id = ${b} AND blocked_id = ${a}))`;

/**
 * 友達になる文（T-02 の accept の手順4の 2〜5 を共通にしたもの。docs/specs/T-38-ring-link.md「前提」）：
 * 閲覧者側の行 → FriendshipEstablished 2件（相手あて・閲覧者あて。T-02 決定事項7）→ 相手側の行。
 * guard は各文の WHERE に入れる条件と値（招待リンクは直前の文が書いたか（changes() = 1）、輪は join_id の ring_connections があるか）。
 * quietForViewer：閲覧者あてのお知らせを鳴らさない（輪に入った人の側。T-38 決めたこと13）
 */
export function friendshipEstablishStatements(
  d1: D1Database,
  params: { viewerId: string; otherId: string; now: number; guard: { sql: string; values: unknown[] }; quietForViewer?: boolean },
): D1PreparedStatement[] {
  const { viewerId, otherId, now, guard, quietForViewer = false } = params;
  const occurredAt = new Date(now).toISOString();
  const event = (userId: string, friendId: string, quiet: boolean) =>
    d1
      .prepare(`INSERT INTO outbox (id, type, payload, created_at) SELECT ?, 'FriendshipEstablished', ?, ? WHERE ${guard.sql}`)
      .bind(crypto.randomUUID(), JSON.stringify({ userId, friendId, occurredAt, ...(quiet ? { quiet: true } : {}) }), now, ...guard.values);
  const friendship = (userId: string, friendId: string) =>
    d1
      .prepare(`INSERT OR IGNORE INTO friendships (user_id, friend_id, created_at) SELECT ?, ?, ? WHERE ${guard.sql}`)
      .bind(userId, friendId, now, ...guard.values);
  return [
    friendship(viewerId, otherId),
    event(otherId, viewerId, false),
    event(viewerId, otherId, quietForViewer),
    // 相手側の行は最後に書く。万一すでにあっても、バッチ全体を失敗させない
    friendship(otherId, viewerId),
    // 初めて友達ができた時刻（KPI「友達がいる新規」。docs/specs/T-92-signup-src-first-friend.md 決めたこと5）。
    // まだ入っていない人にだけ入れ、あとで解除・ブロックしても、もう一度友達になっても変えない。
    // 友達の行があるときだけ（guard と同じく、この batch で友達になれなかったら書かない）。changes() を使わないので、後ろの文の条件を変えない
    d1
      .prepare(
        `UPDATE users SET first_friend_at = ?1
         WHERE id IN (?2, ?3) AND first_friend_at IS NULL AND withdrawn_at IS NULL
           AND EXISTS (SELECT 1 FROM friendships WHERE user_id = ?2 AND friend_id = ?3)
           AND EXISTS (SELECT 1 FROM friendships WHERE user_id = ?3 AND friend_id = ?2)`,
      )
      .bind(now, viewerId, otherId),
  ];
}

export type AcceptOutcome = "created" | "already_friends" | "unusable";

/**
 * 「友達になる」の書き込み（人数の消費・両方向の行・FriendshipEstablished 2件）を1つのバッチ
 * （トランザクション）で行う。途中で落ちれば全部戻るので、片方向の関係は残らない。
 * D1 は書き込みを直列に処理するので、同じ人の同時の accept もバッチの途中に割り込まない。
 * 2つめ以降の文は、直前の文が1行を書いたとき（changes() = 1）だけ書く
 */
export async function acceptInBatch(
  d1: D1Database,
  params: { linkId: string; inviterId: string; acceptorId: string; now: number },
): Promise<AcceptOutcome> {
  const { linkId, inviterId, acceptorId, now } = params;
  const results = await d1.batch([
    d1
      .prepare(
        `UPDATE invite_links SET uses = uses + 1
         WHERE id = ?1 AND uses < max_uses AND revoked_at IS NULL AND expires_at > ?2
           AND NOT EXISTS (SELECT 1 FROM friendships WHERE user_id = ?3 AND friend_id = ?4)
           AND NOT EXISTS (SELECT 1 FROM users WHERE id IN (?3, ?4) AND withdrawn_at IS NOT NULL)
           AND ${noBlockBetween("?3", "?4")}`,
      )
      .bind(linkId, now, acceptorId, inviterId),
    ...friendshipEstablishStatements(d1, {
      viewerId: acceptorId,
      otherId: inviterId,
      now,
      guard: { sql: "changes() = 1", values: [] },
    }),
  ]);
  if (results[0]?.meta.changes === 1) return "created";
  const existing = await d1
    .prepare("SELECT 1 FROM friendships WHERE user_id = ? AND friend_id = ?")
    .bind(acceptorId, inviterId)
    .first();
  return existing ? "already_friends" : "unusable";
}

/** 閲覧者の友達（友達になった日時の新しい順、同じなら相手IDの降順） */
export async function listFriends(db: Db, userId: string, limit: number, cursor: Cursor | null) {
  return db
    .select({ friendId: friendships.friendId, createdAt: friendships.createdAt })
    .from(friendships)
    .where(
      and(
        eq(friendships.userId, userId),
        cursor
          ? or(
              lt(friendships.createdAt, cursor.k),
              and(eq(friendships.createdAt, cursor.k), lt(friendships.friendId, cursor.id)),
            )
          : undefined,
      ),
    )
    .orderBy(desc(friendships.createdAt), desc(friendships.friendId))
    .limit(limit + 1);
}

/** 閲覧者側から見た友達関係（閲覧者の行だけを見る） */
export async function findFriendship(db: Db, userId: string, friendId: string) {
  return (
    (await db
      .select()
      .from(friendships)
      .where(and(eq(friendships.userId, userId), eq(friendships.friendId, friendId)))
      .get()) ?? null
  );
}

/**
 * 解除・ブロックで、その組の ring_connections を両方向とも消す文（T-38「データ」）。
 * あとで招待リンクで友達に戻った組を、輪から外す操作で消さないため
 */
function ringConnectionsPurgeStatement(d1: D1Database, a: string, b: string) {
  return d1
    .prepare("DELETE FROM ring_connections WHERE (user_id = ?1 AND friend_id = ?2) OR (user_id = ?2 AND friend_id = ?1)")
    .bind(a, b);
}

/**
 * 両方向の行を消す。閲覧者側の行がなければ false（友達でない）。
 * also は同じ batch（トランザクション）で走らせる、ほかのコンテキストの文（公開設定の「見せる」の行を消す文。T-17「7.」）。
 * before は友達の行を消す文より前に走らせる文（輪の中の解除の記録。友達だった組だけを書くため。T-89「データ」）
 */
export async function deleteFriendship(
  d1: D1Database,
  userId: string,
  friendId: string,
  also: D1PreparedStatement[] = [],
  before: D1PreparedStatement[] = [],
) {
  const results = await d1.batch([
    ...before,
    d1.prepare("DELETE FROM friendships WHERE user_id = ?1 AND friend_id = ?2").bind(userId, friendId),
    d1.prepare("DELETE FROM friendships WHERE user_id = ?1 AND friend_id = ?2").bind(friendId, userId),
    ringConnectionsPurgeStatement(d1, userId, friendId),
    ...also,
  ]);
  return results[before.length]?.meta.changes === 1;
}

/**
 * 退会（T-16 入口を止める段）：本人の招待リンクと、両方向の友達の行と、両方向のブロックの行（T-33）を消す文。
 * グループ（T-38・T-68）：作ったグループ（入っていた人の一覧から消え、リンクは404）と、入っていたグループの行と、グループでできた組の記録と、
 * 作った回数の記録も消す。本人が入った組のグループの中の解除の記録（T-89）も消す（作ったグループの記録は rings の削除の CASCADE で消える）
 * （users の行は退会でも残るので、CASCADE には頼らない）
 */
export function withdrawalPurgeStatements(d1: D1Database, userId: string): D1PreparedStatement[] {
  return [
    d1.prepare("DELETE FROM invite_links WHERE owner_id = ?").bind(userId),
    d1.prepare("DELETE FROM ring_unfriended_pairs WHERE user_low = ?1 OR user_high = ?1").bind(userId),
    d1.prepare("DELETE FROM ring_connections WHERE ring_id IN (SELECT id FROM rings WHERE owner_id = ?1) OR user_id = ?1 OR friend_id = ?1").bind(userId),
    d1.prepare("DELETE FROM ring_members WHERE ring_id IN (SELECT id FROM rings WHERE owner_id = ?1) OR user_id = ?1").bind(userId),
    d1.prepare("DELETE FROM rings WHERE owner_id = ?").bind(userId),
    d1.prepare("DELETE FROM ring_link_issues WHERE owner_id = ?").bind(userId),
    d1.prepare("DELETE FROM friendships WHERE user_id = ?1 OR friend_id = ?1").bind(userId),
    d1.prepare("DELETE FROM blocks WHERE blocker_id = ?1 OR blocked_id = ?1").bind(userId),
  ];
}

// ブロック（docs/specs/T-33-block-report.md「振る舞い 2.」「3.」）

/** どちらかの向きにブロックがあるか */
export async function isBlockedEitherWay(d1: D1Database, a: string, b: string) {
  const row = await d1.prepare(`SELECT ${noBlockBetween("?1", "?2")} AS ok`).bind(a, b).first<{ ok: number }>();
  return row?.ok === 0;
}

/**
 * ブロックの行を書き（すでにあれば最初の時刻のまま）、両方向の友達の行を消す。also は同じ batch で走らせる文
 * （公開設定の「見せる」の行を消す文。友達の解除と同じ。T-17「7.」）。どちらかが退会していればブロックの行は書かない
 * （退会の削除はもう済んでいて、書くと消えずに残るため。同じ文の中で確かめる）。
 * before はブロックの行を書く文より前に走らせる文（輪の中の解除の記録。T-89「データ」）
 */
export async function blockInBatch(
  d1: D1Database,
  blockerId: string,
  blockedId: string,
  now: number,
  also: D1PreparedStatement[] = [],
  before: D1PreparedStatement[] = [],
) {
  await d1.batch([
    ...before,
    d1
      .prepare(
        `INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at)
         SELECT ?1, ?2, ?3
         WHERE EXISTS (SELECT 1 FROM users WHERE id = ?1 AND withdrawn_at IS NULL)
           AND NOT EXISTS (SELECT 1 FROM users WHERE id = ?2 AND withdrawn_at IS NOT NULL)`,
      )
      .bind(blockerId, blockedId, now),
    d1.prepare("DELETE FROM friendships WHERE user_id = ?1 AND friend_id = ?2").bind(blockerId, blockedId),
    d1.prepare("DELETE FROM friendships WHERE user_id = ?1 AND friend_id = ?2").bind(blockedId, blockerId),
    ringConnectionsPurgeStatement(d1, blockerId, blockedId),
    ...also,
  ]);
}

/** 閲覧者がブロックした人（ブロックした新しい順、同じなら相手 ID の降順） */
export async function listBlocks(d1: D1Database, blockerId: string, limit: number, cursor: Cursor | null) {
  const rows = cursor
    ? await d1
        .prepare(
          `SELECT blocked_id AS blockedId, created_at AS createdAt FROM blocks
           WHERE blocker_id = ?1 AND (created_at < ?2 OR (created_at = ?2 AND blocked_id < ?3))
           ORDER BY created_at DESC, blocked_id DESC LIMIT ?4`,
        )
        .bind(blockerId, cursor.k, cursor.id, limit + 1)
        .all<{ blockedId: string; createdAt: number }>()
    : await d1
        .prepare(
          `SELECT blocked_id AS blockedId, created_at AS createdAt FROM blocks
           WHERE blocker_id = ?1 ORDER BY created_at DESC, blocked_id DESC LIMIT ?2`,
        )
        .bind(blockerId, limit + 1)
        .all<{ blockedId: string; createdAt: number }>();
  return rows.results;
}

/** 閲覧者が userId をブロックしているか（閲覧者の行だけを見る） */
export async function hasOwnBlock(d1: D1Database, blockerId: string, blockedId: string) {
  const row = await d1.prepare("SELECT 1 FROM blocks WHERE blocker_id = ?1 AND blocked_id = ?2").bind(blockerId, blockedId).first();
  return row !== null;
}

/** 閲覧者のブロックだけを消す。消せたら true */
export async function deleteOwnBlock(d1: D1Database, blockerId: string, blockedId: string) {
  const r = await d1.prepare("DELETE FROM blocks WHERE blocker_id = ?1 AND blocked_id = ?2").bind(blockerId, blockedId).run();
  return r.meta.changes === 1;
}

/** 掃除（docs/specs/T-17-retention.md「5.」）：期限が expiredBefore より前の招待リンクを消す（上限つき。使い切ったもの・無効化したものも）。消した数 */
export async function deleteInviteLinksExpiredBefore(d1: D1Database, expiredBefore: number, limit: number) {
  const r = await d1
    .prepare("DELETE FROM invite_links WHERE id IN (SELECT id FROM invite_links WHERE expires_at < ?1 LIMIT ?2)")
    .bind(expiredBefore, limit)
    .run();
  return r.meta.changes;
}
