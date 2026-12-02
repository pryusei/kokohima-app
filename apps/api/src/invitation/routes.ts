import {
  createBroadcastRequestSchema,
  createDirectInviteRequestSchema,
  createLinkInviteRequestSchema,
  linkInviteLookupRequestSchema,
  respondLinkInviteRequestSchema,
  decideDirectInviteRequestSchema,
  inviteBoxSchema,
  listQuerySchema,
  respondDirectInviteRequestSchema,
} from "@kokohima/shared";
import { Hono, type Context } from "hono";
import * as z from "zod";
import type { AppEnv } from "../env";
import { problem, problemFrom } from "../http/problem";
import { idempotent } from "../http/idempotency";
import { validationFailed } from "../http/validation";
import {
  optionalActiveViewerId,
  requireActiveSession,
  requireActiveSessionForWrites,
  requireAuth,
  requireSameOrigin,
} from "../identity/middleware";
import { clearLinkInviteCookie, getLinkInviteCookie, setLinkInviteCookie } from "../http/inviteCookie";
import { rateLimit } from "../http/rateLimit";
import { decodeCursor, encodeCursor } from "../shared/cursor";
import * as broadcasts from "./application/broadcasts";
import * as invites from "./application/directInvites";
import * as linkInvites from "./application/linkInvites";
import type { TransitionError } from "./domain/directInvite";

// 個別の誘いと成立した予定のAPI（docs/specs/T-04-direct-invite.md「API」）

const ctx = (c: Context<AppEnv>) => ({ env: c.env, deps: c.var.deps });
const notFound = (c: Context<AppEnv>) => problem(c.get("requestId"), 404, "not_found", "Not Found");
const conflict = (c: Context<AppEnv>, reason: TransitionError) =>
  problem(c.get("requestId"), 409, reason, reason === "expired" ? "Expired" : "Conflict");
const uuid = z.uuid();

async function json(c: Context<AppEnv>) {
  return c.req.json().catch(() => null);
}

/** limit・cursor の検証。壊れたカーソルは400 */
function parseList(c: Context<AppEnv>) {
  const q = listQuerySchema.safeParse(c.req.query());
  if (!q.success) return { error: q.error } as const;
  const cursor = q.data.cursor === undefined ? null : decodeCursor(q.data.cursor);
  if (q.data.cursor !== undefined && !cursor) return { error: null } as const;
  return { limit: q.data.limit, cursor, error: undefined } as const;
}

const page = <T>(result: { items: T[]; nextCursor: { k: number; id: string } | null }) => ({
  items: result.items,
  nextCursor: result.nextCursor ? encodeCursor(result.nextCursor) : null,
});

function transition(c: Context<AppEnv>, result: invites.TransitionResult) {
  if (result.kind === "ok") return c.json(result.invite);
  if (result.kind === "not_found") return notFound(c);
  if (result.kind === "invalid") return validationFailed(c, null);
  return conflict(c, result.reason);
}

export function invitationRoutes() {
  const app = new Hono<AppEnv>();
  app.use("/direct-invites", requireAuth, requireActiveSessionForWrites);
  app.use("/direct-invites/*", requireAuth, requireActiveSessionForWrites);
  app.use("/broadcasts", requireAuth, requireActiveSessionForWrites);
  app.use("/broadcasts/*", requireAuth, requireActiveSessionForWrites);
  app.use("/meetups", requireAuth, requireActiveSessionForWrites);
  app.use("/meetups/*", requireAuth, requireActiveSessionForWrites);

  app.post("/direct-invites", idempotent, async (c) => {
    const body = createDirectInviteRequestSchema.safeParse(await json(c));
    if (!body.success) return validationFailed(c, body.error);
    const result = await invites.sendInvite(ctx(c), c.var.viewer.userId, body.data);
    if (result.kind === "invalid") return validationFailed(c, null);
    if (result.kind === "not_found") return notFound(c);
    if (result.kind === "duplicate") return conflict(c, "invalid_state");
    if (result.kind === "rate_limited") {
      const res = problem(c.get("requestId"), 429, "rate_limited", "Too Many Requests");
      res.headers.set("Retry-After", String(result.retryAfterSeconds));
      return res;
    }
    c.header("Location", `/api/v1/direct-invites/${result.invite.id}`);
    return c.json(result.invite, 201);
  });

  app.get("/direct-invites", async (c) => {
    const box = inviteBoxSchema.safeParse(c.req.query("box"));
    if (!box.success) return validationFailed(c, box.error);
    const list = parseList(c);
    if (list.error !== undefined) return validationFailed(c, list.error);
    return c.json(page(await invites.listInvites(ctx(c), c.var.viewer.userId, box.data, list.limit, list.cursor)));
  });

  app.get("/direct-invites/:id", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return notFound(c);
    const invite = await invites.getInvite(ctx(c), c.var.viewer.userId, id.data);
    return invite ? c.json(invite) : notFound(c);
  });

  app.post("/direct-invites/:id/responses", idempotent, async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return notFound(c);
    const body = respondDirectInviteRequestSchema.safeParse(await json(c));
    if (!body.success) return validationFailed(c, body.error);
    return transition(c, await invites.respond(ctx(c), c.var.viewer.userId, id.data, body.data));
  });

  app.post("/direct-invites/:id/decide", idempotent, async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return notFound(c);
    const body = decideDirectInviteRequestSchema.safeParse(await json(c));
    if (!body.success) return validationFailed(c, body.error);
    return transition(c, await invites.decide(ctx(c), c.var.viewer.userId, id.data, body.data.decision));
  });

  // ---- 募集（docs/specs/T-05-broadcast.md「API」） ----

  const broadcastTransition = (c: Context<AppEnv>, result: broadcasts.TransitionResult) => {
    if (result.kind === "ok") return c.json(result.broadcast);
    if (result.kind === "not_found") return notFound(c);
    return conflict(c, result.reason);
  };

  app.post("/broadcasts", idempotent, async (c) => {
    const body = createBroadcastRequestSchema.safeParse(await json(c));
    if (!body.success) return validationFailed(c, body.error);
    const result = await broadcasts.createBroadcast(ctx(c), c.var.viewer.userId, body.data);
    if (result.kind === "invalid") return validationFailed(c, null);
    if (result.kind === "not_found") return notFound(c);
    if (result.kind === "conflict") return conflict(c, "invalid_state");
    if (result.kind === "rate_limited") {
      const res = problem(c.get("requestId"), 429, "rate_limited", "Too Many Requests");
      res.headers.set("Retry-After", String(result.retryAfterSeconds));
      return res;
    }
    c.header("Location", `/api/v1/broadcasts/${result.broadcast.id}`);
    return c.json(result.broadcast, 201);
  });

  app.get("/broadcasts", async (c) => {
    const box = inviteBoxSchema.safeParse(c.req.query("box"));
    if (!box.success) return validationFailed(c, box.error);
    const list = parseList(c);
    if (list.error !== undefined) return validationFailed(c, list.error);
    return c.json(page(await broadcasts.listBroadcasts(ctx(c), c.var.viewer.userId, box.data, list.limit, list.cursor)));
  });

  app.get("/broadcasts/:id", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return notFound(c);
    const broadcast = await broadcasts.getBroadcast(ctx(c), c.var.viewer.userId, id.data);
    return broadcast ? c.json(broadcast) : notFound(c);
  });

  app.post("/broadcasts/:id/responses", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return notFound(c);
    return broadcastTransition(c, await broadcasts.setResponse(ctx(c), c.var.viewer.userId, id.data, true));
  });

  app.delete("/broadcasts/:id/responses/me", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return notFound(c);
    return broadcastTransition(c, await broadcasts.setResponse(ctx(c), c.var.viewer.userId, id.data, false));
  });

  app.post("/broadcasts/:id/decide", idempotent, async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return notFound(c);
    return broadcastTransition(c, await broadcasts.decide(ctx(c), c.var.viewer.userId, id.data));
  });

  // ---- 誘いのリンク（docs/specs/T-37-invite-from-invitation.md「API」）。Idempotency-Key はどの経路でも受け付けない ----

  // Cookie を発行・消去した応答を返すので、c の応答（problemFrom）で返す
  const linkNotFound = (c: Context<AppEnv>) => problemFrom(c, 404, "not_found", "Not Found");
  const linkConflict = (c: Context<AppEnv>) => problemFrom(c, 409, "invalid_state", "Conflict");
  const rateLimited = (c: Context<AppEnv>, retryAfterSeconds: number) => {
    const res = problem(c.get("requestId"), 429, "rate_limited", "Too Many Requests");
    res.headers.set("Retry-After", String(retryAfterSeconds));
    return res;
  };

  app.post("/link-invites", requireAuth, requireActiveSession, async (c) => {
    const body = createLinkInviteRequestSchema.safeParse(await json(c));
    if (!body.success) return validationFailed(c, body.error);
    const result = await linkInvites.createLinkInvite(ctx(c), c.var.viewer.userId, body.data);
    if (result.kind === "invalid") return validationFailed(c, null);
    if (result.kind === "display_name_required") return linkConflict(c);
    if (result.kind === "rate_limited") return rateLimited(c, result.retryAfterSeconds);
    // 応答にトークンが入るので保存させない。1件を取る経路がないので Location は付けない
    c.header("Cache-Control", "no-store");
    return c.json(result.link, 201);
  });

  app.get("/link-invites", requireAuth, async (c) => {
    const list = parseList(c);
    if (list.error !== undefined) return validationFailed(c, list.error);
    return c.json(page(await linkInvites.listLinkInvites(ctx(c), c.var.viewer.userId, list.limit, list.cursor)));
  });

  // 本文でトークンを受け取るので POST（データは変えず、Cookie を発行するだけ）。Bearer があれば読む（正しくなければ未ログインと同じ）
  app.post(
    "/link-invites/lookup",
    requireSameOrigin,
    rateLimit({ group: "link_invite_lookup", limiter: "RL_PUBLIC", by: "ip" }),
    async (c) => {
      const body = linkInviteLookupRequestSchema.safeParse((await json(c)) ?? {});
      // 余分な項目はリンクを引く前に400（T-80）。長すぎるトークンなどは使えないリンクと同じ404
      if (!body.success && body.error.issues.some((issue) => issue.code === "unrecognized_keys")) {
        return validationFailed(c, body.error);
      }
      const token = body.success ? (body.data.token ?? getLinkInviteCookie(c)) : undefined;
      const found = await linkInvites.lookupLinkInvite(ctx(c), token, await optionalActiveViewerId(c));
      if (!found || !token) {
        clearLinkInviteCookie(c);
        return linkNotFound(c);
      }
      setLinkInviteCookie(c, token);
      c.header("Cache-Control", "no-store");
      return c.json(found);
    },
  );

  app.post("/link-invites/responses", requireSameOrigin, requireAuth, requireActiveSession, async (c) => {
    const body = respondLinkInviteRequestSchema.safeParse(await json(c));
    if (!body.success) return validationFailed(c, body.error);
    // トークンは本文ではなく Cookie のもの。linkInviteId は画面に出したリンクと同じかの照合にだけ使う
    const result = await linkInvites.respondLinkInvite(ctx(c), c.var.viewer.userId, getLinkInviteCookie(c), body.data);
    switch (result.kind) {
      case "invalid":
        return validationFailed(c, null);
      case "display_name_required":
        // 名前を決めてから同じ画面でやり直せるよう、Cookie は消さない（T-31）
        return linkConflict(c);
      case "own_link":
        clearLinkInviteCookie(c);
        return linkConflict(c);
      case "not_found":
        if (!result.keepCookie) clearLinkInviteCookie(c);
        return linkNotFound(c);
      default:
        clearLinkInviteCookie(c);
        c.header("Location", `/api/v1/direct-invites/${result.invite.id}`);
        return c.json(result.invite, 201);
    }
  });

  app.post("/link-invites/:id/revoke", requireAuth, requireActiveSession, async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return linkNotFound(c);
    const result = await linkInvites.revokeLinkInvite(ctx(c), c.var.viewer.userId, id.data);
    if (result === "not_found") return linkNotFound(c);
    if (result === "invalid_state") return linkConflict(c);
    return c.body(null, 204);
  });

  app.get("/meetups", async (c) => {
    const list = parseList(c);
    if (list.error !== undefined) return validationFailed(c, list.error);
    return c.json(page(await invites.listMeetups(ctx(c), c.var.viewer.userId, list.limit, list.cursor)));
  });

  app.get("/meetups/:id", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return notFound(c);
    const meetup = await invites.getMeetup(ctx(c), c.var.viewer.userId, id.data);
    return meetup ? c.json(meetup) : notFound(c);
  });

  app.post("/meetups/:id/cancel", idempotent, async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return notFound(c);
    const result = await invites.cancelMeetup(ctx(c), c.var.viewer.userId, id.data);
    if (result.kind === "ok") return c.json(result.meetup);
    if (result.kind === "not_found") return notFound(c);
    return conflict(c, result.reason);
  });

  return app;
}
