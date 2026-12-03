import type { CreateRingRequest, JoinRingRequest, RenewRingLinkRequest, UpdateRingRequest } from "@kokohima/shared";
import { unfriendPurgeSharingStatements } from "../../availability/application/sharing";
import type { AppDeps, Bindings } from "../../env";
import { getPublicProfiles, getRingMemberProfiles } from "../../identity/application/auth";
import { decodeCursor, encodeCursor } from "../../shared/cursor";
import { randomToken, sha256 } from "../../shared/crypto";
import { DAY_MS, expiresAt, ISSUE_LIMIT_PER_DAY, issueRetryAfterSeconds } from "../domain/inviteLink";
import { canManageRing, connectTargets, isLinkActive, isRingUsable, leaveOutcome, removalOutcome, renewedLink, type LeaveOutcome, type RemoveOutcome } from "../domain/ring";
import * as repo from "../infra/repository";
import * as rings from "../infra/ringRepository";

// 輪のリンクのユースケース（docs/specs/T-38-ring-link.md「振る舞い」）
// 閲覧者IDは呼び出し側（requireAuth）から受け取り、body・query のユーザーIDは使わない（本文にユーザー ID の項目はない）

type Ctx = { env: Bindings; deps: AppDeps };

const iso = (ms: number) => new Date(ms).toISOString();
/** トークンの長さの上限（招待リンクと同じ。長すぎるものは400でなく404） */
const MAX_TOKEN_LENGTH = 128;

export class BadCursor extends Error {}

/** グループのリンクの URL（画面の言葉に合わせて /group。前に作った /ring のリンクも同じ受け口で開く。docs/specs/T-68-ring-group.md 決めたこと2） */
const ringLinkUrl = (ctx: Ctx, token: string) => `${ctx.env.APP_ORIGIN}/group#t=${token}`;

export type CreateRingResult =
  | { kind: "created"; ring: { id: string; name: string; url: string; expiresAt: string; createdAt: string } }
  | { kind: "display_name_required" }
  | { kind: "rate_limited"; retryAfterSeconds: number };

/** 作る（「振る舞い 1.」）。outbox には何も書かない */
export async function createRing(ctx: Ctx, viewerId: string, input: Required<CreateRingRequest>): Promise<CreateRingResult> {
  const now = ctx.deps.now();
  const me = (await getPublicProfiles(ctx, viewerId, [viewerId])).get(viewerId);
  if (!me?.displayName) return { kind: "display_name_required" };

  const since = now - DAY_MS;
  const db = repo.db(ctx.env.DB);
  const rateLimited = async () => ({
    kind: "rate_limited" as const,
    retryAfterSeconds: issueRetryAfterSeconds(await repo.recentInviteCreatedAts(db, viewerId, since), now) ?? 1,
  });
  if (issueRetryAfterSeconds(await repo.recentInviteCreatedAts(db, viewerId, since), now) !== null) return rateLimited();

  const token = randomToken();
  const id = crypto.randomUUID();
  const exp = expiresAt(now, input.expiresInDays);
  // 上限の判定と追加は1つの文で行う（招待リンクとあわせて20本。同時に送られても超えない）
  const inserted = await rings.insertRingWithinLimit(
    ctx.env.DB,
    { id, ownerId: viewerId, name: input.name, tokenHash: await sha256(token), expiresAt: exp, createdAt: now, ownerRef: crypto.randomUUID() },
    since,
    ISSUE_LIMIT_PER_DAY,
  );
  if (!inserted) return rateLimited();
  return {
    kind: "created",
    // トークンはフラグメントに入れ、作ったときの応答でだけ返す（T-02 と同じ）
    ring: { id, name: input.name, url: ringLinkUrl(ctx, token), expiresAt: iso(exp), createdAt: iso(now) },
  };
}

/** 閲覧者が入っている輪（外された・抜けた・消えた輪は出ない） */
export async function listRings(ctx: Ctx, viewerId: string, limit: number, cursor: string | undefined) {
  let parsed = null;
  if (cursor !== undefined) {
    parsed = decodeCursor(cursor);
    if (!parsed) throw new BadCursor();
  }
  const rows = await rings.listRingsOf(ctx.env.DB, viewerId, limit, parsed);
  const page = rows.slice(0, limit);
  // 作った人の ID は、閲覧者の条件で SQL から引いたものだけ
  const owners = await getPublicProfiles(ctx, viewerId, [...new Set(page.map((r) => r.ownerId))]);
  const last = page.at(-1);
  return {
    items: page.map((r) => {
      const isOwner = r.ownerId === viewerId;
      return {
        id: r.id,
        name: r.name,
        isOwner,
        ownerName: owners.get(r.ownerId)?.displayName ?? null,
        expiresAt: iso(r.expiresAt),
        // 止めたことは作った人にだけ返す（決めたこと17）
        revokedAt: isOwner && r.revokedAt !== null ? iso(r.revokedAt) : null,
        joinedAt: iso(r.joinedAt),
      };
    }),
    nextCursor: rows.length > limit && last ? encodeCursor({ k: last.joinedAt, id: last.id }) : null,
  };
}

/** グループの1件（docs/specs/T-68-ring-group.md「出力」）。入っていなければ null（404） */
export async function getRing(ctx: Ctx, viewerId: string, ringId: string) {
  const row = await rings.ringDetailFor(ctx.env.DB, ringId, viewerId);
  if (!row) return null;
  // 作った人の ID は、閲覧者が入っているグループの行から SQL で引いたものだけ
  const owner = (await getRingMemberProfiles(ctx, [row.ownerId])).get(row.ownerId);
  const isOwner = canManageRing(row, viewerId);
  const now = ctx.deps.now();
  return {
    id: row.id,
    name: row.name,
    isOwner,
    owner: { displayName: owner?.displayName ?? null, avatarUrl: owner?.avatarUrl ?? null },
    // リンクの状態は作った人にだけ返す。URL は返さない（作ったときの応答でだけ返す）
    link: isOwner
      ? { expiresAt: iso(row.expiresAt), active: isLinkActive(row, now) }
      : null,
  };
}

/**
 * グループの人（docs/specs/T-68-ring-group.md「出力」）。入っていなければ null（404）。
 * friendId は、絞り込みと募集のチップに入れる人（今も入っていて閲覧者の友達）だけに入れる
 */
export async function listRingMembers(ctx: Ctx, viewerId: string, ringId: string) {
  const rows = await rings.membersFor(ctx.env.DB, ringId, viewerId);
  if (!rows) return null;
  const viewerIsOwner = await rings.ownsRing(ctx.env.DB, ringId, viewerId);
  // 渡す ID は、閲覧者の条件で SQL から引いたグループの人だけ
  const profiles = await getRingMemberProfiles(ctx, rows.map((r) => r.userId));
  return {
    items: rows.map((r) => {
      const p = profiles.get(r.userId);
      const friend = r.sharesMine !== null;
      return {
        ref: r.ref,
        displayName: p?.displayName ?? null,
        avatarUrl: p?.avatarUrl ?? null,
        isOwner: r.isOwner,
        joinedAt: viewerIsOwner ? iso(r.joinedAt) : null,
        friendId: friend ? r.userId : null,
        sharesMyAvailability: r.sharesMine,
      };
    }),
    nextCursor: null,
  };
}

/** 他のコンテキスト向け：閲覧者がそのグループに今も入っているか（「みんな」の絞り込みの404。docs/specs/T-68-ring-group.md「API」） */
export async function isRingMember(env: Bindings, viewerId: string, ringId: string) {
  return (await rings.ringDetailFor(env.DB, ringId, viewerId)) !== null;
}

/**
 * 他のコンテキスト向け：閲覧者に見せるグループの人を返す SQL の部品（docs/specs/T-68-ring-group.md「前提」）。
 * 「みんな」の絞り込みは、枠を読む文に `user_id IN (この部品)` を足す。ring・viewer はバインドの名前
 */
export const ringMembersVisibleTo = rings.ringMembersVisibleTo;

/** 名前を変える（誰にも知らせない）。作った人のグループでなければ null（404） */
export async function renameRing(ctx: Ctx, viewerId: string, ringId: string, input: UpdateRingRequest) {
  if (!(await rings.renameOwnRing(ctx.env.DB, ringId, viewerId, input.name))) return null;
  return getRing(ctx, viewerId, ringId);
}

/** グループをなくす（誰にも知らせない。グループでできた友達は残る）。作った人のグループでなければ false（404） */
export async function deleteRing(ctx: Ctx, viewerId: string, ringId: string) {
  return rings.deleteOwnRing(ctx.env.DB, ringId, viewerId);
}

export type RenewRingLinkResult =
  | { kind: "renewed"; link: { url: string; expiresAt: string } }
  | { kind: "not_found" }
  | { kind: "rate_limited"; retryAfterSeconds: number };

/** 新しいリンクを作る（作った人。前のリンクは使えなくなる。招待リンク・グループの作成とあわせて24時間20本） */
export async function renewRingLink(
  ctx: Ctx,
  viewerId: string,
  ringId: string,
  input: Required<RenewRingLinkRequest>,
): Promise<RenewRingLinkResult> {
  const d1 = ctx.env.DB;
  if (!(await rings.ownsRing(d1, ringId, viewerId))) return { kind: "not_found" };
  const now = ctx.deps.now();
  const since = now - DAY_MS;
  const db = repo.db(d1);
  const rateLimited = async () => ({
    kind: "rate_limited" as const,
    retryAfterSeconds: issueRetryAfterSeconds(await repo.recentInviteCreatedAts(db, viewerId, since), now) ?? 1,
  });
  if (issueRetryAfterSeconds(await repo.recentInviteCreatedAts(db, viewerId, since), now) !== null) return rateLimited();

  const token = randomToken();
  const exp = renewedLink({ now, expiresInDays: input.expiresInDays }).expiresAt;
  const renewed = await rings.renewLinkWithinLimit(d1, {
    issueId: crypto.randomUUID(),
    ringId,
    viewerId,
    tokenHash: await sha256(token),
    expiresAt: exp,
    now,
    since,
    limit: ISSUE_LIMIT_PER_DAY,
  });
  if (renewed) return { kind: "renewed", link: { url: ringLinkUrl(ctx, token), expiresAt: iso(exp) } };
  // 書けなかった：読み直し、自分のグループなら上限、ほかは404
  return (await rings.ownsRing(d1, ringId, viewerId)) ? rateLimited() : { kind: "not_found" };
}

/** 止める。作った人の輪でなければ false（404） */
export async function revokeRing(ctx: Ctx, viewerId: string, ringId: string) {
  return rings.revokeOwnRing(ctx.env.DB, ringId, viewerId, ctx.deps.now());
}

/** 全端末ログアウトのとき、作った輪のリンクをすべて止める（招待リンクと同じ） */
export async function revokeAllRings(ctx: Ctx, viewerId: string) {
  await rings.revokeAllOwnRings(ctx.env.DB, viewerId, ctx.deps.now());
}

/** 外す（「振る舞い 4.」）。outbox には何も書かない（相手にも輪の人にも知らせない） */
export async function removeRingMember(ctx: Ctx, viewerId: string, ringId: string, ref: string): Promise<RemoveOutcome> {
  const d1 = ctx.env.DB;
  const target = await rings.removalTarget(d1, ringId, ref, viewerId);
  if (!target || target.isOwner || target.removed) return removalOutcome(target);
  // 解除と同じく、輪でできた組の両方向の「見せる」の公開設定を同じ batch で消す（T-17「7.」）
  const sharing = target.friendIds.flatMap((friendId) => unfriendPurgeSharingStatements(d1, target.userId, friendId));
  if (await rings.removeInBatch(d1, { ringId, ref, viewerId, now: ctx.deps.now() }, sharing)) return "removed";
  return removalOutcome(await rings.removalTarget(d1, ringId, ref, viewerId));
}

/** 抜ける（「振る舞い 5.」）。友達・ring_connections はそのまま */
export async function leaveRing(ctx: Ctx, viewerId: string, ringId: string): Promise<LeaveOutcome> {
  if (await rings.leaveRing(ctx.env.DB, ringId, viewerId, ctx.deps.now())) return "left";
  return leaveOutcome(await rings.ownRow(ctx.env.DB, ringId, viewerId));
}

type UsableRing = { ring: rings.RingRow; tokenHash: string; alreadyMember: boolean };

/**
 * トークンの輪が使えるか（「振る舞い 2.」の1）。使えなければ理由にかかわらず null。
 * viewerId があれば、外された人・作った人とのブロック・作った人との解除の記録（T-89 決めたこと3）も確かめる。
 * 入っている人にも、使えない輪は null（決めたこと19）
 */
async function usableRing(ctx: Ctx, token: string | undefined, viewerId: string | undefined): Promise<UsableRing | null> {
  if (!token || token.length > MAX_TOKEN_LENGTH) return null;
  const tokenHash = await sha256(token);
  const ring = await rings.findRingByTokenHash(ctx.env.DB, tokenHash);
  if (!ring) return null;
  const viewer = viewerId ? await rings.viewerInRing(ctx.env.DB, ring.id, viewerId) : null;
  if (!isRingUsable(ring, ctx.deps.now(), viewer ?? undefined)) return null;
  return { ring, tokenHash, alreadyMember: viewer?.active ?? false };
}

/** 開く（lookup）。何も書かない */
export async function lookupRing(ctx: Ctx, token: string | undefined, viewerId?: string) {
  const found = await usableRing(ctx, token, viewerId);
  if (!found) return null;
  const { ring } = found;
  const members = await rings.lookupMembers(ctx.env.DB, ring.id, viewerId ?? null);
  // 渡す ID は、トークンのハッシュで引いた輪の人だけ
  const profiles = await getRingMemberProfiles(ctx, [ring.ownerId, ...members.map((m) => m.userId)]);
  const owner = profiles.get(ring.ownerId);
  if (!owner) return null;
  return {
    ringId: ring.id,
    name: ring.name,
    owner: { displayName: owner.displayName, avatarUrl: owner.avatarUrl },
    members: members.map((m) => {
      const p = profiles.get(m.userId);
      return { ref: m.ref, displayName: p?.displayName ?? null, avatarUrl: p?.avatarUrl ?? null };
    }),
    alreadyMember: found.alreadyMember,
  };
}

export type JoinResult =
  | { kind: "joined" | "already_member"; ring: { id: string; name: string }; newFriends: { id: string; displayName: string | null; avatarUrl: string | null }[] }
  /** keepCookie：表示した輪と Cookie の輪が違う（別のタブで上書きされた）ので、Cookie は消さない */
  | { kind: "not_found"; keepCookie?: boolean }
  /** 閲覧者の表示名が未設定。名前を決めてからやり直せるよう、Cookie は消さない（T-31） */
  | { kind: "display_name_required" };

/** 入る（「振る舞い 3.」） */
export async function joinRing(ctx: Ctx, viewerId: string, token: string | undefined, input: JoinRingRequest): Promise<JoinResult> {
  // 1. Cookie のトークンの輪。使えなければ（外された人・作った人とのブロック・作った人との解除の記録を含む）404
  const found = await usableRing(ctx, token, viewerId);
  if (!found) return { kind: "not_found" };
  const { ring } = found;
  // 2. 画面に出した輪と同じか
  if (ring.id !== input.ringId) return { kind: "not_found", keepCookie: true };
  // 3. 表示名が空の友達を新しく作らない
  const me = (await getPublicProfiles(ctx, viewerId, [viewerId])).get(viewerId);
  if (!me?.displayName) return { kind: "display_name_required" };
  const summary = { id: ring.id, name: ring.name };
  // 4. もう入っている（作った人が自分の輪を開いた場合も）。何も書かない
  if (found.alreadyMember) return { kind: "already_member", ring: summary, newFriends: [] };

  // 5. 1つの batch。友達になる相手は集約の connectTargets で決め、batch の SQL が同じ条件で守る
  //    （ほかの輪の ref・ユーザー ID を渡しても友達にならない）
  const memberRefs = input.connectWithMembers ? input.memberRefs : [];
  const members = await rings.membersByRefs(ctx.env.DB, ring.id, viewerId, memberRefs);
  const candidateIds = connectTargets({
    ownerId: ring.ownerId,
    viewerId,
    connectWithMembers: input.connectWithMembers,
    memberRefs,
    members,
    blocked: new Set(members.filter((m) => m.blocked).map((m) => m.userId)),
    // この輪で閲覧者と解除・ブロックした組の相手（T-89 決めたこと1・2）。作った人との記録は 1 の usableRing で404にしている
    unfriended: new Set(members.filter((m) => m.unfriended).map((m) => m.userId)),
  });
  const outcome = await rings.joinInBatch(ctx.env.DB, {
    ringId: ring.id,
    tokenHash: found.tokenHash,
    viewerId,
    connects: input.connectWithMembers,
    memberRefs,
    candidateIds,
    now: ctx.deps.now(),
  });
  if (outcome.kind === "unusable") return { kind: "not_found" };
  if (outcome.kind === "already_member") return { kind: "already_member", ring: summary, newFriends: [] };
  // 新しく友達になった人（閲覧者の友達なのでアイコンも入る）
  const profiles = await getPublicProfiles(ctx, viewerId, outcome.newFriendIds);
  const newFriends = outcome.newFriendIds.flatMap((id) => {
    const p = profiles.get(id);
    return p ? [p] : [];
  });
  return { kind: "joined", ring: summary, newFriends };
}
