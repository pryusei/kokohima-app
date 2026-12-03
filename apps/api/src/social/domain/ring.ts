// 輪のリンクのルール（docs/specs/T-38-ring-link.md「前提」「振る舞い」）。D1には触れない純粋な関数
// 守りは SQL の条件（infra/ringRepository.ts）。ここは、同じ判定をアプリ側で先に行うためと、テストのためのもの

import { RING_MAX_MEMBERS } from "@kokohima/shared";

// 人数の上限は packages/shared の定数1つ（docs/specs/T-68-ring-group.md 決めたこと6）
export { RING_MAX_MEMBERS };

export type RingState = {
  ownerId: string;
  expiresAt: number;
  revokedAt: number | null;
  /** 作った人が退会しているか */
  ownerWithdrawn: boolean;
  /** removed_at IS NULL の行の数（抜けた人の席は空かない。外された人の席は空く。決めたこと18） */
  seats: number;
};

/** 閲覧者についての事実（Bearer があるときだけ確かめられる） */
export type RingViewerFacts = {
  /** 閲覧者がこの輪から外された人か */
  removed: boolean;
  /** 作った人と閲覧者の間に、どちらかの向きのブロックがあるか */
  blockedWithOwner: boolean;
  /** 閲覧者がこの輪から抜けた人か（外されていない）。抜けた人は席を持ったままなので、人数の判定から外す（決めたこと18） */
  left: boolean;
  /** 作った人と閲覧者の組に、この輪の解除の記録があるか（docs/specs/T-89-ring-rejoin-session.md 決めたこと3） */
  unfriendedWithOwner: boolean;
};

/**
 * 輪のリンクが使えるか（lookup・join）。理由によらず、使えなければ同じ404にする（「例外」）。
 * 入っている人にも、使えない輪は使えない（決めたこと19）
 */
export function isRingUsable(ring: RingState, now: number, viewer?: RingViewerFacts): boolean {
  if (ring.revokedAt !== null || ring.expiresAt <= now || ring.ownerWithdrawn) return false;
  // 抜けた人の席は空かない（決めたこと18）ので、抜けた人が入り直すときは人数で止めない
  if (ring.seats >= RING_MAX_MEMBERS && !viewer?.left) return false;
  if (viewer && (viewer.removed || viewer.blockedWithOwner || viewer.unfriendedWithOwner)) return false;
  return true;
}

export type RingCandidate = {
  userId: string;
  ref: string;
  connects: boolean;
  left: boolean;
  removed: boolean;
};

/**
 * 入る人が友達になる相手（決めたこと1・2・5・6）：作った人はいつも。
 * connectWithMembers が true なら、memberRefs のうち、今も「この輪の人と友達になる」で入っている人。
 * 閲覧者自身と、閲覧者との間にブロックがある人と、閲覧者との組にこの輪の解除の記録がある人（T-89。作った人も）は除く
 */
export function connectTargets(params: {
  ownerId: string;
  viewerId: string;
  connectWithMembers: boolean;
  memberRefs: readonly string[];
  members: readonly RingCandidate[];
  blocked: ReadonlySet<string>;
  unfriended: ReadonlySet<string>;
}): string[] {
  const { ownerId, viewerId, connectWithMembers, memberRefs, members, blocked, unfriended } = params;
  const targets = new Set<string>([ownerId]);
  if (connectWithMembers) {
    const refs = new Set(memberRefs);
    for (const m of members) {
      if (refs.has(m.ref) && m.connects && !m.left && !m.removed && m.userId !== ownerId) targets.add(m.userId);
    }
  }
  targets.delete(viewerId);
  for (const id of blocked) targets.delete(id);
  for (const id of unfriended) targets.delete(id);
  return [...targets];
}

export type RemoveOutcome = "removed" | "already_removed" | "owner" | "not_found";

/** 外す（作った人）の0行のときの読み直しの結果（「振る舞い 4.」） */
export function removalOutcome(target: { isOwner: boolean; removed: boolean } | null): Exclude<RemoveOutcome, "removed"> {
  if (!target) return "not_found";
  if (target.isOwner) return "owner";
  return target.removed ? "already_removed" : "not_found";
}

export type LeaveOutcome = "left" | "already_left" | "owner" | "not_found";

/** 抜ける（入った人）の0行のときの読み直しの結果（「振る舞い 5.」） */
export function leaveOutcome(row: { isOwner: boolean; left: boolean; removed: boolean } | null): Exclude<LeaveOutcome, "left"> {
  if (!row || row.removed) return "not_found";
  if (row.isOwner) return "owner";
  return row.left ? "already_left" : "not_found";
}

// ---- グループ（docs/specs/T-68-ring-group.md「前提」） ----

/** 作った人だけの操作（名前を変える・新しいリンクを作る・なくす）を、その閲覧者がしてよいか */
export function canManageRing(ring: { ownerId: string }, viewerId: string): boolean {
  return ring.ownerId === viewerId;
}

/** リンクで今入れるか（作った人の画面の「〇〇まで入れます」。止めていない・期限内・10人に達していない） */
export function isLinkActive(ring: { expiresAt: number; revokedAt: number | null; seats: number }, now: number): boolean {
  return ring.revokedAt === null && ring.expiresAt > now && ring.seats < RING_MAX_MEMBERS;
}

/**
 * 新しいリンクを作ったあとのリンクの状態（止めたのを戻し、期限を新しくする。前のトークンは使えなくなる）。
 * 状態の遷移はこの関数で決め、infra の条件付きの UPDATE が同じ値を書く
 */
export function renewedLink(params: { now: number; expiresInDays: 1 | 3 | 7 }): { expiresAt: number; revokedAt: null } {
  return { expiresAt: params.now + params.expiresInDays * 24 * 60 * 60 * 1000, revokedAt: null };
}
