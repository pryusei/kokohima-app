import {
  acceptInviteRequestSchema,
  createBlockRequestSchema,
  createInviteLinkRequestSchema,
  createRingRequestSchema,
  inviteLookupRequestSchema,
  joinRingRequestSchema,
  listQuerySchema,
  renewRingLinkRequestSchema,
  ringLookupRequestSchema,
  updateFriendRequestSchema,
  updateRingRequestSchema,
} from "@kokohima/shared";
import { Hono, type Context } from "hono";
import * as z from "zod";
import type { AppEnv } from "../env";
import { countStep } from "../analytics/http/countStep";
import { optionalActiveViewerId, requireActiveSession, requireAuth, requireSameOrigin } from "../identity/middleware";
import {
  clearInviteCookie,
  clearRingCookie,
  getInviteCookie,
  getRingCookie,
  setInviteCookie,
  setRingCookie,
} from "../http/inviteCookie";
import { problem, problemFrom } from "../http/problem";
import { rateLimit } from "../http/rateLimit";
import { requireSafetyOpen } from "../http/safetyOpen";
import { validationFailed } from "../http/validation";
import * as blocks from "./application/blocks";
import * as rings from "./application/rings";
import * as social from "./application/social";

// 友達と招待リンクのAPI（docs/specs/T-02-friends.md「API」）と輪のリンク（docs/specs/T-38-ring-link.md「API」）

const ctx = (c: Context<AppEnv>) => ({ env: c.env, deps: c.var.deps });
const notFound = (c: Context<AppEnv>) => problemFrom(c, 404, "not_found", "Not Found");
const uuid = z.uuid();

async function json(c: Context<AppEnv>) {
  return c.req.json().catch(() => null);
}

export function socialRoutes() {
  const app = new Hono<AppEnv>();

  app.post("/invite-links", requireAuth, requireActiveSession, async (c) => {
    const body = createInviteLinkRequestSchema.safeParse((await json(c)) ?? {});
    if (!body.success) return validationFailed(c, body.error);
    const result = await social.createInviteLink(ctx(c), c.var.viewer.userId, body.data);
    if (result.kind === "display_name_required") {
      return problem(c.get("requestId"), 409, "invalid_state", "Display name required");
    }
    if (result.kind === "rate_limited") {
      const res = problem(c.get("requestId"), 429, "rate_limited", "Too Many Requests");
      res.headers.set("Retry-After", String(result.retryAfterSeconds));
      return res;
    }
    c.header("Cache-Control", "no-store");
    // 招待のリンクを作れた数（docs/specs/T-128-invite-funnel.md「振る舞い 2.」）
    countStep(c, { step: "invite_created", provider: "", detail: "friend" });
    return c.json(result.link, 201);
  });

  app.get("/invite-links", requireAuth, requireActiveSession, async (c) => {
    const query = listQuerySchema.safeParse(c.req.query());
    if (!query.success) return validationFailed(c, query.error);
    try {
      return c.json(await social.listInviteLinks(ctx(c), c.var.viewer.userId, query.data.limit, query.data.cursor));
    } catch (err) {
      if (err instanceof social.BadCursor) return validationFailed(c, null);
      throw err;
    }
  });

  app.post(
    "/invite-links/lookup",
    requireSameOrigin,
    rateLimit({ group: "invite_lookup", limiter: "RL_PUBLIC", by: "ip" }),
    async (c) => {
    const body = inviteLookupRequestSchema.safeParse((await json(c)) ?? {});
    if (!body.success) return validationFailed(c, body.error);
    // 本文のトークン（最初に開いたとき）か、招待Cookieのトークン（ログインをはさんだ後）
    const token = body.data.token ?? getInviteCookie(c);
    // ログインしていれば、発行者との間のブロックを確かめる（使えないリンクと同じ404。T-33）。
    // 失効・退会したセッションのアクセストークンは未ログインと同じ（docs/specs/T-89-ring-rejoin-session.md 決めたこと7）
    const found = await social.lookupInvite(ctx(c), token, (await optionalActiveViewerId(c)) ?? undefined);
    if (!found || !token) {
      clearInviteCookie(c);
      return notFound(c);
    }
    setInviteCookie(c, token);
    c.header("Cache-Control", "no-store");
    return c.json(found);
  });

  app.post("/invite-links/accept", requireSameOrigin, requireAuth, requireActiveSession, async (c) => {
    const body = acceptInviteRequestSchema.safeParse(await json(c));
    if (!body.success) return validationFailed(c, body.error);
    const result = await social.acceptInvite(ctx(c), c.var.viewer.userId, getInviteCookie(c), body.data.linkId);
    switch (result.kind) {
      case "own_link":
        clearInviteCookie(c);
        return problemFrom(c, 409, "invalid_state", "Own invite link");
      case "display_name_required":
        // 名前を決めてから同じ画面でやり直せるよう、招待Cookieは消さない（T-31）
        return problemFrom(c, 409, "invalid_state", "Display name required");
      case "not_found":
        // 表示したリンクと違う（別のタブで上書きされた）ときは、正しいタブから続けられるよう消さない
        if (!result.keepCookie) clearInviteCookie(c);
        return notFound(c);
      default:
        clearInviteCookie(c);
        return c.json({ friend: result.friend, alreadyFriends: result.kind === "already_friends" }, result.kind === "created" ? 201 : 200);
    }
  });

  app.post("/invite-links/:id/revoke", requireAuth, requireActiveSession, async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success || !(await social.revokeInviteLink(ctx(c), c.var.viewer.userId, id.data))) return notFound(c);
    return c.body(null, 204);
  });

  // 輪のリンク（docs/specs/T-38-ring-link.md「API」）。requireAuth の経路は、読み取りも含めて requireActiveSession を付ける
  app.post("/rings", requireAuth, requireActiveSession, async (c) => {
    const body = createRingRequestSchema.safeParse(await json(c));
    if (!body.success) return validationFailed(c, body.error);
    const result = await rings.createRing(ctx(c), c.var.viewer.userId, body.data);
    if (result.kind === "display_name_required") return problemFrom(c, 409, "invalid_state", "Display name required");
    if (result.kind === "rate_limited") {
      const res = problem(c.get("requestId"), 429, "rate_limited", "Too Many Requests");
      res.headers.set("Retry-After", String(result.retryAfterSeconds));
      return res;
    }
    c.header("Cache-Control", "no-store");
    countStep(c, { step: "invite_created", provider: "", detail: "group" });
    return c.json(result.ring, 201);
  });

  app.get("/rings", requireAuth, requireActiveSession, async (c) => {
    const query = listQuerySchema.safeParse(c.req.query());
    if (!query.success) return validationFailed(c, query.error);
    try {
      c.header("Cache-Control", "no-store");
      return c.json(await rings.listRings(ctx(c), c.var.viewer.userId, query.data.limit, query.data.cursor));
    } catch (err) {
      if (err instanceof rings.BadCursor) return validationFailed(c, null);
      throw err;
    }
  });

  app.post(
    "/rings/lookup",
    requireSameOrigin,
    rateLimit({ group: "ring_lookup", limiter: "RL_PUBLIC", by: "ip" }),
    async (c) => {
      const body = ringLookupRequestSchema.safeParse((await json(c)) ?? {});
      if (!body.success) return validationFailed(c, body.error);
      // 本文のトークン（最初に開いたとき）か、輪のCookieのトークン（ログインをはさんだ後）
      const token = body.data.token ?? getRingCookie(c);
      // Bearer は外された人・ブロック・解除の記録・alreadyMember・members の除外にだけ使う。
      // 正しくない・セッションが失効している（ログアウト・退会のあと）なら未ログインと同じ（docs/specs/T-89-ring-rejoin-session.md 決めたこと7）
      const found = await rings.lookupRing(ctx(c), token, (await optionalActiveViewerId(c)) ?? undefined);
      if (!found || !token) {
        clearRingCookie(c);
        return notFound(c);
      }
      setRingCookie(c, token);
      c.header("Cache-Control", "no-store");
      return c.json(found);
    },
  );

  app.post("/rings/join", requireSameOrigin, requireAuth, requireActiveSession, async (c) => {
    const body = joinRingRequestSchema.safeParse(await json(c));
    if (!body.success) return validationFailed(c, body.error);
    const result = await rings.joinRing(ctx(c), c.var.viewer.userId, getRingCookie(c), body.data);
    switch (result.kind) {
      case "display_name_required":
        // 名前を決めてから同じ画面でやり直せるよう、輪のCookieは消さない（T-31）
        return problemFrom(c, 409, "invalid_state", "Display name required");
      case "not_found":
        if (!result.keepCookie) clearRingCookie(c);
        return notFound(c);
      default:
        clearRingCookie(c);
        return c.json(
          { ring: result.ring, newFriends: result.newFriends, alreadyMember: result.kind === "already_member" },
          result.kind === "joined" ? 201 : 200,
        );
    }
  });

  // グループ（docs/specs/T-68-ring-group.md「API」）。入っていない・存在しない・作った人でない、は同じ404
  app.get("/rings/:id", requireAuth, requireActiveSession, async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    const ring = id.success ? await rings.getRing(ctx(c), c.var.viewer.userId, id.data) : null;
    if (!ring) return notFound(c);
    c.header("Cache-Control", "no-store");
    return c.json(ring);
  });

  app.patch("/rings/:id", requireAuth, requireActiveSession, async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return notFound(c);
    const body = updateRingRequestSchema.safeParse(await json(c));
    if (!body.success) return validationFailed(c, body.error);
    const ring = await rings.renameRing(ctx(c), c.var.viewer.userId, id.data, body.data);
    if (!ring) return notFound(c);
    c.header("Cache-Control", "no-store");
    return c.json(ring);
  });

  app.delete("/rings/:id", requireAuth, requireActiveSession, async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success || !(await rings.deleteRing(ctx(c), c.var.viewer.userId, id.data))) return notFound(c);
    return c.body(null, 204);
  });

  app.post("/rings/:id/link", requireAuth, requireActiveSession, async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return notFound(c);
    const body = renewRingLinkRequestSchema.safeParse(await json(c));
    if (!body.success) return validationFailed(c, body.error);
    const result = await rings.renewRingLink(ctx(c), c.var.viewer.userId, id.data, body.data);
    if (result.kind === "not_found") return notFound(c);
    if (result.kind === "rate_limited") {
      const res = problem(c.get("requestId"), 429, "rate_limited", "Too Many Requests");
      res.headers.set("Retry-After", String(result.retryAfterSeconds));
      return res;
    }
    c.header("Cache-Control", "no-store");
    countStep(c, { step: "invite_created", provider: "", detail: "group" });
    return c.json(result.link, 201);
  });

  app.get("/rings/:id/members", requireAuth, requireActiveSession, async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    const members = id.success ? await rings.listRingMembers(ctx(c), c.var.viewer.userId, id.data) : null;
    if (!members) return notFound(c);
    c.header("Cache-Control", "no-store");
    return c.json(members);
  });

  app.post("/rings/:id/revoke", requireAuth, requireActiveSession, async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success || !(await rings.revokeRing(ctx(c), c.var.viewer.userId, id.data))) return notFound(c);
    return c.body(null, 204);
  });

  app.post("/rings/:id/members/:ref/remove", requireAuth, requireActiveSession, async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    const ref = uuid.safeParse(c.req.param("ref"));
    if (!id.success || !ref.success) return notFound(c);
    const outcome = await rings.removeRingMember(ctx(c), c.var.viewer.userId, id.data, ref.data);
    if (outcome === "owner") return problemFrom(c, 409, "invalid_state", "Owner cannot be removed");
    if (outcome === "not_found") return notFound(c);
    return c.body(null, 204);
  });

  app.post("/rings/:id/leave", requireAuth, requireActiveSession, async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return notFound(c);
    const outcome = await rings.leaveRing(ctx(c), c.var.viewer.userId, id.data);
    if (outcome === "owner") return problemFrom(c, 409, "invalid_state", "Owner cannot leave");
    if (outcome === "not_found") return notFound(c);
    return c.body(null, 204);
  });

  app.get("/friends", requireAuth, requireActiveSession, async (c) => {
    const query = listQuerySchema.safeParse(c.req.query());
    if (!query.success) return validationFailed(c, query.error);
    try {
      return c.json(await social.listFriends(ctx(c), c.var.viewer.userId, query.data.limit, query.data.cursor));
    } catch (err) {
      if (err instanceof social.BadCursor) return validationFailed(c, null);
      throw err;
    }
  });

  app.get("/friends/:friendId", requireAuth, requireActiveSession, async (c) => {
    const friendId = uuid.safeParse(c.req.param("friendId"));
    if (!friendId.success) return notFound(c);
    const friend = await social.getFriend(ctx(c), c.var.viewer.userId, friendId.data);
    return friend ? c.json(friend) : notFound(c);
  });

  app.patch("/friends/:friendId", requireAuth, requireActiveSession, async (c) => {
    const friendId = uuid.safeParse(c.req.param("friendId"));
    if (!friendId.success) return notFound(c);
    const body = updateFriendRequestSchema.safeParse(await json(c));
    if (!body.success) return validationFailed(c, body.error);
    const friend = await social.updateFriend(ctx(c), c.var.viewer, friendId.data, body.data.sharesMyAvailability);
    return friend ? c.json(friend) : notFound(c);
  });

  app.delete("/friends/:friendId", requireAuth, requireActiveSession, async (c) => {
    const friendId = uuid.safeParse(c.req.param("friendId"));
    if (!friendId.success || !(await social.unfriend(ctx(c), c.var.viewer.userId, friendId.data))) return notFound(c);
    return c.body(null, 204);
  });

  // ブロック（docs/specs/T-33-block-report.md「API」）。始める日より前は、認証より前に知らない経路と同じ404
  app.post("/blocks", requireSafetyOpen, requireAuth, requireActiveSession, async (c) => {
    const body = createBlockRequestSchema.safeParse(await json(c));
    if (!body.success) return validationFailed(c, body.error);
    const ok = await blocks.block(ctx(c), c.var.viewer.userId, body.data.userId, body.data.subject);
    return ok ? c.body(null, 204) : notFound(c);
  });

  app.get("/blocks", requireSafetyOpen, requireAuth, requireActiveSession, async (c) => {
    const query = listQuerySchema.safeParse(c.req.query());
    if (!query.success) return validationFailed(c, query.error);
    try {
      c.header("Cache-Control", "no-store");
      return c.json(await blocks.listBlocked(ctx(c), c.var.viewer.userId, query.data.limit, query.data.cursor));
    } catch (err) {
      if (err instanceof blocks.BadCursor) return validationFailed(c, null);
      throw err;
    }
  });

  app.delete("/blocks/:userId", requireSafetyOpen, requireAuth, requireActiveSession, async (c) => {
    const userId = uuid.safeParse(c.req.param("userId"));
    if (!userId.success || !(await blocks.unblock(ctx(c), c.var.viewer.userId, userId.data))) return notFound(c);
    return c.body(null, 204);
  });

  return app;
}
