// social の SQL の部品（docs/specs/T-37-invite-from-invitation.md「前提」、T-38「前提」）。
// ほかのコンテキストの batch に入れるために、条件の文字列と値・文を作って渡す（ほかのコンテキストは friendships・blocks に直接書かない）。
// 部品の中の値はどれも名前のない `?` で渡す（`?1` などの番号つきと混ぜると、番号がずれるため）

/** SQL の条件の部品：文字列と、その中の `?` に順に当てる値 */
export type SqlGuard = { sql: string; binds: unknown[] };

/** a と b の間に、どちらの向きの blocks の行もない（T-33） */
export function noBlockBetween(a: string, b: string): SqlGuard {
  return {
    sql: "NOT EXISTS (SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?))",
    binds: [a, b, b, a],
  };
}

/**
 * 友達になる文（両方向の friendships と FriendshipEstablished 2件）。どの文も guard が真のときだけ書く
 * （呼び出し側が、同じ batch の前の文が効いたかを EXISTS で判定する条件を渡す。changes() は使わない）。
 * FriendshipEstablished は、閲覧者から相手への行がまだないときだけ書く（すでに友達なら書かない）ので、行の追加より前に置く。
 * 行は INSERT OR IGNORE（すでにあれば、そのまま）
 */
export function friendshipEstablishStatements(
  d1: D1Database,
  viewerId: string,
  otherId: string,
  now: number,
  guard: SqlGuard,
): D1PreparedStatement[] {
  const occurredAt = new Date(now).toISOString();
  const event = (userId: string, friendId: string) =>
    d1
      .prepare(
        `INSERT INTO outbox (id, type, payload, created_at)
         SELECT ?, 'FriendshipEstablished', ?, ?
         WHERE ${guard.sql} AND NOT EXISTS (SELECT 1 FROM friendships WHERE user_id = ? AND friend_id = ?)`,
      )
      .bind(crypto.randomUUID(), JSON.stringify({ userId, friendId, occurredAt }), now, ...guard.binds, viewerId, otherId);
  const row = (userId: string, friendId: string) =>
    d1
      .prepare(`INSERT OR IGNORE INTO friendships (user_id, friend_id, created_at) SELECT ?, ?, ? WHERE ${guard.sql}`)
      .bind(userId, friendId, now, ...guard.binds);
  return [event(otherId, viewerId), event(viewerId, otherId), row(viewerId, otherId), row(otherId, viewerId)];
}
