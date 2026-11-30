import type {
  CreatedLinkInvite,
  CreateLinkInviteRequest,
  DirectInvite,
  LinkInvite,
  LinkInviteLookupResponse,
  RespondLinkInviteRequest,
} from "@kokohima/shared";
import type { AppDeps, Bindings } from "../../env";
import { getInviterProfile, getPublicProfiles } from "../../identity/application/auth";
import type { Cursor } from "../../shared/cursor";
import { randomToken, sha256 } from "../../shared/crypto";
import { friendshipEstablishStatements, isBlockedEitherWay, noBlockBetween } from "../../social/application/friendships";
import { checkInviteTime, DAILY_SEND_LIMIT, isSameRange, SEND_WINDOW_MS } from "../domain/directInvite";
import {
  isPendingLinkInvite,
  LINK_INVITE_KEEP_MS,
  linkInviteExpiresAt,
  linkInviteRetryAfterSeconds,
  PENDING_LINK_INVITE_LIMIT,
  revokeOutcome,
  statusAfterResponse,
} from "../domain/linkInvite";
import * as repo from "../infra/linkInviteRepository";
import { getInvite } from "./directInvites";

// 誘いのリンクのユースケース（docs/specs/T-37-invite-from-invitation.md「振る舞い」）。
// 送り手の操作は requireAuth の閲覧者だけ。受け手はトークンのハッシュでリンクを引き、閲覧者 ID を UPDATE の条件に入れる

type Ctx = { env: Bindings; deps: AppDeps };

const iso = (ms: number) => new Date(ms).toISOString();
/** 長すぎるトークンは、400 でなく使えないリンクと同じ404 */
const TOKEN_MAX = 128;

const toDto = (r: repo.LinkInviteRow): LinkInvite => ({
  id: r.id,
  startsAt: iso(r.starts_at),
  endsAt: iso(r.ends_at),
  area: r.area,
  message: r.message,
  url: r.url,
  expiresAt: iso(r.expires_at),
  createdAt: iso(r.created_at),
});

const pendingOf = (r: repo.LinkInviteRow) => ({ expiresAt: r.expires_at, revokedAt: r.revoked_at, claimedAt: r.claimed_at });

/** outbox のイベント。payload は ID と occurredAt だけ（ひとこと・エリア・URL・時刻は入れない） */
const event = (type: string, payload: Record<string, unknown>) => ({
  id: crypto.randomUUID(),
  type,
  payload: JSON.stringify(payload),
});

// ---- 作る（送り手） ----

export type CreateResult =
  | { kind: "created"; link: CreatedLinkInvite }
  | { kind: "invalid" }
  | { kind: "display_name_required" }
  | { kind: "rate_limited"; retryAfterSeconds: number };

export async function createLinkInvite(ctx: Ctx, viewerId: string, input: CreateLinkInviteRequest): Promise<CreateResult> {
  const now = ctx.deps.now();
  const startsAt = Date.parse(input.startsAt);
  const endsAt = Date.parse(input.endsAt);
  if (checkInviteTime(startsAt, endsAt, now)) return { kind: "invalid" };
  // 受け手に名前を見せて確かめてもらうため（T-02 と同じ）
  const me = (await getPublicProfiles(ctx, viewerId, [viewerId])).get(viewerId);
  if (!me?.displayName) return { kind: "display_name_required" };

  const token = randomToken();
  const row: repo.NewLinkInvite = {
    id: crypto.randomUUID(),
    senderId: viewerId,
    tokenHash: await sha256(token),
    startsAt,
    endsAt,
    area: input.area,
    message: input.message,
    url: input.url,
    expiresAt: linkInviteExpiresAt(input.expiresIn, startsAt, now),
    now,
  };
  const since = now - SEND_WINDOW_MS;
  const inserted = await repo.insertLinkInvite(ctx.env.DB, row, {
    since,
    sendLimit: DAILY_SEND_LIMIT,
    pendingLimit: PENDING_LINK_INVITE_LIMIT,
  });
  if (!inserted) {
    const why = await repo.diagnoseLinkInviteLimits(ctx.env.DB, viewerId, since, now);
    const retryAfterSeconds = linkInviteRetryAfterSeconds(
      {
        sentFull: why.sent >= DAILY_SEND_LIMIT,
        oldestSent: why.oldest,
        pendingFull: why.pending >= PENDING_LINK_INVITE_LIMIT,
        earliestPendingExpiry: why.earliest,
      },
      now,
    );
    return { kind: "rate_limited", retryAfterSeconds };
  }
  return {
    kind: "created",
    link: {
      id: row.id,
      // トークンはフラグメントに入れる（サーバーのログや Referer に残さない）。作ったときの応答でだけ返す
      shareUrl: `${ctx.env.APP_ORIGIN}/kokodou#t=${token}`,
      startsAt: iso(startsAt),
      endsAt: iso(endsAt),
      area: row.area,
      message: row.message,
      url: row.url,
      expiresAt: iso(row.expiresAt),
      createdAt: iso(now),
    },
  };
}

export async function listLinkInvites(ctx: Ctx, viewerId: string, limit: number, cursor: Cursor | null) {
  const rows = await repo.listPendingLinkInvites(ctx.env.DB, viewerId, ctx.deps.now(), limit, cursor);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    items: page.map(toDto),
    nextCursor: rows.length > limit && last ? { k: last.created_at, id: last.id } : null,
  };
}

/** 無効にする。自分の返事待ち・無効化済み・期限切れは done、返事が来たあとは invalid_state、他人の・存在しないは not_found */
export async function revokeLinkInvite(ctx: Ctx, viewerId: string, id: string): Promise<"done" | "invalid_state" | "not_found"> {
  if (await repo.revokeOwnLinkInvite(ctx.env.DB, viewerId, id, ctx.deps.now())) return "done";
  const own = await repo.findOwnLinkInvite(ctx.env.DB, viewerId, id);
  if (!own) return "not_found";
  return revokeOutcome(pendingOf(own));
}

/** 全端末ログアウトのとき、閲覧者の返事待ちの誘いのリンクをすべて止める（決めたこと15） */
export async function revokeAllLinkInvites(ctx: Ctx, viewerId: string) {
  await repo.revokeAllPendingLinkInvites(ctx.env.DB, viewerId, ctx.deps.now());
}

// ---- 開く・返事する（受け手） ----

/** トークンのハッシュで、返事を待っているリンクを引く。理由にかかわらず使えなければ null */
async function usableByToken(ctx: Ctx, token: string | undefined) {
  if (!token || token.length > TOKEN_MAX) return null;
  const tokenHash = await sha256(token);
  const link = await repo.findLinkInviteByTokenHash(ctx.env.DB, tokenHash);
  if (!link || !isPendingLinkInvite(pendingOf(link), ctx.deps.now())) return null;
  return { link, tokenHash };
}

/**
 * 開く（何も書かない）。使えるなら送り手の名前とアイコン・日時を返し、details はログインしているときだけ中身を入れる。
 * viewerId（ログインしていれば）と送り手の間に、どちらかの向きのブロックがあれば、使えないリンクと同じ null（T-33）
 */
export async function lookupLinkInvite(
  ctx: Ctx,
  token: string | undefined,
  viewerId: string | null,
): Promise<LinkInviteLookupResponse | null> {
  const found = await usableByToken(ctx, token);
  if (!found) return null;
  const { link } = found;
  if (viewerId && viewerId !== link.sender_id && (await isBlockedEitherWay(ctx.env.DB, viewerId, link.sender_id))) return null;
  // 渡すのは、トークンのハッシュで引いたリンクの送り手の ID だけ
  const inviter = await getInviterProfile(ctx, link.sender_id);
  if (!inviter) return null;
  return {
    linkInviteId: link.id,
    inviter: { displayName: inviter.displayName, avatarUrl: inviter.avatarUrl },
    startsAt: iso(link.starts_at),
    endsAt: iso(link.ends_at),
    details: viewerId ? { area: link.area, message: link.message, url: link.url } : null,
  };
}

export type RespondResult =
  | { kind: "created"; invite: DirectInvite }
  /** keepCookie：画面に出したリンクと Cookie のリンクが違う（別のタブで上書きされた）ので、Cookie は消さない */
  | { kind: "not_found"; keepCookie?: boolean }
  | { kind: "own_link" }
  /** 閲覧者の表示名が未設定。名前を決めてからやり直せるよう、Cookie は消さない（T-31） */
  | { kind: "display_name_required" }
  /** 代わりの時間が正しくない（400）。Cookie は消さない */
  | { kind: "invalid" };

/** 返事する（「振る舞い 3.」）。できる誘いの受け手は、いつも閲覧者 */
export async function respondLinkInvite(
  ctx: Ctx,
  viewerId: string,
  token: string | undefined,
  input: RespondLinkInviteRequest,
): Promise<RespondResult> {
  // 1. Cookie のリンク。使えなければ理由にかかわらず404
  const found = await usableByToken(ctx, token);
  if (!found) return { kind: "not_found" };
  const { link, tokenHash } = found;
  // 閲覧者と送り手の間にどちらかの向きのブロックがあれば、使えないリンクと同じ404（「2.」の1と同じ条件。手前で 409・400 を返して区別させない）。
  // batch の UPDATE の条件（noBlockBetween）は、確かめたあとにブロックされた競合を止めるために残す
  if (link.sender_id !== viewerId && (await isBlockedEitherWay(ctx.env.DB, viewerId, link.sender_id))) return { kind: "not_found" };
  // 2. 画面に出したリンクと同じか
  if (link.id !== input.linkInviteId) return { kind: "not_found", keepCookie: true };
  // 3. 自分のリンク → 表示名
  if (link.sender_id === viewerId) return { kind: "own_link" };
  const me = (await getPublicProfiles(ctx, viewerId, [viewerId])).get(viewerId);
  if (!me?.displayName) return { kind: "display_name_required" };

  // 4. 代わりの時間は今の時刻で確かめる（T-04 と同じ）
  const now = ctx.deps.now();
  let counter: { startsAt: number; endsAt: number } | null = null;
  if (input.response === "counter") {
    counter = { startsAt: Date.parse(input.startsAt), endsAt: Date.parse(input.endsAt) };
    if (checkInviteTime(counter.startsAt, counter.endsAt, now)) return { kind: "invalid" };
    if (isSameRange(counter, { startsAt: link.starts_at, endsAt: link.ends_at })) return { kind: "invalid" };
  }

  // 5. 1つの batch：使い切る → 誘い → 予定 → 友達 → outbox → 中身を消す
  const inviteId = crypto.randomUUID();
  const claimId = crypto.randomUUID();
  const occurredAt = iso(now);
  const meetupId = crypto.randomUUID();
  const notice =
    input.response === "decline"
      ? event("DirectInviteDeclined", { userId: link.sender_id, inviteId, actorId: viewerId, occurredAt })
      : input.response === "counter"
        ? event("DirectInviteCounterProposed", { userId: link.sender_id, inviteId, actorId: viewerId, occurredAt })
        : null;
  const claimed = await repo.claimLinkInvite(
    ctx.env.DB,
    {
      linkInviteId: link.id,
      tokenHash,
      senderId: link.sender_id,
      viewerId,
      inviteId,
      status: statusAfterResponse(input.response),
      counter,
      meetup:
        input.response === "accept"
          ? {
              id: meetupId,
              startsAt: link.starts_at,
              endsAt: link.ends_at,
              event: event("MeetupConfirmed", {
                meetupId,
                inviteId,
                participantIds: [link.sender_id, viewerId],
                occurredAt,
              }),
            }
          : null,
      event: notice,
      hasUrl: link.url !== null,
      now,
    },
    claimId,
    noBlockBetween,
    friendshipEstablishStatements(ctx.env.DB, {
      viewerId,
      otherId: link.sender_id,
      now,
      guard: repo.befriendGuard(link.id, claimId, link.sender_id, viewerId),
    }),
  );
  // 6. 効かなければ、同時に別の人が返事した・無効化された・期限が過ぎた・どちらかが退会した・ブロックがある
  if (!claimed) return { kind: "not_found" };
  const invite = await getInvite(ctx, viewerId, inviteId);
  return invite ? { kind: "created", invite } : { kind: "not_found" };
}

// ---- 退会・掃除 ----

/** 退会（T-16 入口を止める段）：送り手の誘いのリンクを消す文。identity の退会の batch に入れる */
export const withdrawalPurgeLinkInviteStatements = (d1: D1Database, userId: string) =>
  repo.withdrawalPurgeLinkInviteStatements(d1, userId);

/** 毎分の掃除（T-17「1.」）。消した数 */
export const deleteFinishedLinkInvites = (d1: D1Database, now: number, limit: number) =>
  repo.deleteFinishedLinkInvites(d1, now, LINK_INVITE_KEEP_MS, limit);
