import { env } from "cloudflare:workers";
import {
  createdLinkInviteSchema,
  createdRingSchema,
  directInviteSchema,
  friendPageSchema,
  linkInviteLookupResponseSchema,
  linkInvitePageSchema,
  problemSchema,
} from "@kokohima/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cookieHeader, cookieValue, createHarness } from "../../test/identity-harness";
import { makeUsers, type User } from "../../test/users";
import { cleanupExpired } from "../jobs/dispatch";
import { CRON_STEPS } from "../jobs/cronSteps";
import { RATE_LIMIT_GROUPS } from "../http/rateLimitGroups";
import { friendshipEstablishStatements, noBlockBetween } from "../social/application/friendships";
import { DAY_MS, HOUR_MS } from "./domain/directInvite";
import { befriendGuard, claimLinkInvite } from "./infra/linkInviteRepository";

// 誘いのリンク（docs/specs/T-37-invite-from-invitation.md「テスト計画」）。時計は 2026-10-10T00:00:00Z
let h: Awaited<ReturnType<typeof createHarness>>;
let u: ReturnType<typeof makeUsers>;

beforeEach(async () => {
  h = await createHarness();
  u = makeUsers(h);
});

const T = (s: string, day = "10") => `2026-10-${day}T${s}:00.000Z`;
const COOKIE = "__Host-kh_link_invite";

const body = (over: Record<string, unknown> = {}) => ({
  startsAt: T("11:00"),
  endsAt: T("13:00"),
  area: "渋谷",
  message: "ここどう？",
  url: "https://example.com/shop",
  ...over,
});

const create = (from: User, over: Record<string, unknown> = {}) =>
  u.call("POST", "/api/v1/link-invites", { token: from.token, body: body(over) });

async function created(from: User, over: Record<string, unknown> = {}) {
  const res = await create(from, over);
  expect(res.status).toBe(201);
  const link = createdLinkInviteSchema.parse(await res.json());
  return { ...link, token: decodeURIComponent(link.shareUrl.split("#t=")[1] ?? "") };
}

const lookup = (token: string | undefined, opts: { viewer?: User; cookie?: string } = {}) =>
  u.call("POST", "/api/v1/link-invites/lookup", {
    token: opts.viewer?.token,
    body: token === undefined ? {} : { token },
    cookie: opts.cookie,
  });

const respond = (viewer: User, cookieToken: string | undefined, reply: Record<string, unknown>) =>
  u.call("POST", "/api/v1/link-invites/responses", {
    token: viewer.token,
    body: reply,
    cookie: cookieToken ? `${COOKIE}=${cookieToken}` : undefined,
  });

const list = async (who: User, query = "") => {
  const res = await u.call("GET", `/api/v1/link-invites${query}`, { token: who.token });
  expect(res.status).toBe(200);
  return linkInvitePageSchema.parse(await res.json());
};
const revoke = (who: User, id: string) => u.call("POST", `/api/v1/link-invites/${id}/revoke`, { token: who.token });

const friendsOf = async (who: User) =>
  friendPageSchema.parse(await (await u.call("GET", "/api/v1/friends", { token: who.token })).json()).items.map((f) => f.id);

const row = (id: string) =>
  env.DB.prepare("SELECT * FROM link_invites WHERE id = ?1").bind(id).first<Record<string, unknown>>();

/** テストの間で DB は共有されるので、関係する ID を含むイベントだけを読む */
async function outbox(type: string, id: string) {
  const { results } = await env.DB.prepare("SELECT payload FROM outbox WHERE type = ? AND payload LIKE ? ORDER BY created_at, rowid")
    .bind(type, `%${id}%`)
    .all<{ payload: string }>();
  return results.map((r) => JSON.parse(r.payload) as Record<string, unknown>);
}

const countAll = async () =>
  (await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM link_invites) + (SELECT COUNT(*) FROM direct_invites) + (SELECT COUNT(*) FROM outbox)
       + (SELECT COUNT(*) FROM friendships) AS n`,
  ).first<{ n: number }>())?.n;

async function expectSameNotFound(res: Response) {
  expect(res.status).toBe(404);
  expect(problemSchema.parse(await res.json()).code).toBe("not_found");
  // Cookie の消し方も同じ
  expect(cookieValue(res, COOKIE)).toBe("");
}

describe("作る（POST /link-invites）", () => {
  it("201。shareUrl はトークンをフラグメントに入れ、作ったときだけ返す。D1 にはハッシュだけ。outbox に何も書かない", async () => {
    const a = await u.user("あき");
    const res = await create(a);
    expect(res.status).toBe(201);
    expect(res.headers.get("Location")).toBeNull();
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const link = createdLinkInviteSchema.parse(await res.json());
    expect(link.shareUrl).toMatch(/^https:\/\/app\.test\/kokodou#t=[A-Za-z0-9_-]{43}$/);
    const token = link.shareUrl.split("#t=")[1] ?? "";
    const stored = await row(link.id);
    expect(stored?.token_hash).not.toBe(token);
    expect(JSON.stringify(stored)).not.toContain(token);
    // 期限の既定は開始まで
    expect(link.expiresAt).toBe(T("11:00"));
    expect(await outbox("DirectInviteSent", link.id)).toHaveLength(0);
    expect(await outbox("LinkAttached", link.id)).toHaveLength(0);
    // 一覧に shareUrl はない
    const items = (await list(a)).items;
    expect(items.map((i) => i.id)).toEqual([link.id]);
    expect(Object.keys(items[0] ?? {})).not.toContain("shareUrl");
  });

  it("期限：返事の期限・開始・作ってから7日のいちばん早いもの", async () => {
    const a = await u.user();
    expect((await created(a, { expiresIn: "1h" })).expiresAt).toBe(T("01:00"));
    const far = await created(a, { startsAt: T("11:00", "20"), endsAt: T("13:00", "20"), expiresIn: "until_start" });
    expect(far.expiresAt).toBe(new Date(h.clock.now + 7 * DAY_MS).toISOString());
  });

  it("入力の検証は T-04 と同じ（過去・60日先・15分単位・長さ・文字数・URL）。recipientId などの余分な項目は400", async () => {
    const a = await u.user();
    for (const over of [
      { startsAt: "2026-10-09T11:00:00.000Z", endsAt: "2026-10-09T13:00:00.000Z" },
      { startsAt: "2026-12-20T11:00:00.000Z", endsAt: "2026-12-20T13:00:00.000Z" },
      { startsAt: T("11:10"), endsAt: T("13:00") },
      { startsAt: T("11:00"), endsAt: T("11:15") },
      { area: "あ".repeat(31) },
      { message: "あ".repeat(101) },
      { url: "javascript:alert(1)" },
      { recipientId: crypto.randomUUID() },
    ]) {
      const res = await create(a, over);
      expect(res.status, JSON.stringify(over)).toBe(400);
    }
  });

  it("表示名が未設定なら409", async () => {
    const r = await h.login("google", `sub-${crypto.randomUUID()}`);
    const res = await u.call("POST", "/api/v1/link-invites", { token: r.accessToken, body: body() });
    expect(res.status).toBe(409);
    expect(problemSchema.parse(await res.json()).code).toBe("invalid_state");
  });

  it("上限：誘い・募集・誘いのリンクをあわせて20件まで。21件目は429と Retry-After", async () => {
    const a = await u.user("あき");
    const b = await u.user("びー");
    const c = await u.user("しー");
    await u.befriend(a, b);
    await u.befriend(a, c);
    // 誘いを10件、募集を5件、誘いのリンクを5件（無効にして本数の上限には当てない）
    for (let i = 0; i < 10; i++) {
      const start = Date.parse(T("11:00")) + i * HOUR_MS;
      const res = await u.call("POST", "/api/v1/direct-invites", {
        token: a.token,
        body: { recipientId: b.id, startsAt: new Date(start).toISOString(), endsAt: new Date(start + HOUR_MS).toISOString() },
      });
      expect(res.status).toBe(201);
    }
    for (let i = 0; i < 5; i++) {
      const res = await u.call("POST", "/api/v1/broadcasts", {
        token: a.token,
        body: { recipientIds: [b.id, c.id], startsAt: T(`1${i}:00`, "11"), endsAt: T(`1${i}:30`, "11") },
      });
      expect(res.status).toBe(201);
    }
    for (let i = 0; i < 5; i++) {
      const link = await created(a);
      expect((await revoke(a, link.id)).status).toBe(204);
    }
    const over = await create(a);
    expect(over.status).toBe(429);
    expect(Number(over.headers.get("Retry-After"))).toBe(24 * 60 * 60);
    // 募集も誘いも同じ上限
    const direct = await u.call("POST", "/api/v1/direct-invites", {
      token: a.token,
      body: { recipientId: c.id, startsAt: T("20:00", "12"), endsAt: T("21:00", "12") },
    });
    expect(direct.status).toBe(429);
  });

  it("返事待ちのリンクは5本まで。6本目は429で Retry-After はいちばん早い期限まで。無効にすると作れる", async () => {
    const a = await u.user();
    const links = [];
    for (let i = 0; i < 5; i++) links.push(await created(a, { expiresIn: i === 0 ? "1h" : "3h" }));
    const over = await create(a);
    expect(over.status).toBe(429);
    expect(Number(over.headers.get("Retry-After"))).toBe(60 * 60);
    expect((await revoke(a, links[1]?.id ?? "")).status).toBe(204);
    expect((await create(a)).status).toBe(201);
  });

  it("同時に送っても返事待ちの5本を超えない", async () => {
    const a = await u.user();
    const results = await Promise.all(Array.from({ length: 8 }, () => create(a)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(5);
    expect(results.filter((r) => r.status === 429)).toHaveLength(3);
  });

  it("返事でできた誘い（from_link = 1）は送信の上限に二重に数えない", async () => {
    const a = await u.user("あき");
    const b = await u.user("びー");
    const link = await created(a);
    await lookup(link.token);
    expect((await respond(b, link.token, { linkInviteId: link.id, response: "decline" })).status).toBe(201);
    const counted = await env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM direct_invites WHERE sender_id = ?1 AND from_link = 0)
        + (SELECT COUNT(*) FROM link_invites WHERE sender_id = ?1) AS n`,
    )
      .bind(a.id)
      .first<{ n: number }>();
    expect(counted?.n).toBe(1);
  });

  it("認証がなければ401", async () => {
    expect((await u.call("POST", "/api/v1/link-invites", { body: body() })).status).toBe(401);
    expect((await u.call("GET", "/api/v1/link-invites")).status).toBe(401);
  });
});

describe("一覧（GET /link-invites）", () => {
  it("自分の返事待ちだけを新しい順で返す（返事が来た・無効化・期限切れは出ない）。カーソル", async () => {
    const a = await u.user("あき");
    const b = await u.user("びー");
    const other = await u.user("ほか");
    const claimed = await created(a);
    h.clock.now += 1000;
    const revoked = await created(a);
    h.clock.now += 1000;
    await created(a, { expiresIn: "1h" });
    h.clock.now += 1000;
    const first = await created(a);
    h.clock.now += 1000;
    const second = await created(a);
    await created(other);
    await lookup(claimed.token);
    expect((await respond(b, claimed.token, { linkInviteId: claimed.id, response: "accept" })).status).toBe(201);
    expect((await revoke(a, revoked.id)).status).toBe(204);
    await u.advance(HOUR_MS, a);
    const page1 = await list(a, "?limit=1");
    expect(page1.items.map((i) => i.id)).toEqual([second.id]);
    expect(page1.nextCursor).not.toBeNull();
    const page2 = await list(a, `?limit=1&cursor=${page1.nextCursor}`);
    expect(page2.items.map((i) => i.id)).toEqual([first.id]);
    expect(page2.nextCursor).toBeNull();
    expect((await u.call("GET", "/api/v1/link-invites?cursor=%%%", { token: a.token })).status).toBe(400);
  });
});

describe("無効にする（POST /link-invites/{id}/revoke）", () => {
  it("自分の返事待ちは204で中身が消える。2回目・期限切れも204。返事が来たあとは409。他人の・存在しないは同じ404", async () => {
    const a = await u.user("あき");
    const b = await u.user("びー");
    const link = await created(a);
    expect((await revoke(a, link.id)).status).toBe(204);
    const stored = await row(link.id);
    expect(stored).toMatchObject({ area: null, message: null, url: null });
    expect(stored?.revoked_at).not.toBeNull();
    expect((await revoke(a, link.id)).status).toBe(204);

    const expiring = await created(a, { expiresIn: "1h" });
    const answered = await created(a);
    await lookup(answered.token);
    expect((await respond(b, answered.token, { linkInviteId: answered.id, response: "decline" })).status).toBe(201);
    expect((await revoke(a, answered.id)).status).toBe(409);
    await u.advance(HOUR_MS, a, b);
    expect((await revoke(a, expiring.id)).status).toBe(204);

    const theirs = await created(b);
    const forged = await revoke(a, theirs.id);
    const missing = await revoke(a, crypto.randomUUID());
    expect(forged.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(await forged.text()).toMatch(/not_found/);
    expect((await row(theirs.id))?.revoked_at).toBeNull();
    expect((await revoke(a, "not-a-uuid")).status).toBe(404);
  });
});

describe("開く（POST /link-invites/lookup）", () => {
  it("名前・アイコン・日時を返し、details は未ログインで null、ログインで中身。ID・期限・送り手のここ暇は返さない。Cookie を発行する", async () => {
    const a = await u.user("あき");
    const b = await u.user("びー");
    const link = await created(a);
    const anon = await lookup(link.token);
    expect(anon.status).toBe(200);
    expect(anon.headers.get("Cache-Control")).toBe("no-store");
    const shown = await anon.json();
    expect(shown).toEqual({
      linkInviteId: link.id,
      inviter: { displayName: "あき", avatarUrl: null },
      startsAt: T("11:00"),
      endsAt: T("13:00"),
      details: null,
    });
    expect(JSON.stringify(shown)).not.toContain(a.id);
    const cookie = cookieHeader(anon, COOKIE) ?? "";
    expect(cookie).toContain(`${COOKIE}=${link.token}`);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\//);
    expect(cookie).toMatch(/Max-Age=3600/);

    const signedIn = linkInviteLookupResponseSchema.parse(await (await lookup(link.token, { viewer: b })).json());
    expect(signedIn.details).toEqual({ area: "渋谷", message: "ここどう？", url: "https://example.com/shop" });
    // 正しくない Bearer は未ログインと同じ（401 にしない）
    const bad = await u.call("POST", "/api/v1/link-invites/lookup", { token: "broken", body: { token: link.token } });
    expect(bad.status).toBe(200);
    expect(linkInviteLookupResponseSchema.parse(await bad.json()).details).toBeNull();
    // 本文がなければ Cookie のトークン
    const fromCookie = await lookup(undefined, { cookie: `${COOKIE}=${link.token}` });
    expect(fromCookie.status).toBe(200);
  });

  it("送り手のアイコンの URL が入る（getInviterProfile）", async () => {
    const a = await u.user("あき");
    await env.DB.prepare("UPDATE users SET avatar_id = ?2 WHERE id = ?1").bind(a.id, crypto.randomUUID()).run();
    const link = await created(a);
    const shown = linkInviteLookupResponseSchema.parse(await (await lookup(link.token)).json());
    expect(shown.inviter.avatarUrl).not.toBeNull();
  });

  it("他人のユーザー・グループ・誘いのリンクの ID を指定してもデータを取得・更新できない", async () => {
    const sender = await u.user("あき");
    const other = await u.user("ほか");
    const link = await created(sender);
    const otherLink = await created(other);
    const group = await u.call("POST", "/api/v1/rings", { token: other.token, body: { name: "地元の友達" } });
    expect(group.status).toBe(201);
    const groupId = createdRingSchema.parse(await group.json()).id;
    const stored = await row(otherLink.id);
    expect(stored).not.toBeNull();
    for (const input of [
      { token: link.token, userId: other.id },
      { token: link.token, ringId: groupId },
      { token: link.token, linkInviteId: otherLink.id },
      { token: "unknown-token", linkInviteId: otherLink.id },
    ]) {
      const res = await u.call("POST", "/api/v1/link-invites/lookup", { body: input });
      expect(res.status).toBe(400);
      expect(problemSchema.parse(await res.json()).code).toBe("validation_failed");
      expect(cookieHeader(res, COOKIE)).toBeUndefined();
    }
    expect(await row(otherLink.id)).toEqual(stored);
  });

  it("存在しない・期限切れ・返事が来た・無効化・送り手の退会・ブロック・長すぎるトークンは、どれも同じ404。何も書かない", async () => {
    const a = await u.user("あき");
    const b = await u.user("びー");
    const c = await u.user("しー");
    const answered = await created(a);
    await lookup(answered.token);
    expect((await respond(b, answered.token, { linkInviteId: answered.id, response: "accept" })).status).toBe(201);
    const revoked = await created(a);
    await revoke(a, revoked.id);
    const blocked = await created(a);
    await env.DB.prepare("INSERT INTO blocks (blocker_id, blocked_id, created_at) VALUES (?1, ?2, ?3)").bind(a.id, c.id, h.clock.now).run();
    const expiring = await created(a, { expiresIn: "1h" });

    const before = await countAll();
    await expectSameNotFound(await lookup("x".repeat(43)));
    await expectSameNotFound(await lookup("x".repeat(129)));
    await expectSameNotFound(await lookup("x".repeat(3000)));
    await expectSameNotFound(await lookup(undefined));
    await expectSameNotFound(await lookup(answered.token));
    await expectSameNotFound(await lookup(revoked.token));
    await expectSameNotFound(await lookup(blocked.token, { viewer: c }));
    // 逆の向きのブロックも同じ
    const fromC = await created(c);
    await expectSameNotFound(await lookup(fromC.token, { viewer: a }));
    await u.advance(HOUR_MS, a, b, c);
    await expectSameNotFound(await lookup(expiring.token));
    expect(await countAll()).toBe(before! + 1);

    // 送り手の退会
    const d = await u.user("でぃー");
    const gone = await created(d);
    await env.DB.prepare("UPDATE users SET withdrawn_at = ?2 WHERE id = ?1").bind(d.id, h.clock.now).run();
    await expectSameNotFound(await lookup(gone.token));
  });

  it("失効したセッションのアクセストークンでは、ログインしていないのと同じく中身（エリア・ひとこと・URL）を返さない", async () => {
    const a = await u.user("あき");
    const b = await u.user("びー");
    const link = await created(a);
    const before = linkInviteLookupResponseSchema.parse(await (await lookup(link.token, { viewer: b })).json());
    expect(before.details).not.toBeNull();
    expect((await u.call("POST", "/api/v1/auth/logout-all", { token: b.token })).status).toBe(204);
    // 期限の前のアクセストークン（署名は正しい）が残っていても、セッションは失効している
    const after = await lookup(link.token, { viewer: b });
    expect(after.status).toBe(200);
    expect(linkInviteLookupResponseSchema.parse(await after.json()).details).toBeNull();
  });

  it("未ログインで開いても誘いのリンクの行は変わらず、D1 の行も増えない", async () => {
    const a = await u.user();
    const link = await created(a);
    const before = await countAll();
    const stored = await row(link.id);
    expect(stored).not.toBeNull();
    for (let i = 0; i < 3; i++) expect((await lookup(link.token)).status).toBe(200);
    expect(await countAll()).toBe(before);
    expect(await row(link.id)).toEqual(stored);
  });

  it("受け口からログインを始めると、return_to はパスと返事の種類だけ", async () => {
    const sender = await u.user();
    const link = await created(sender);
    expect((await lookup(link.token)).status).toBe(200);
    await h.start("google", "/kokodou?reply=decline");
    const { results } = await env.DB.prepare("SELECT return_to FROM oauth_transactions").all<{ return_to: string }>();
    expect(results).toEqual([{ return_to: "/kokodou?reply=decline" }]);
  });

  it("Origin が違うと401。回数の上限のまとまりは link_invite_lookup", async () => {
    const a = await u.user();
    const link = await created(a);
    const res = await u.call("POST", "/api/v1/link-invites/lookup", { body: { token: link.token }, origin: "https://evil.example" });
    expect(res.status).toBe(401);
    expect(RATE_LIMIT_GROUPS).toContain("link_invite_lookup");
  });
});

describe("返事する（POST /link-invites/responses）", () => {
  it("行く：成立。予定と参加者2人、両方向の友達、FriendshipEstablished 2件、MeetupConfirmed。中身は誘いに写り、リンクの中身は消える", async () => {
    const a = await u.user("あき");
    const b = await u.user("びー");
    const link = await created(a);
    await lookup(link.token);
    const res = await respond(b, link.token, { linkInviteId: link.id, response: "accept" });
    expect(res.status).toBe(201);
    expect(cookieValue(res, COOKIE)).toBe("");
    const invite = directInviteSchema.parse(await res.json());
    expect(res.headers.get("Location")).toBe(`/api/v1/direct-invites/${invite.id}`);
    expect(invite).toMatchObject({
      kind: "kokodou",
      direction: "received",
      status: "confirmed",
      counterpart: { id: a.id, displayName: "あき" },
      area: "渋谷",
      message: "ここどう？",
      url: "https://example.com/shop",
      startsAt: T("11:00"),
      endsAt: T("13:00"),
    });
    expect(invite.meetupId).not.toBeNull();
    const participants = await env.DB.prepare("SELECT user_id FROM meetup_participants WHERE meetup_id = ?1 ORDER BY user_id")
      .bind(invite.meetupId)
      .all<{ user_id: string }>();
    expect(participants.results.map((p) => p.user_id).sort()).toEqual([a.id, b.id].sort());
    expect(await friendsOf(a)).toEqual([b.id]);
    expect(await friendsOf(b)).toEqual([a.id]);
    const established = await outbox("FriendshipEstablished", b.id);
    expect(established.map((e) => [e.userId, e.friendId]).sort()).toEqual([[a.id, b.id], [b.id, a.id]].sort());
    const confirmed = await outbox("MeetupConfirmed", invite.id);
    expect(confirmed).toHaveLength(1);
    expect(await outbox("DirectInviteSent", invite.id)).toHaveLength(0);
    expect(await outbox("LinkAttached", invite.id)).toHaveLength(1);
    expect(await row(link.id)).toMatchObject({ area: null, message: null, url: null, direct_invite_id: invite.id });
    // 送り手にもふつうの誘いとして見える
    const sent = directInviteSchema.parse(await (await u.call("GET", `/api/v1/direct-invites/${invite.id}`, { token: a.token })).json());
    expect(sent).toMatchObject({ direction: "sent", status: "confirmed", counterpart: { id: b.id } });
    // 成立した予定は成立させた人でない方（送り手）に知らせる
    expect(confirmed[0]?.participantIds).toEqual([a.id, b.id]);
  });

  it("今回は難しい：友達になり、declined と DirectInviteDeclined。この時間なら：counter_proposed と代わりの時間と DirectInviteCounterProposed", async () => {
    const a = await u.user("あき");
    const b = await u.user("びー");
    const c = await u.user("しー");
    const one = await created(a, { url: null });
    await lookup(one.token);
    const declined = directInviteSchema.parse(await (await respond(b, one.token, { linkInviteId: one.id, response: "decline" })).json());
    expect(declined.status).toBe("declined");
    expect(await outbox("DirectInviteDeclined", declined.id)).toEqual([
      expect.objectContaining({ userId: a.id, inviteId: declined.id, actorId: b.id }),
    ]);
    expect(await outbox("LinkAttached", declined.id)).toHaveLength(0);
    expect(await friendsOf(b)).toEqual([a.id]);

    const two = await created(a);
    await lookup(two.token);
    const res = await respond(c, two.token, { linkInviteId: two.id, response: "counter", startsAt: T("14:00"), endsAt: T("16:00") });
    expect(res.status).toBe(201);
    const countered = directInviteSchema.parse(await res.json());
    expect(countered).toMatchObject({ status: "counter_proposed", counterProposal: { startsAt: T("14:00"), endsAt: T("16:00") } });
    expect(await outbox("DirectInviteCounterProposed", countered.id)).toHaveLength(1);
    expect(await friendsOf(c)).toEqual([a.id]);
    for (const id of [declined.id, countered.id]) expect(await outbox("DirectInviteSent", id)).toHaveLength(0);
  });

  it("理由などの余分な項目は400。代わりの時間が元と同じ・過去は400で Cookie は消さない", async () => {
    const a = await u.user();
    const b = await u.user();
    const link = await created(a);
    await lookup(link.token);
    expect((await respond(b, link.token, { linkInviteId: link.id, response: "decline", reason: "busy" })).status).toBe(400);
    const same = await respond(b, link.token, { linkInviteId: link.id, response: "counter", startsAt: T("11:00"), endsAt: T("13:00") });
    expect(same.status).toBe(400);
    expect(cookieValue(same, COOKIE)).toBeUndefined();
    const past = await respond(b, link.token, {
      linkInviteId: link.id,
      response: "counter",
      startsAt: "2026-10-09T11:00:00.000Z",
      endsAt: "2026-10-09T13:00:00.000Z",
    });
    expect(past.status).toBe(400);
    expect((await respond(b, link.token, { linkInviteId: link.id, response: "accept" })).status).toBe(201);
  });

  it("すでに友達なら誘いだけができ、FriendshipEstablished を書かない", async () => {
    const a = await u.user();
    const b = await u.user();
    await u.befriend(a, b);
    const before = (await outbox("FriendshipEstablished", b.id)).length;
    const link = await created(a);
    await lookup(link.token);
    expect((await respond(b, link.token, { linkInviteId: link.id, response: "accept" })).status).toBe(201);
    expect((await outbox("FriendshipEstablished", b.id)).length).toBe(before);
    expect(await friendsOf(b)).toEqual([a.id]);
  });

  it("2人が同時に返事すると1人だけ201で誘いは1つ。同じ人の二重送信も誘いは1つ", async () => {
    const a = await u.user();
    const b = await u.user();
    const c = await u.user();
    const link = await created(a);
    const results = await Promise.all([
      respond(b, link.token, { linkInviteId: link.id, response: "accept" }),
      respond(c, link.token, { linkInviteId: link.id, response: "decline" }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 404]);
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM direct_invites WHERE sender_id = ?1").bind(a.id).first<{ n: number }>();
    expect(n?.n).toBe(1);

    const again = await created(a);
    const twice = await Promise.all([
      respond(b, again.token, { linkInviteId: again.id, response: "accept" }),
      respond(b, again.token, { linkInviteId: again.id, response: "accept" }),
    ]);
    expect(twice.map((r) => r.status).sort()).toEqual([201, 404]);
    const m = await env.DB.prepare("SELECT COUNT(*) AS n FROM direct_invites WHERE sender_id = ?1").bind(a.id).first<{ n: number }>();
    expect(m?.n).toBe(2);
  });

  it("linkInviteId が Cookie のリンクと違えば404で Cookie は消さない。自分のリンクは409。Cookie がなければ404", async () => {
    const a = await u.user();
    const b = await u.user();
    const link = await created(a);
    const other = await created(a);
    const mismatch = await respond(b, link.token, { linkInviteId: other.id, response: "accept" });
    expect(mismatch.status).toBe(404);
    expect(cookieValue(mismatch, COOKIE)).toBeUndefined();
    expect((await row(link.id))?.claimed_at).toBeNull();
    expect((await row(other.id))?.claimed_at).toBeNull();
    const own = await respond(a, link.token, { linkInviteId: link.id, response: "accept" });
    expect(own.status).toBe(409);
    await expectSameNotFound(await respond(b, undefined, { linkInviteId: link.id, response: "accept" }));
  });

  it("ブロックがあれば、表示名が未設定でも・代わりの時間が正しくなくても、使えないリンクと同じ404（409・400 で区別させない）", async () => {
    const a = await u.user("あき");
    const r = await h.login("google", `sub-${crypto.randomUUID()}`);
    const me = (await (await u.call("GET", "/api/v1/me", { token: r.accessToken })).json()) as { id: string };
    const nameless: User = { id: me.id, token: r.accessToken, refreshToken: r.refreshToken, name: "" };
    const c = await u.user("しー");
    const link = await created(a);
    await env.DB.prepare("INSERT INTO blocks (blocker_id, blocked_id, created_at) VALUES (?1, ?2, ?3)").bind(a.id, nameless.id, h.clock.now).run();
    await env.DB.prepare("INSERT INTO blocks (blocker_id, blocked_id, created_at) VALUES (?1, ?2, ?3)").bind(c.id, a.id, h.clock.now).run();
    const before = await countAll();
    await expectSameNotFound(await respond(nameless, link.token, { linkInviteId: link.id, response: "accept" }));
    // 逆の向きのブロックで、過去の代わりの時間
    await expectSameNotFound(
      await respond(c, link.token, { linkInviteId: link.id, response: "counter", startsAt: "2026-10-09T11:00:00.000Z", endsAt: "2026-10-09T13:00:00.000Z" }),
    );
    expect(await countAll()).toBe(before);
    expect(await row(link.id)).toMatchObject({ claimed_at: null });
  });

  it("表示名が未設定なら409で Cookie を消さず、名前を決めると同じ Cookie で返事できる", async () => {
    const a = await u.user("あき");
    const r = await h.login("google", `sub-${crypto.randomUUID()}`);
    const viewer: User = { id: "", token: r.accessToken, refreshToken: r.refreshToken, name: "" };
    const link = await created(a);
    await lookup(link.token);
    const first = await respond(viewer, link.token, { linkInviteId: link.id, response: "accept" });
    expect(first.status).toBe(409);
    expect(cookieValue(first, COOKIE)).toBeUndefined();
    expect((await u.call("PATCH", "/api/v1/me", { token: viewer.token, body: { displayName: "新しい人" } })).status).toBe(200);
    expect((await respond(viewer, link.token, { linkInviteId: link.id, response: "accept" })).status).toBe(201);
  });

  it("ブロック・送り手の退会・期限切れ・無効化のあとは同じ404で、友達にならない", async () => {
    const a = await u.user();
    const b = await u.user();
    const blocked = await created(a);
    await env.DB.prepare("INSERT INTO blocks (blocker_id, blocked_id, created_at) VALUES (?1, ?2, ?3)").bind(b.id, a.id, h.clock.now).run();
    await expectSameNotFound(await respond(b, blocked.token, { linkInviteId: blocked.id, response: "accept" }));
    await env.DB.prepare("DELETE FROM blocks WHERE blocker_id = ?1").bind(b.id).run();

    const revoked = await created(a);
    await revoke(a, revoked.id);
    await expectSameNotFound(await respond(b, revoked.token, { linkInviteId: revoked.id, response: "accept" }));

    const expiring = await created(a, { expiresIn: "1h" });
    await u.advance(HOUR_MS, a, b);
    await expectSameNotFound(await respond(b, expiring.token, { linkInviteId: expiring.id, response: "accept" }));

    const gone = await created(a);
    await env.DB.prepare("UPDATE users SET withdrawn_at = ?2 WHERE id = ?1").bind(a.id, h.clock.now).run();
    await expectSameNotFound(await respond(b, gone.token, { linkInviteId: gone.id, response: "accept" }));
    expect(await friendsOf(b)).toEqual([]);
  });

  it("Origin がない・違うと401。アクセストークンの失効（401）では Cookie を消さない", async () => {
    const a = await u.user();
    const b = await u.user();
    const link = await created(a);
    const noOrigin = await u.call("POST", "/api/v1/link-invites/responses", {
      token: b.token,
      body: { linkInviteId: link.id, response: "accept" },
      cookie: `${COOKIE}=${link.token}`,
      origin: null,
    });
    expect(noOrigin.status).toBe(401);
    const expired = await u.call("POST", "/api/v1/link-invites/responses", {
      token: "expired-token",
      body: { linkInviteId: link.id, response: "accept" },
      cookie: `${COOKIE}=${link.token}`,
    });
    expect(expired.status).toBe(401);
    expect(cookieValue(expired, COOKIE)).toBeUndefined();
    expect((await row(link.id))?.claimed_at).toBeNull();
  });

  it("返事でできた誘いは今の誘いと同じに動く（決める・やっぱり難しい）", async () => {
    const a = await u.user();
    const b = await u.user();
    const link = await created(a);
    const res = await respond(b, link.token, { linkInviteId: link.id, response: "counter", startsAt: T("14:00"), endsAt: T("16:00") });
    const invite = directInviteSchema.parse(await res.json());
    const decided = await u.call("POST", `/api/v1/direct-invites/${invite.id}/decide`, { token: a.token, body: { decision: "accept" } });
    expect(decided.status).toBe(200);
    const meetupId = directInviteSchema.parse(await decided.json()).meetupId;
    expect((await u.call("POST", `/api/v1/meetups/${meetupId}/cancel`, { token: b.token })).status).toBe(200);
    // 期限切れ：返事待ちのまま期限を過ぎた「この時間なら」は expired
    const other = await created(a);
    const res2 = await respond(b, other.token, { linkInviteId: other.id, response: "counter", startsAt: T("15:00"), endsAt: T("17:00") });
    const countered = directInviteSchema.parse(await res2.json());
    await u.advance(16 * HOUR_MS, a, b);
    const later = directInviteSchema.parse(await (await u.call("GET", `/api/v1/direct-invites/${countered.id}`, { token: a.token })).json());
    expect(later.status).toBe("expired");
  });
});

describe("batch の中身（「振る舞い 3.」の手順5）", () => {
  /** 作った文の SQL を記録する D1 */
  function recording() {
    const sqls: string[] = [];
    const d1 = new Proxy(env.DB, {
      get(target, prop) {
        if (prop === "prepare") {
          return (q: string) => {
            sqls.push(q);
            return target.prepare(q);
          };
        }
        const v = Reflect.get(target, prop) as unknown;
        return typeof v === "function" ? (v as (...args: unknown[]) => unknown).bind(target) : v;
      },
    });
    return { d1, sqls };
  }

  it("1の UPDATE が効かないとき（閲覧者が退会した）、2以降の文は何も書かない。どの文も changes() を使わない", async () => {
    const a = await u.user();
    const b = await u.user();
    const link = await created(a);
    const tokenHash = (await row(link.id))?.token_hash as string;
    // Cookie を読んだあとに閲覧者に退会の印が付いた
    await env.DB.prepare("UPDATE users SET withdrawn_at = ?2 WHERE id = ?1").bind(b.id, h.clock.now).run();
    const before = await countAll();
    const { d1, sqls } = recording();
    const claimId = crypto.randomUUID();
    const inviteId = crypto.randomUUID();
    const ok = await claimLinkInvite(
      d1,
      {
        linkInviteId: link.id,
        tokenHash,
        senderId: a.id,
        viewerId: b.id,
        inviteId,
        status: "confirmed",
        counter: null,
        meetup: { id: crypto.randomUUID(), startsAt: Date.parse(T("11:00")), endsAt: Date.parse(T("13:00")), event: { id: crypto.randomUUID(), type: "MeetupConfirmed", payload: "{}" } },
        event: null,
        hasUrl: true,
        now: h.clock.now,
      },
      claimId,
      noBlockBetween,
      friendshipEstablishStatements(d1, {
        viewerId: b.id,
        otherId: a.id,
        now: h.clock.now,
        guard: befriendGuard(link.id, claimId, a.id, b.id),
      }),
    );
    expect(ok).toBe(false);
    expect(await countAll()).toBe(before);
    expect(await row(link.id)).toMatchObject({ claimed_at: null, area: "渋谷" });
    expect(sqls.length).toBeGreaterThan(5);
    for (const q of sqls) expect(q).not.toMatch(/changes\(\)/i);
  });

  it("batch の途中で失敗すると何も残らず、同じリンクでやり直せる", async () => {
    const a = await u.user();
    const b = await u.user();
    const link = await created(a);
    await env.DB.prepare(
      `CREATE TRIGGER fail_meetup_confirmed BEFORE INSERT ON outbox WHEN NEW.type = 'MeetupConfirmed'
       BEGIN SELECT RAISE(ABORT, 'boom'); END`,
    ).run();
    try {
      await expect(respond(b, link.token, { linkInviteId: link.id, response: "accept" })).resolves.toHaveProperty("status", 500);
    } finally {
      await env.DB.prepare("DROP TRIGGER fail_meetup_confirmed").run();
    }
    expect(await row(link.id)).toMatchObject({ claimed_at: null, claim_id: null, area: "渋谷" });
    expect(await friendsOf(b)).toEqual([]);
    expect((await respond(b, link.token, { linkInviteId: link.id, response: "accept" })).status).toBe(201);
  });
});

describe("他人の ID では取得・更新できない", () => {
  it("A のリンクの一覧・無効化に B は届かない。C が返事したあと B が開いても返事しても404。A–C の誘いを B は読めない", async () => {
    const a = await u.user("あき");
    const b = await u.user("びー");
    const c = await u.user("しー");
    const link = await created(a);
    expect((await list(b)).items).toEqual([]);
    expect((await revoke(b, link.id)).status).toBe(404);
    expect((await row(link.id))?.revoked_at).toBeNull();

    await lookup(link.token);
    const res = await respond(c, link.token, { linkInviteId: link.id, response: "accept" });
    const invite = directInviteSchema.parse(await res.json());
    await expectSameNotFound(await lookup(link.token, { viewer: b }));
    await expectSameNotFound(await respond(b, link.token, { linkInviteId: link.id, response: "accept" }));
    expect((await u.call("GET", `/api/v1/direct-invites/${invite.id}`, { token: b.token })).status).toBe(404);
    expect(await friendsOf(b)).toEqual([]);
  });

  it("responses の本文で受け手や送り手を指定できない（strict で400）", async () => {
    const a = await u.user();
    const b = await u.user();
    const link = await created(a);
    for (const extra of [{ recipientId: b.id }, { senderId: a.id }, { token: link.token }]) {
      expect((await respond(b, link.token, { linkInviteId: link.id, response: "accept", ...extra })).status).toBe(400);
    }
  });
});

describe("退会・ログアウト・掃除", () => {
  it("送り手が退会すると、返事待ちのリンクが消え、開くと404", async () => {
    const a = await u.user();
    const link = await created(a);
    const res = await u.call("POST", "/api/v1/me/withdrawal", {
      token: a.token,
      body: { confirm: "withdraw" },
      cookie: `__Host-kh_rt=${a.refreshToken}`,
    });
    expect(res.status).toBe(204);
    expect(cookieValue(res, COOKIE)).toBe("");
    expect(await row(link.id)).toBeNull();
    await expectSameNotFound(await lookup(link.token));
  });

  it("logout・logout-all は誘いのリンクの Cookie も消す。logout-all で自分の返事待ちのリンクが無効になり、他人のリンクは変わらない", async () => {
    const r = await h.login("google", `sub-${crypto.randomUUID()}`);
    const out = await u.call("POST", "/api/v1/auth/logout", { cookie: `__Host-kh_rt=${r.refreshToken}` });
    expect(cookieValue(out, COOKIE)).toBe("");
    expect(cookieValue(out, "__Host-kh_invite")).toBe("");

    const a = await u.user();
    const b = await u.user();
    const mine = await created(a);
    const theirs = await created(b);
    const all = await u.call("POST", "/api/v1/auth/logout-all", { token: a.token });
    expect(all.status).toBe(204);
    expect(cookieValue(all, COOKIE)).toBe("");
    const stored = await row(mine.id);
    expect(stored?.revoked_at).not.toBeNull();
    expect(stored).toMatchObject({ area: null, message: null, url: null });
    expect((await row(theirs.id))?.revoked_at).toBeNull();
    await expectSameNotFound(await lookup(mine.token));
  });

  it("掃除：返事・無効化・期限切れのリンクを、作ってから24時間を過ぎたら消す。返事待ちで期限前のものは消さない", async () => {
    const a = await u.user();
    const b = await u.user();
    const answered = await created(a);
    await respond(b, answered.token, { linkInviteId: answered.id, response: "decline" });
    const revoked = await created(a);
    await revoke(a, revoked.id);
    const expiring = await created(a, { expiresIn: "1h" });
    const waiting = await created(a, { startsAt: T("11:00", "15"), endsAt: T("13:00", "15") });
    h.clock.now += DAY_MS - 1;
    await cleanupExpired(h.ctx);
    for (const l of [answered, revoked, expiring, waiting]) expect(await row(l.id)).not.toBeNull();
    h.clock.now += 2;
    await cleanupExpired(h.ctx);
    for (const l of [answered, revoked, expiring]) expect(await row(l.id)).toBeNull();
    expect(await row(waiting.id)).not.toBeNull();
    // 返事でできた誘いは残る
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM direct_invites WHERE sender_id = ?1").bind(a.id).first<{ n: number }>();
    expect(n?.n).toBe(1);
  });

  it("定数：CRON_STEPS に cleanup_link_invites、RATE_LIMIT_GROUPS に link_invite_lookup", () => {
    expect(CRON_STEPS).toContain("cleanup_link_invites");
    expect(RATE_LIMIT_GROUPS).toContain("link_invite_lookup");
  });
});

describe("ログ", () => {
  let spies: ReturnType<typeof vi.spyOn>[] = [];
  afterEach(() => {
    for (const s of spies) s.mockRestore();
    spies = [];
  });

  it("作る・開く・返事する・無効にするで、トークン・ひとこと・エリア・URL をログに出さない", async () => {
    const lines: string[] = [];
    for (const m of ["log", "info", "warn", "error"] as const) {
      spies.push(vi.spyOn(console, m).mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(" "))));
    }
    const a = await u.user();
    const b = await u.user();
    const link = await created(a, { message: "ひみつのひとこと", area: "ひみつのエリア" });
    await lookup(link.token);
    await lookup("x".repeat(43));
    await respond(b, link.token, { linkInviteId: link.id, response: "accept" });
    const other = await created(a);
    await revoke(a, other.id);
    const text = lines.join("\n");
    for (const secret of [link.token, other.token, "ひみつのひとこと", "ひみつのエリア", "example.com/shop"]) {
      expect(text).not.toContain(secret);
    }
  });
});
