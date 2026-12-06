import { env } from "cloudflare:workers";
import {
  createdLinkInviteSchema,
  createdRingSchema,
  friendPageSchema,
  joinRingResponseSchema,
  problemSchema,
  ringLookupResponseSchema,
  ringMemberListSchema,
  ringPageSchema,
  type RingLookupResponse,
} from "@kokohima/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cookieHeader, createHarness, setCookies } from "../../test/identity-harness";
import { makeUsers, type User } from "../../test/users";
import { handleJob } from "../jobs/consumer";
import type { OutboxType } from "../shared/outbox/types";
import { cleanupExpired, RETENTION_MS } from "../jobs/dispatch";
import * as blocks from "./application/blocks";
import * as ringRepo from "./infra/ringRepository";
import { DAY_MS } from "./domain/inviteLink";
import { connectTargets, isRingUsable, leaveOutcome, removalOutcome, RING_MAX_MEMBERS } from "./domain/ring";

// 輪のリンク（docs/specs/T-38-ring-link.md「テスト計画」）

let h: Awaited<ReturnType<typeof createHarness>>;
let u: ReturnType<typeof makeUsers>;

beforeEach(async () => {
  h = await createHarness();
  u = makeUsers(h);
});

const RING_COOKIE = "__Host-kh_ring";

type Created = { id: string; name: string; url: string; token: string };

async function createRing(owner: User, body: unknown = { name: "地元の5人" }): Promise<Created> {
  const res = await u.call("POST", "/api/v1/rings", { token: owner.token, body });
  expect(res.status).toBe(201);
  const ring = createdRingSchema.parse(await res.json());
  return { ...ring, token: decodeURIComponent(ring.url.split("#t=")[1] ?? "") };
}

async function lookup(token: string | undefined, opts: { viewer?: User; cookie?: string } = {}) {
  return u.call("POST", "/api/v1/rings/lookup", {
    token: opts.viewer?.token,
    body: token ? { token } : {},
    cookie: opts.cookie,
  });
}

async function lookupOk(token: string, viewer?: User): Promise<RingLookupResponse> {
  const res = await lookup(token, { viewer });
  expect(res.status).toBe(200);
  return ringLookupResponseSchema.parse(await res.json());
}

async function join(viewer: User, ring: Created, body: Partial<{ ringId: string; connectWithMembers: boolean; memberRefs: string[] }> = {}, cookie?: string | null) {
  return u.call("POST", "/api/v1/rings/join", {
    token: viewer.token,
    body: { ringId: ring.id, connectWithMembers: true, memberRefs: [], ...body },
    cookie: cookie === null ? undefined : (cookie ?? `${RING_COOKIE}=${ring.token}`),
  });
}

/** lookup で見えた人を全員選んで入る */
async function joinAll(viewer: User, ring: Created) {
  // 入った日時の並びがテストの中で決まるよう、時計を少し進める
  h.clock.now += 1;
  const found = await lookupOk(ring.token, viewer);
  const res = await join(viewer, ring, { memberRefs: found.members.map((m) => m.ref) });
  expect(res.status).toBe(201);
  return joinRingResponseSchema.parse(await res.json());
}

async function friendIds(who: User) {
  const res = await u.call("GET", "/api/v1/friends", { token: who.token });
  return friendPageSchema.parse(await res.json()).items.map((f) => f.id).sort();
}

async function members(owner: User, ringId: string) {
  const res = await u.call("GET", `/api/v1/rings/${ringId}/members`, { token: owner.token });
  expect(res.status).toBe(200);
  return ringMemberListSchema.parse(await res.json()).items;
}

const refOf = async (ringId: string, userId: string) =>
  (await env.DB.prepare("SELECT ref FROM ring_members WHERE ring_id = ?1 AND user_id = ?2").bind(ringId, userId).first<{ ref: string }>())?.ref ?? "";

const remove = (owner: User, ringId: string, ref: string) =>
  u.call("POST", `/api/v1/rings/${ringId}/members/${ref}/remove`, { token: owner.token });

const COUNTED = ["rings", "ring_members", "ring_connections", "friendships", "outbox", "notifications"] as const;

/** 表ごとの行の数（何も書かれないことを確かめる） */
async function counts() {
  const out = {} as Record<(typeof COUNTED)[number], number>;
  for (const t of COUNTED) out[t] = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first<{ n: number }>())?.n ?? 0;
  return out;
}

const sorted = (...ids: string[]) => [...ids].sort();

describe("domain", () => {
  const ring = { ownerId: "o", expiresAt: 100, revokedAt: null, ownerWithdrawn: false, seats: 3 };
  it("isRingUsable：止めた・期限切れ・作った人の退会・10人・外された・作った人とのブロックは使えない", () => {
    expect(isRingUsable(ring, 50)).toBe(true);
    expect(isRingUsable({ ...ring, revokedAt: 1 }, 50)).toBe(false);
    expect(isRingUsable(ring, 100)).toBe(false);
    expect(isRingUsable({ ...ring, ownerWithdrawn: true }, 50)).toBe(false);
    expect(isRingUsable({ ...ring, seats: RING_MAX_MEMBERS }, 50)).toBe(false);
    expect(isRingUsable({ ...ring, seats: RING_MAX_MEMBERS - 1 }, 50)).toBe(true);
    expect(isRingUsable(ring, 50, { removed: true, blockedWithOwner: false, left: false, unfriendedWithOwner: false })).toBe(false);
    expect(isRingUsable(ring, 50, { removed: false, blockedWithOwner: true, left: false, unfriendedWithOwner: false })).toBe(false);
  });

  it("isRingUsable：10人でも、抜けた人（席を持っている）は入り直せる。入っている人・入っていない人は使えない（決めたこと18・19）", () => {
    const full = { ...ring, seats: RING_MAX_MEMBERS };
    expect(isRingUsable(full, 50, { removed: false, blockedWithOwner: false, left: true, unfriendedWithOwner: false })).toBe(true);
    expect(isRingUsable(full, 50, { removed: false, blockedWithOwner: false, left: false, unfriendedWithOwner: false })).toBe(false);
    expect(isRingUsable(full, 50)).toBe(false);
    expect(isRingUsable({ ...full, revokedAt: 1 }, 50, { removed: false, blockedWithOwner: false, left: true, unfriendedWithOwner: false })).toBe(false);
    expect(isRingUsable(full, 50, { removed: false, blockedWithOwner: true, left: true, unfriendedWithOwner: false })).toBe(false);
  });

  it("connectTargets：作った人はいつも。オフなら作った人だけ。選んだ connects の人だけ。自分とブロックの相手は除く", () => {
    const m = (userId: string, ref: string, extra: Partial<{ connects: boolean; left: boolean; removed: boolean }> = {}) => ({
      userId,
      ref,
      connects: true,
      left: false,
      removed: false,
      ...extra,
    });
    const all = [m("o", "r0"), m("b", "r1"), m("c", "r2", { connects: false }), m("d", "r3", { left: true }), m("e", "r4"), m("f", "r5", { removed: true })];
    const base = { ownerId: "o", viewerId: "v", members: all, blocked: new Set<string>(), unfriended: new Set<string>() };
    expect(connectTargets({ ...base, connectWithMembers: false, memberRefs: ["r1"] })).toEqual(["o"]);
    expect(connectTargets({ ...base, connectWithMembers: true, memberRefs: ["r1", "r2", "r3", "r5"] }).sort()).toEqual(["b", "o"]);
    expect(connectTargets({ ...base, connectWithMembers: true, memberRefs: ["r1", "r4"], blocked: new Set(["e"]) }).sort()).toEqual(["b", "o"]);
    expect(connectTargets({ ...base, viewerId: "b", connectWithMembers: true, memberRefs: ["r1"] })).toEqual(["o"]);
  });

  it("connectTargets：閲覧者との組に解除の記録（T-89）がある相手は、memberRefs に入っていても、作った人でも除く", () => {
    const m = (userId: string, ref: string) => ({ userId, ref, connects: true, left: false, removed: false });
    const base = {
      ownerId: "o",
      viewerId: "v",
      members: [m("o", "r0"), m("b", "r1"), m("c", "r2")],
      blocked: new Set<string>(),
      connectWithMembers: true,
      memberRefs: ["r1", "r2"],
    };
    expect(connectTargets({ ...base, unfriended: new Set<string>() }).sort()).toEqual(["b", "c", "o"]);
    expect(connectTargets({ ...base, unfriended: new Set(["b"]) }).sort()).toEqual(["c", "o"]);
    expect(connectTargets({ ...base, unfriended: new Set(["o"]) }).sort()).toEqual(["b", "c"]);
    expect(connectTargets({ ...base, connectWithMembers: false, memberRefs: [], unfriended: new Set(["o"]) })).toEqual([]);
  });

  it("isRingUsable：作った人との解除の記録（T-89）があれば、抜けた人でも、入っている人でも使えない", () => {
    const facts = { removed: false, blockedWithOwner: false, left: false, unfriendedWithOwner: true };
    expect(isRingUsable(ring, 50, facts)).toBe(false);
    expect(isRingUsable(ring, 50, { ...facts, left: true })).toBe(false);
    expect(isRingUsable(ring, 50, { ...facts, unfriendedWithOwner: false })).toBe(true);
  });

  it("外す・抜けるの読み直し", () => {
    expect(removalOutcome(null)).toBe("not_found");
    expect(removalOutcome({ isOwner: true, removed: false })).toBe("owner");
    expect(removalOutcome({ isOwner: false, removed: true })).toBe("already_removed");
    expect(leaveOutcome(null)).toBe("not_found");
    expect(leaveOutcome({ isOwner: true, left: false, removed: false })).toBe("owner");
    expect(leaveOutcome({ isOwner: false, left: true, removed: false })).toBe("already_left");
    expect(leaveOutcome({ isOwner: false, left: true, removed: true })).toBe("not_found");
  });
});

describe("作る", () => {
  it("201 で url を返すのは作ったときだけ。トークンは32バイトの base64url で、D1 にはハッシュだけ。作った人が connects = 1 で入る。outbox に何も書かない", async () => {
    const a = await u.user("あき");
    const before = await counts();
    const ring = await createRing(a);
    // 画面の言葉に合わせて /group（docs/specs/T-68-ring-group.md 決めたこと2）
    expect(ring.url).toMatch(/^https:\/\/app\.test\/group#t=[A-Za-z0-9_-]{43}$/);
    const row = await env.DB.prepare("SELECT * FROM rings WHERE id = ?1").bind(ring.id).first<Record<string, unknown>>();
    expect(row?.token_hash).not.toBe(ring.token);
    expect(JSON.stringify(row)).not.toContain(ring.token);
    const member = await env.DB.prepare("SELECT connects, left_at, removed_at FROM ring_members WHERE ring_id = ?1 AND user_id = ?2").bind(ring.id, a.id).first();
    expect(member).toEqual({ connects: 1, left_at: null, removed_at: null });
    expect((await counts()).outbox).toBe(before.outbox);
    // 一覧には url（トークン）がない
    const list = ringPageSchema.parse(await (await u.call("GET", "/api/v1/rings", { token: a.token })).json());
    expect(list.items).toEqual([
      { id: ring.id, name: "地元の5人", isOwner: true, ownerName: "あき", expiresAt: expect.any(String), revokedAt: null, joinedAt: expect.any(String) },
    ]);
    expect(JSON.stringify(list)).not.toContain(ring.token);
  });

  it("名前は表示名と同じ規則、期限は1・3・7、余分な項目は400", async () => {
    const a = await u.user();
    for (const body of [
      {},
      { name: "" },
      { name: "   " },
      { name: "a".repeat(21) },
      { name: "a\u0007b" },
      { name: "あ​き" },
      { name: "輪", expiresInDays: 2 },
      { name: "輪", extra: 1 },
      { name: "輪", ownerId: a.id },
    ]) {
      const res = await u.call("POST", "/api/v1/rings", { token: a.token, body });
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    const ok = await createRing(a, { name: "  地元  ", expiresInDays: 7 });
    expect(ok.name).toBe("地元");
  });

  it("表示名が未設定なら409", async () => {
    const r = await h.login("google", `sub-${crypto.randomUUID()}`);
    const res = await u.call("POST", "/api/v1/rings", { token: r.accessToken, body: { name: "輪" } });
    expect(res.status).toBe(409);
    expect(problemSchema.parse(await res.json()).code).toBe("invalid_state");
  });

  it("招待リンクとあわせて24時間に20本まで（止めたものも数える）。21本目は429と Retry-After。招待リンクの発行も輪のリンクを数える", async () => {
    const a = await u.user();
    for (let i = 0; i < 10; i++) {
      expect((await u.call("POST", "/api/v1/invite-links", { token: a.token, body: {} })).status).toBe(201);
    }
    const first = await createRing(a);
    expect((await u.call("POST", `/api/v1/rings/${first.id}/revoke`, { token: a.token })).status).toBe(204);
    for (let i = 0; i < 9; i++) await createRing(a);
    const ring = await u.call("POST", "/api/v1/rings", { token: a.token, body: { name: "輪" } });
    expect(ring.status).toBe(429);
    expect(Number(ring.headers.get("Retry-After"))).toBeGreaterThan(0);
    const invite = await u.call("POST", "/api/v1/invite-links", { token: a.token, body: {} });
    expect(invite.status).toBe(429);
    // 24時間たてば作れる
    await u.advance(DAY_MS, a);
    await createRing(a);
  });

  it("同時に送っても20本を超えない", async () => {
    const a = await u.user();
    for (let i = 0; i < 18; i++) await createRing(a);
    const results = await Promise.all(Array.from({ length: 5 }, () => u.call("POST", "/api/v1/rings", { token: a.token, body: { name: "輪" } })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(2);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM rings WHERE owner_id = ?1").bind(a.id).first<{ n: number }>())?.n).toBe(20);
  });
});

describe("開く（lookup）", () => {
  it("有効なら輪の名前・作った人・members・alreadyMember を返し、ID・人数・期限は返さない。Cookie を発行する", async () => {
    const a = await u.user("あき");
    const b = await u.user("べに");
    const c = await u.user("ちか");
    const ring = await createRing(a);
    await joinAll(b, ring);
    const res = await lookup(ring.token);
    expect(res.status).toBe(200);
    const body = ringLookupResponseSchema.parse(await res.clone().json());
    expect(body).toEqual({
      ringId: ring.id,
      name: "地元の5人",
      owner: { displayName: "あき", avatarUrl: null },
      members: [{ ref: expect.any(String), displayName: "べに", avatarUrl: null }],
      alreadyMember: false,
    });
    const text = await res.text();
    for (const id of [a.id, b.id, c.id]) expect(text).not.toContain(id);
    expect(text).not.toMatch(/expires|count|createdAt/);
    const cookie = setCookies(res).find((s) => s.startsWith(`${RING_COOKIE}=`)) ?? "";
    expect(cookie).toContain(ring.token);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Secure/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).toMatch(/Max-Age=3600/);
    expect(cookie).toMatch(/Path=\//);
    // Cookie のトークンでも開ける（ログインをはさんだ後）
    expect((await lookup(undefined, { cookie: `${RING_COOKIE}=${ring.token}` })).status).toBe(200);
    // ログインした c：c 自身は出ず、b は出る
    expect((await lookupOk(ring.token, c)).members.map((m) => m.displayName)).toEqual(["べに"]);
    // b 自身が開くと、b は出ず alreadyMember
    const self = await lookupOk(ring.token, b);
    expect(self.members).toEqual([]);
    expect(self.alreadyMember).toBe(true);
    // 作った人が開いても alreadyMember
    expect((await lookupOk(ring.token, a)).alreadyMember).toBe(true);
  });

  it("members に作った人・connects = 0・抜けた人・外された人が出ない。ログインしていればブロックの相手も出ない（区別できない形）", async () => {
    const a = await u.user("あき");
    const [b, c, d, e, f] = [await u.user("べに"), await u.user("ちか"), await u.user("でん"), await u.user("えみ"), await u.user("ふう")];
    const ring = await createRing(a);
    await joinAll(b!, ring);
    expect((await join(c!, ring, { connectWithMembers: false })).status).toBe(201);
    await joinAll(d!, ring);
    await joinAll(e!, ring);
    expect((await u.call("POST", `/api/v1/rings/${ring.id}/leave`, { token: d!.token })).status).toBe(204);
    expect((await remove(a, ring.id, await refOf(ring.id, e!.id))).status).toBe(204);
    expect((await lookupOk(ring.token)).members.map((m) => m.displayName)).toEqual(["べに"]);
    // f が b をブロックしている（b と f は友達ではないので、行を直接入れる）
    await env.DB.prepare("INSERT INTO blocks (blocker_id, blocked_id, created_at) VALUES (?1, ?2, 0)").bind(f!.id, b!.id).run();
    expect((await lookupOk(ring.token, f)).members).toEqual([]);
  });

  it("存在しない・期限切れ・止めた・10人・作った人の退会・外された人・作った人とのブロック・長すぎるトークンは、どれも同じ404（本文・Cookie の消し方も同じ）。何も書かない", async () => {
    const owner = await u.user("あき");
    const viewer = await u.user("べに");
    const bodies: string[] = [];
    const cleared: string[] = [];
    const expect404 = async (res: Response) => {
      expect(res.status).toBe(404);
      const p = problemSchema.parse(await res.json());
      bodies.push(JSON.stringify({ ...p, requestId: undefined }));
      cleared.push(cookieHeader(res, RING_COOKIE)?.replace(/=.*?;/, "=;") ?? "");
    };
    const friendEvents = async () =>
      (await env.DB.prepare("SELECT COUNT(*) AS n FROM outbox WHERE type = 'FriendshipEstablished'").first<{ n: number }>())?.n ?? 0;
    const before = await friendEvents();
    await expect404(await lookup("nope"));
    await expect404(await lookup("x".repeat(2000)));
    await expect404(await lookup("x".repeat(129)));

    const expired = await createRing(owner);
    await env.DB.prepare("UPDATE rings SET expires_at = ?2 WHERE id = ?1").bind(expired.id, h.clock.now).run();
    await expect404(await lookup(expired.token));

    const revoked = await createRing(owner);
    await u.call("POST", `/api/v1/rings/${revoked.id}/revoke`, { token: owner.token });
    await expect404(await lookup(revoked.token));

    const full = await createRing(owner);
    for (let i = 0; i < RING_MAX_MEMBERS - 1; i++) {
      const seat = await u.user();
      expect((await join(seat, full)).status).toBe(201);
    }
    await expect404(await lookup(full.token));
    await expect404(await lookup(full.token, { viewer }));

    const blocked = await createRing(owner);
    await env.DB.prepare("INSERT INTO blocks (blocker_id, blocked_id, created_at) VALUES (?1, ?2, 0)").bind(owner.id, viewer.id).run();
    expect((await lookup(blocked.token)).status).toBe(200);
    await expect404(await lookup(blocked.token, { viewer }));
    await env.DB.prepare("DELETE FROM blocks").run();

    const removed = await createRing(owner);
    await joinAll(viewer, removed);
    await remove(owner, removed.id, await refOf(removed.id, viewer.id));
    await expect404(await lookup(removed.token, { viewer }));

    expect(new Set(bodies).size).toBe(1);
    expect(new Set(cleared).size).toBe(1);
    expect(cleared[0]).toContain("Max-Age=0");
    // lookup は何も書かない（作った輪・入った・外した分を除く）
    // full の輪に9人が入った分と、removed の輪に入った分の FriendshipEstablished（2件ずつ）。lookup は何も書かない
    expect((await friendEvents()) - before).toBe(2 * RING_MAX_MEMBERS);
    const snapshot = await counts();
    await lookup(full.token);
    await lookup("nope");
    expect(await counts()).toEqual(snapshot);
  });

  it("作った人の退会で404", async () => {
    const a = await u.user();
    const ring = await createRing(a);
    await env.DB.prepare("UPDATE users SET withdrawn_at = 1 WHERE id = ?1").bind(a.id).run();
    expect((await lookup(ring.token)).status).toBe(404);
  });

  it("入っている人（作った人を含む）も、期限切れ・止めた輪は404（lookup・join とも）", async () => {
    const a = await u.user();
    const b = await u.user();
    const ring = await createRing(a);
    await joinAll(b, ring);
    await u.call("POST", `/api/v1/rings/${ring.id}/revoke`, { token: a.token });
    expect((await lookup(ring.token, { viewer: b })).status).toBe(404);
    expect((await lookup(ring.token, { viewer: a })).status).toBe(404);
    expect((await join(b, ring)).status).toBe(404);
    expect((await join(a, ring)).status).toBe(404);
    const other = await createRing(a);
    await joinAll(b, other);
    await env.DB.prepare("UPDATE rings SET expires_at = ?2 WHERE id = ?1").bind(other.id, h.clock.now).run();
    expect((await lookup(other.token, { viewer: b })).status).toBe(404);
    expect((await join(b, other)).status).toBe(404);
  });

  it("Origin がない・違うと401", async () => {
    const a = await u.user();
    const ring = await createRing(a);
    expect((await u.call("POST", "/api/v1/rings/lookup", { body: { token: ring.token }, origin: null })).status).toBe(401);
    expect((await u.call("POST", "/api/v1/rings/lookup", { body: { token: ring.token }, origin: "https://evil.test" })).status).toBe(401);
    const b = await u.user();
    expect((await u.call("POST", "/api/v1/rings/join", { token: b.token, body: { ringId: ring.id, connectWithMembers: true, memberRefs: [] }, cookie: `${RING_COOKIE}=${ring.token}`, origin: null })).status).toBe(401);
  });

  it("正しくない Bearer は未ログインと同じ（401 にしない）", async () => {
    const a = await u.user();
    const ring = await createRing(a);
    const res = await u.call("POST", "/api/v1/rings/lookup", { token: "broken", body: { token: ring.token } });
    expect(res.status).toBe(200);
  });

  it("回数の上限は ring_lookup のまとまりで IP ごと", async () => {
    const a = await u.user();
    const ring = await createRing(a);
    h.limiter.calls.length = 0;
    await u.call("POST", "/api/v1/rings/lookup", { body: { token: ring.token }, headers: { "CF-Connecting-IP": "203.0.113.9" } });
    expect(h.limiter.calls).toEqual([{ limiter: "RL_PUBLIC", key: "ring_lookup:ip4:203.0.113.9" }]);
  });
});

describe("入る（join）", () => {
  it("選んだ人と作った人とだけ友達になり、両方向の friendships・ring_connections、組ごとに FriendshipEstablished 2件（閲覧者あては quiet）を書く", async () => {
    const a = await u.user("あき");
    const b = await u.user("べに");
    const c = await u.user("ちか");
    const d = await u.user("でん");
    const ring = await createRing(a);
    const first = await joinAll(b, ring);
    expect(first.newFriends.map((f) => f.id)).toEqual([a.id]);
    await joinAll(c, ring);
    // d は c のチェックを外す
    const found = await lookupOk(ring.token, d);
    const bRef = found.members.find((m) => m.displayName === "べに")?.ref ?? "";
    const beforeOutbox = (await counts()).outbox;
    const res = await join(d, ring, { memberRefs: [bRef] });
    expect(res.status).toBe(201);
    const body = joinRingResponseSchema.parse(await res.json());
    expect(body.ring).toEqual({ id: ring.id, name: "地元の5人" });
    expect(body.alreadyMember).toBe(false);
    expect(body.newFriends.map((f) => f.id).sort()).toEqual(sorted(a.id, b.id));
    expect(await friendIds(d)).toEqual(sorted(a.id, b.id));
    expect(await friendIds(c)).toEqual(sorted(a.id, b.id));
    expect(await friendIds(a)).toEqual(sorted(b.id, c.id, d.id));
    const conns = await env.DB.prepare("SELECT user_id, friend_id FROM ring_connections WHERE ring_id = ?1 AND (user_id = ?2 OR friend_id = ?2)")
      .bind(ring.id, d.id)
      .all<{ user_id: string; friend_id: string }>();
    expect(conns.results).toHaveLength(4);
    const events = await env.DB.prepare("SELECT payload FROM outbox WHERE type = 'FriendshipEstablished' ORDER BY rowid").all<{ payload: string }>();
    const newEvents = events.results.slice(-(4)).map((r) => JSON.parse(r.payload) as { userId: string; friendId: string; quiet?: boolean });
    expect((await counts()).outbox - beforeOutbox).toBe(4);
    expect(newEvents.filter((e) => e.userId === d.id).every((e) => e.quiet === true)).toBe(true);
    expect(newEvents.filter((e) => e.userId !== d.id).every((e) => e.quiet === undefined)).toBe(true);
  });

  it("connectWithMembers = false なら作った人とだけ友達になり、その人はあとから入った人の members に出ない。false で memberRefs があれば400", async () => {
    const a = await u.user("あき");
    const b = await u.user("べに");
    const c = await u.user("ちか");
    const ring = await createRing(a);
    await joinAll(b, ring);
    const ref = (await lookupOk(ring.token, c)).members[0]?.ref ?? "";
    expect((await join(c, ring, { connectWithMembers: false, memberRefs: [ref] })).status).toBe(400);
    expect((await join(c, ring, { connectWithMembers: false })).status).toBe(201);
    expect(await friendIds(c)).toEqual([a.id]);
    const d = await u.user("でん");
    expect((await lookupOk(ring.token, d)).members.map((m) => m.displayName)).toEqual(["べに"]);
  });

  it("本文の検証：重複・10件以上・ユーザー ID の項目は400", async () => {
    const a = await u.user();
    const b = await u.user();
    const ring = await createRing(a);
    const ref = crypto.randomUUID();
    expect((await join(b, ring, { memberRefs: [ref, ref] })).status).toBe(400);
    expect((await join(b, ring, { memberRefs: Array.from({ length: 10 }, () => crypto.randomUUID()) })).status).toBe(400);
    const extra = await u.call("POST", "/api/v1/rings/join", {
      token: b.token,
      body: { ringId: ring.id, connectWithMembers: true, memberRefs: [], userIds: [a.id] },
      cookie: `${RING_COOKIE}=${ring.token}`,
    });
    expect(extra.status).toBe(400);
  });

  it("前から友達だった人とは ring_connections も FriendshipEstablished も書かない", async () => {
    const a = await u.user();
    const b = await u.user();
    await u.befriend(a, b);
    const ring = await createRing(a);
    const before = await counts();
    const res = await join(b, ring);
    expect(res.status).toBe(201);
    expect(joinRingResponseSchema.parse(await res.json()).newFriends).toEqual([]);
    const after = await counts();
    expect(after.ring_connections).toBe(before.ring_connections);
    expect(after.outbox).toBe(before.outbox);
  });

  it("輪の人との間にブロックがあれば、その人を memberRefs に入れても友達にならない。作った人とのブロックは404で何も書かれない", async () => {
    const a = await u.user();
    const b = await u.user();
    const c = await u.user();
    const ring = await createRing(a);
    await joinAll(b, ring);
    const bRef = await refOf(ring.id, b.id);
    await env.DB.prepare("INSERT INTO blocks (blocker_id, blocked_id, created_at) VALUES (?1, ?2, 0)").bind(b.id, c.id).run();
    expect((await join(c, ring, { memberRefs: [bRef] })).status).toBe(201);
    expect(await friendIds(c)).toEqual([a.id]);

    const d = await u.user();
    await env.DB.prepare("INSERT INTO blocks (blocker_id, blocked_id, created_at) VALUES (?1, ?2, 0)").bind(d.id, a.id).run();
    const before = await counts();
    expect((await join(d, ring)).status).toBe(404);
    expect(await counts()).toEqual(before);
  });

  it("もう入っていれば200で何も書かない。二重送信でも友達・イベントは1回分", async () => {
    const a = await u.user();
    const b = await u.user();
    const ring = await createRing(a);
    const results = await Promise.all([join(b, ring), join(b, ring)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 201]);
    const before = await counts();
    const again = await join(b, ring);
    expect(again.status).toBe(200);
    expect(joinRingResponseSchema.parse(await again.json())).toEqual({ ring: { id: ring.id, name: "地元の5人" }, newFriends: [], alreadyMember: true });
    expect(await counts()).toEqual(before);
    expect(
      (await env.DB.prepare("SELECT COUNT(*) AS n FROM outbox WHERE type = 'FriendshipEstablished' AND payload LIKE ?1").bind(`%${b.id}%`).first<{ n: number }>())?.n,
    ).toBe(2);
    // 作った人が自分の輪に入ろうとしても「もう入っている」
    expect((await join(a, ring)).status).toBe(200);
  });

  it("9人目と10人目が同時に入っても10人を超えない（あふれた人は404）", async () => {
    const a = await u.user();
    const ring = await createRing(a);
    for (let i = 0; i < RING_MAX_MEMBERS - 2; i++) await joinAll(await u.user(), ring);
    const x = await u.user();
    const y = await u.user();
    const results = await Promise.all([join(x, ring), join(y, ring)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 404]);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM ring_members WHERE ring_id = ?1").bind(ring.id).first<{ n: number }>())?.n).toBe(RING_MAX_MEMBERS);
  });

  it("本文の ringId が Cookie の輪と違えば404で何も書かれない（Cookie は消さない）。Cookie がなければ404", async () => {
    const a = await u.user();
    const b = await u.user();
    const ring = await createRing(a);
    const other = await createRing(a);
    const before = await counts();
    const res = await join(b, ring, { ringId: other.id });
    expect(res.status).toBe(404);
    expect(cookieHeader(res, RING_COOKIE)).toBeUndefined();
    expect(await counts()).toEqual(before);
    const none = await join(b, ring, {}, null);
    expect(none.status).toBe(404);
  });

  it("表示名が未設定は409で Cookie を消さず、名前を決めると同じ Cookie で入れる", async () => {
    const a = await u.user();
    const ring = await createRing(a);
    const r = await h.login("google", `sub-${crypto.randomUUID()}`);
    const nameless: User = { id: "", token: r.accessToken, refreshToken: r.refreshToken, name: "" };
    const res = await join(nameless, ring);
    expect(res.status).toBe(409);
    expect(cookieHeader(res, RING_COOKIE)).toBeUndefined();
    expect((await u.call("PATCH", "/api/v1/me", { token: r.accessToken, body: { displayName: "なな" } })).status).toBe(200);
    const ok = await join(nameless, ring);
    expect(ok.status).toBe(201);
    expect(cookieHeader(ok, RING_COOKIE)).toContain("Max-Age=0");
  });

  it("batch の途中で失敗すると何も残らず、同じリンクでやり直せる", async () => {
    const a = await u.user();
    const b = await u.user();
    const ring = await createRing(a);
    const before = await counts();
    const original = env.DB.batch.bind(env.DB);
    const spy = vi.spyOn(env.DB, "batch").mockImplementationOnce(async (statements) => {
      // 途中の文を壊して、batch 全体を失敗させる
      return original([...statements.slice(0, 3), env.DB.prepare("INSERT INTO no_such_table VALUES (1)"), ...statements.slice(3)]);
    });
    const res = await join(b, ring);
    expect(res.status).toBe(500);
    spy.mockRestore();
    expect(await counts()).toEqual(before);
    expect((await join(b, ring)).status).toBe(201);
  });

  it("ほかの輪の ref を memberRefs に入れても、その人と友達にならない", async () => {
    const a = await u.user();
    const b = await u.user();
    const x = await u.user();
    const c = await u.user();
    const ring = await createRing(a);
    const otherRing = await createRing(x);
    await joinAll(b, otherRing);
    const foreignRef = await refOf(otherRing.id, b.id);
    expect((await join(c, ring, { memberRefs: [foreignRef] })).status).toBe(201);
    expect(await friendIds(c)).toEqual([a.id]);
  });

  it("batch は connectTargets が決めた相手にだけ書く（ring_connections と friendships が同じ相手になる）", async () => {
    const a = await u.user();
    const b = await u.user();
    const c = await u.user();
    const ring = await createRing(a);
    await joinAll(b, ring);
    const bRef = await refOf(ring.id, b.id);
    const tokenHash = (await env.DB.prepare("SELECT token_hash FROM rings WHERE id = ?1").bind(ring.id).first<{ token_hash: string }>())?.token_hash ?? "";
    // SQL の条件では b も選べるが、domain の結果（作った人だけ）を渡すと、b には何も書かない
    const outcome = await ringRepo.joinInBatch(env.DB, {
      ringId: ring.id,
      tokenHash,
      viewerId: c.id,
      connects: true,
      memberRefs: [bRef],
      candidateIds: [a.id],
      now: h.clock.now,
    });
    expect(outcome).toEqual({ kind: "joined", newFriendIds: [a.id] });
    expect(await friendIds(c)).toEqual([a.id]);
    const conn = await env.DB.prepare("SELECT COUNT(*) AS n FROM ring_connections WHERE ring_id = ?1 AND (user_id = ?2 OR friend_id = ?2)")
      .bind(ring.id, c.id)
      .first<{ n: number }>();
    expect(conn?.n).toBe(2);
  });

  it("lookup のあとに入った人とは友達にならない", async () => {
    const a = await u.user();
    const b = await u.user();
    const c = await u.user();
    const ring = await createRing(a);
    const seen = await lookupOk(ring.token, c);
    await joinAll(b, ring);
    expect((await join(c, ring, { memberRefs: seen.members.map((m) => m.ref) })).status).toBe(201);
    expect(await friendIds(c)).toEqual([a.id]);
  });

  it("アクセストークンの失効（401）では Cookie を消さない", async () => {
    const a = await u.user();
    const ring = await createRing(a);
    const res = await u.call("POST", "/api/v1/rings/join", {
      token: "expired",
      body: { ringId: ring.id, connectWithMembers: true, memberRefs: [] },
      cookie: `${RING_COOKIE}=${ring.token}`,
    });
    expect(res.status).toBe(401);
    expect(cookieHeader(res, RING_COOKIE)).toBeUndefined();
  });
});

describe("外す・抜ける・止める", () => {
  async function ringOf4() {
    const a = await u.user("あき");
    const b = await u.user("べに");
    const c = await u.user("ちか");
    const d = await u.user("でん");
    const ring = await createRing(a);
    await joinAll(b, ring);
    await joinAll(c, ring);
    await joinAll(d, ring);
    return { a, b, c, d, ring };
  }

  it("外すと、その輪でできたその人との友達（両方向）と「見せる」の公開設定が消え、前から友達だった組は残る。outbox に何も書かない。2回目は204、作った人自身は409", async () => {
    const a = await u.user("あき");
    const b = await u.user("べに");
    const c = await u.user("ちか");
    const d = await u.user("でん");
    await u.befriend(b, d);
    const ring = await createRing(a);
    await joinAll(b, ring);
    await joinAll(c, ring);
    await joinAll(d, ring);
    // d が c を「見せない」、c が d を「見せる」にしておく
    await u.call("PATCH", `/api/v1/friends/${c.id}`, { token: d.token, body: { sharesMyAvailability: false } });
    await u.call("PATCH", `/api/v1/friends/${d.id}`, { token: c.token, body: { sharesMyAvailability: true } });
    const before = await counts();
    const dRef = await refOf(ring.id, d.id);
    expect((await remove(a, ring.id, dRef)).status).toBe(204);
    expect(await friendIds(d)).toEqual([b.id]);
    expect(await friendIds(c)).toEqual(sorted(a.id, b.id));
    expect(await friendIds(a)).toEqual(sorted(b.id, c.id));
    expect((await counts()).outbox).toBe(before.outbox);
    const sharing = await env.DB.prepare("SELECT owner_id, visible FROM sharing_policies WHERE (owner_id = ?1 AND target_id = ?2) OR (owner_id = ?2 AND target_id = ?1)")
      .bind(c.id, d.id)
      .all<{ owner_id: string; visible: number }>();
    expect(sharing.results).toEqual([{ owner_id: d.id, visible: 0 }]);
    // 外された人が開くと404。2回目は204
    expect((await lookup(ring.token, { viewer: d })).status).toBe(404);
    expect((await join(d, ring)).status).toBe(404);
    expect((await remove(a, ring.id, dRef)).status).toBe(204);
    expect((await remove(a, ring.id, await refOf(ring.id, a.id))).status).toBe(409);
    expect((await remove(a, ring.id, crypto.randomUUID())).status).toBe(404);
    // 閲覧者自身の行は出さない（T-68「出力」）
    expect((await members(a, ring.id)).map((m) => m.displayName)).toEqual(["べに", "ちか"]);
  });

  it("外された人の席が空き、別の人が入れる", async () => {
    const a = await u.user();
    const ring = await createRing(a);
    const people: User[] = [];
    for (let i = 0; i < RING_MAX_MEMBERS - 1; i++) {
      const p = await u.user();
      people.push(p);
      await joinAll(p, ring);
    }
    const late = await u.user();
    expect((await lookup(ring.token, { viewer: late })).status).toBe(404);
    await remove(a, ring.id, await refOf(ring.id, people[0]!.id));
    expect((await join(late, ring)).status).toBe(201);
  });

  it("解除・ブロックで、その組の ring_connections が消え、あとで招待リンクで友達に戻った組は、輪から外しても消えない", async () => {
    const { a, b, c, d, ring } = await ringOf4();
    // c と d：解除 → 招待リンクで友達に戻る
    expect((await u.call("DELETE", `/api/v1/friends/${d.id}`, { token: c.token })).status).toBe(204);
    await u.befriend(c, d);
    // b と d：ブロック → 解除のあと招待リンクで友達に戻る
    await blocks.blockConfirmed(h.ctx, b.id, d.id);
    const conns = await env.DB.prepare("SELECT COUNT(*) AS n FROM ring_connections WHERE (user_id = ?1 AND friend_id IN (?2, ?3)) OR (friend_id = ?1 AND user_id IN (?2, ?3))")
      .bind(d.id, b.id, c.id)
      .first<{ n: number }>();
    expect(conns?.n).toBe(0);
    await blocks.unblock(h.ctx, b.id, d.id);
    await u.befriend(b, d);
    await remove(a, ring.id, await refOf(ring.id, d.id));
    expect(await friendIds(d)).toEqual(sorted(b.id, c.id));
  });

  it("抜けると left_at が入り、行・友達・ring_connections はそのまま。あとから入った人の members と本人の一覧に出ず、作った人の一覧には出る。席は空かない。2回目は204、作った人は409。入り直すと同じ行が戻り ref が新しい", async () => {
    const { a, b, c, ring } = await ringOf4();
    const before = await counts();
    const oldRef = await refOf(ring.id, b.id);
    expect((await u.call("POST", `/api/v1/rings/${ring.id}/leave`, { token: b.token })).status).toBe(204);
    const after = await counts();
    expect(after.ring_members).toBe(before.ring_members);
    expect(after.ring_connections).toBe(before.ring_connections);
    expect(after.friendships).toBe(before.friendships);
    expect(await friendIds(b)).toEqual(sorted(a.id, c.id, (await env.DB.prepare("SELECT user_id FROM ring_members WHERE ring_id = ?1 AND user_id NOT IN (?2, ?3, ?4)").bind(ring.id, a.id, b.id, c.id).first<{ user_id: string }>())!.user_id));
    const e = await u.user("えみ");
    expect((await lookupOk(ring.token, e)).members.map((m) => m.displayName)).toEqual(["ちか", "でん"]);
    expect(ringPageSchema.parse(await (await u.call("GET", "/api/v1/rings", { token: b.token })).json()).items).toEqual([]);
    const ownerView = await members(a, ring.id);
    expect(ownerView.map((m) => m.displayName)).toEqual(["べに", "ちか", "でん"]);
    expect(Object.keys(ownerView[0]!).sort()).toEqual(Object.keys(ownerView[1]!).sort());
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM ring_members WHERE ring_id = ?1 AND removed_at IS NULL").bind(ring.id).first<{ n: number }>())?.n).toBe(4);
    expect((await u.call("POST", `/api/v1/rings/${ring.id}/leave`, { token: b.token })).status).toBe(204);
    expect((await u.call("POST", `/api/v1/rings/${ring.id}/leave`, { token: a.token })).status).toBe(409);
    expect((await u.call("POST", `/api/v1/rings/${ring.id}/leave`, { token: e.token })).status).toBe(404);
    // 入り直す
    expect((await join(b, ring, { connectWithMembers: false })).status).toBe(201);
    const row = await env.DB.prepare("SELECT ref, connects, left_at FROM ring_members WHERE ring_id = ?1 AND user_id = ?2").bind(ring.id, b.id).first<{ ref: string; connects: number; left_at: number | null }>();
    expect(row?.left_at).toBeNull();
    expect(row?.connects).toBe(0);
    expect(row?.ref).not.toBe(oldRef);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM ring_members WHERE ring_id = ?1").bind(ring.id).first<{ n: number }>())?.n).toBe(4);
  });

  it("抜けた人を外すと、その輪でできたその人との友達（両方向）が消え、前から友達だった組は残る。外したあとは入り直せない", async () => {
    const a = await u.user();
    const b = await u.user();
    const c = await u.user();
    const x = await u.user();
    await u.befriend(x, c);
    const ring = await createRing(a);
    await joinAll(b, ring);
    await joinAll(x, ring);
    await joinAll(c, ring);
    await u.call("POST", `/api/v1/rings/${ring.id}/leave`, { token: c.token });
    expect((await remove(a, ring.id, await refOf(ring.id, c.id))).status).toBe(204);
    expect(await friendIds(c)).toEqual([x.id]);
    expect((await join(c, ring)).status).toBe(404);
  });

  it("10人の輪で抜けた人は、入り直せる（席を持っている）。入っていない人は404のまま", async () => {
    const a = await u.user();
    const ring = await createRing(a);
    const people: User[] = [];
    for (let i = 0; i < RING_MAX_MEMBERS - 1; i++) {
      const p = await u.user();
      people.push(p);
      await joinAll(p, ring);
    }
    const leaver = people[0]!;
    expect((await u.call("POST", `/api/v1/rings/${ring.id}/leave`, { token: leaver.token })).status).toBe(204);
    expect((await lookup(ring.token, { viewer: await u.user() })).status).toBe(404);
    expect((await lookup(ring.token, { viewer: leaver })).status).toBe(200);
    expect((await join(leaver, ring)).status).toBe(201);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM ring_members WHERE ring_id = ?1 AND removed_at IS NULL").bind(ring.id).first<{ n: number }>())?.n).toBe(
      RING_MAX_MEMBERS,
    );
    // 戻ったあとは入っている人なので、満員の輪は404（決めたこと19）
    expect((await lookup(ring.token, { viewer: leaver })).status).toBe(404);
  });

  it("止めたあと lookup・join は404。作った人の輪の画面（一覧・外す）は使える。2回目・期限切れも204", async () => {
    const { a, b, ring } = await ringOf4();
    expect((await u.call("POST", `/api/v1/rings/${ring.id}/revoke`, { token: a.token })).status).toBe(204);
    const f = await u.user();
    expect((await lookup(ring.token, { viewer: f })).status).toBe(404);
    expect((await join(f, ring)).status).toBe(404);
    expect((await members(a, ring.id))).toHaveLength(3);
    expect((await remove(a, ring.id, await refOf(ring.id, b.id))).status).toBe(204);
    expect((await u.call("POST", `/api/v1/rings/${ring.id}/revoke`, { token: a.token })).status).toBe(204);
    const list = ringPageSchema.parse(await (await u.call("GET", "/api/v1/rings", { token: a.token })).json());
    expect(list.items[0]?.revokedAt).not.toBeNull();
    const expired = await createRing(a);
    await env.DB.prepare("UPDATE rings SET expires_at = ?2 WHERE id = ?1").bind(expired.id, h.clock.now).run();
    expect((await u.call("POST", `/api/v1/rings/${expired.id}/revoke`, { token: a.token })).status).toBe(204);
  });
});

describe("一覧と他人のID", () => {
  it("作った人との間のブロック（どちらの向きでも）は、作った人が輪から外すのと同じ。一覧から消え、ブロックを外しても戻らず、入り直せない", async () => {
    const a = await u.user("あき");
    const b = await u.user("べに");
    const c = await u.user("ちか");
    const ring = await createRing(a);
    await joinAll(b, ring);
    await joinAll(c, ring);
    expect((await members(a, ring.id)).map((m) => m.displayName)).toEqual(["べに", "ちか"]);
    // べにが作った人をブロック → 外したのと同じ（閲覧者自身の行は出さない。T-68）
    await blocks.blockConfirmed(h.ctx, b.id, a.id);
    const afterBlock = await members(a, ring.id);
    expect(afterBlock.map((m) => m.displayName)).toEqual(["ちか"]);
    await blocks.unblock(h.ctx, b.id, a.id);
    expect((await members(a, ring.id)).map((m) => m.displayName)).toEqual(["ちか"]);
    expect((await lookup(ring.token, { viewer: b })).status).toBe(404);
    expect((await join(b, ring)).status).toBe(404);
    // 作った人がちかをブロックしても同じ
    await blocks.blockConfirmed(h.ctx, a.id, c.id);
    expect((await members(a, ring.id)).map((m) => m.displayName)).toEqual([]);
  });

  it("作った人がブロックした人は、その輪でできた友達（両方向）と「見せる」がなくなり、あとから入る人の members に出ず、友達にもならない。前から友達だった組は残る", async () => {
    const a = await u.user("あき");
    const b = await u.user("べに");
    const c = await u.user("ちか");
    const x = await u.user("えっくす");
    await u.befriend(x, c);
    const ring = await createRing(a);
    await joinAll(b, ring);
    await joinAll(x, ring);
    await joinAll(c, ring);
    await u.call("PATCH", `/api/v1/friends/${b.id}`, { token: x.token, body: { sharesMyAvailability: true } });
    expect(await friendIds(x)).toEqual(sorted(a.id, b.id, c.id));
    const before = await counts();
    await blocks.blockConfirmed(h.ctx, a.id, x.id);
    expect(await friendIds(x)).toEqual([c.id]);
    expect(await friendIds(b)).toEqual(sorted(a.id, c.id));
    expect((await counts()).outbox).toBe(before.outbox);
    const xConns = await env.DB.prepare("SELECT COUNT(*) AS n FROM ring_connections WHERE user_id = ?1 OR friend_id = ?1").bind(x.id).first<{ n: number }>();
    expect(xConns?.n).toBe(0);
    const sharing = await env.DB.prepare("SELECT COUNT(*) AS n FROM sharing_policies WHERE (owner_id = ?1 AND target_id = ?2) OR (owner_id = ?2 AND target_id = ?1)")
      .bind(x.id, b.id)
      .first<{ n: number }>();
    expect(sharing?.n).toBe(0);
    // あとから入る人の members に出ず、x の ref を送っても友達にならない
    const d = await u.user("でん");
    const found = await lookupOk(ring.token, d);
    expect(found.members.map((m) => m.displayName)).toEqual(["べに", "ちか"]);
    expect((await join(d, ring, { memberRefs: [...found.members.map((m) => m.ref), await refOf(ring.id, x.id)] })).status).toBe(201);
    expect(await friendIds(d)).toEqual(sorted(a.id, b.id, c.id));
    expect((await lookup(ring.token, { viewer: x })).status).toBe(404);
  });

  it("ブロックした人・された人が作った輪だけが対象。作った人でない人どうしのブロックと、ほかの人の輪では外さない", async () => {
    const a = await u.user("あき");
    const b = await u.user("べに");
    const c = await u.user("ちか");
    const ringA = await createRing(a);
    await joinAll(b, ringA);
    await joinAll(c, ringA);
    const ringB = await createRing(b);
    await joinAll(c, ringB);
    // c が b をブロック：b の輪から c が外れ、a の輪には2人とも残る
    await blocks.blockConfirmed(h.ctx, c.id, b.id);
    expect((await members(a, ringA.id)).map((m) => m.displayName)).toEqual(["べに", "ちか"]);
    expect((await members(b, ringB.id)).map((m) => m.displayName)).toEqual([]);
    expect(await friendIds(c)).toEqual([a.id]);
    // c の輪の一覧には a の輪だけ
    expect(ringPageSchema.parse(await (await u.call("GET", "/api/v1/rings", { token: c.token })).json()).items.map((r) => r.id)).toEqual([ringA.id]);
    // 他人の ID で外す経路はない（作った人でない b は a の輪の人を外せない）
    expect((await remove(b, ringA.id, await refOf(ringA.id, c.id))).status).toBe(404);
  });

  it("閲覧者が入っている輪だけを、入った日時の新しい順で返す。止めたことは作った人にだけ返す。カーソル", async () => {
    const a = await u.user("あき");
    const b = await u.user("べに");
    const r1 = await createRing(a, { name: "一" });
    await joinAll(b, r1);
    h.clock.now += 1000;
    const r2 = await createRing(a, { name: "二" });
    await joinAll(b, r2);
    h.clock.now += 1000;
    const mine = await createRing(b, { name: "三" });
    await u.call("POST", `/api/v1/rings/${r2.id}/revoke`, { token: a.token });
    const page1 = ringPageSchema.parse(await (await u.call("GET", "/api/v1/rings?limit=2", { token: b.token })).json());
    expect(page1.items.map((r) => [r.name, r.isOwner, r.ownerName])).toEqual([
      ["三", true, "べに"],
      ["二", false, "あき"],
    ]);
    expect(page1.items[1]?.revokedAt).toBeNull();
    const page2 = ringPageSchema.parse(
      await (await u.call("GET", `/api/v1/rings?limit=2&cursor=${encodeURIComponent(page1.nextCursor ?? "")}`, { token: b.token })).json(),
    );
    expect(page2.items.map((r) => r.name)).toEqual(["一"]);
    expect(page2.nextCursor).toBeNull();
    expect((await u.call("GET", "/api/v1/rings?cursor=broken", { token: b.token })).status).toBe(400);
    expect(mine.id).toBeTruthy();
  });

  it("A の輪の外す・止めるを B（入っている人を含む）が呼ぶと404。一覧は入っている人だけが読める。B の一覧に、B が入っていない輪が出ない", async () => {
    const a = await u.user();
    const b = await u.user();
    const c = await u.user();
    const ring = await createRing(a);
    await joinAll(b, ring);
    await joinAll(c, ring);
    for (const who of [b, c]) {
      // 一覧は入っている人も読める（T-68 決めたこと7）
      expect((await u.call("GET", `/api/v1/rings/${ring.id}/members`, { token: who.token })).status).toBe(200);
      expect((await u.call("POST", `/api/v1/rings/${ring.id}/revoke`, { token: who.token })).status).toBe(404);
    }
    expect((await remove(b, ring.id, await refOf(ring.id, c.id))).status).toBe(404);
    expect(await friendIds(c)).toContain(b.id);
    const outsider = await u.user();
    expect((await u.call("GET", `/api/v1/rings/${ring.id}/members`, { token: outsider.token })).status).toBe(404);
    expect((await u.call("POST", `/api/v1/rings/${ring.id}/leave`, { token: outsider.token })).status).toBe(404);
    expect(ringPageSchema.parse(await (await u.call("GET", "/api/v1/rings", { token: outsider.token })).json()).items).toEqual([]);
    expect((await u.call("GET", `/api/v1/rings/not-a-uuid/members`, { token: a.token })).status).toBe(404);
    // 止まっていない
    expect((await lookup(ring.token)).status).toBe(200);
  });

  it("友達にならなかった輪の人のここ暇・行きたいは見えない（友達の条件のまま）", async () => {
    const a = await u.user();
    const b = await u.user();
    const c = await u.user();
    const ring = await createRing(a);
    await joinAll(b, ring);
    await join(c, ring, { connectWithMembers: false });
    expect((await u.call("GET", `/api/v1/friends/${b.id}`, { token: c.token })).status).toBe(404);
    const range = `from=${new Date(h.clock.now).toISOString()}&to=${new Date(h.clock.now + DAY_MS).toISOString()}`;
    expect((await u.call("GET", `/api/v1/friends/${b.id}/availabilities?${range}`, { token: c.token })).status).toBe(404);
    expect((await u.call("GET", `/api/v1/friends/${b.id}/wishes`, { token: c.token })).status).toBe(404);
  });

  it("未ログインは401", async () => {
    for (const [method, path] of [
      ["POST", "/api/v1/rings"],
      ["GET", "/api/v1/rings"],
      ["GET", `/api/v1/rings/${crypto.randomUUID()}/members`],
      ["POST", `/api/v1/rings/${crypto.randomUUID()}/revoke`],
      ["POST", `/api/v1/rings/${crypto.randomUUID()}/leave`],
      ["POST", `/api/v1/rings/${crypto.randomUUID()}/members/${crypto.randomUUID()}/remove`],
      ["POST", "/api/v1/rings/join"],
    ] as const) {
      expect((await u.call(method, path, method === "POST" ? { body: {} } : {})).status, path).toBe(401);
    }
  });
});

describe("退会・掃除・ログアウト・お知らせ・ログ", () => {
  it("作った人が退会すると輪が消えて404、入っていた人の一覧から消える。入っていた人が退会すると行が消える", async () => {
    const a = await u.user();
    const b = await u.user();
    const c = await u.user();
    const ring = await createRing(a);
    await joinAll(b, ring);
    const other = await createRing(c);
    await joinAll(b, other);
    const withdraw = async (who: User) =>
      expect((await u.call("POST", "/api/v1/me/withdrawal", { token: who.token, body: { confirm: "withdraw" } })).status).toBe(204);
    await withdraw(a);
    expect((await lookup(ring.token)).status).toBe(404);
    expect(ringPageSchema.parse(await (await u.call("GET", "/api/v1/rings", { token: b.token })).json()).items.map((r) => r.id)).toEqual([other.id]);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM rings WHERE owner_id = ?1").bind(a.id).first<{ n: number }>())?.n).toBe(0);
    await withdraw(b);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM ring_members WHERE user_id = ?1").bind(b.id).first<{ n: number }>())?.n).toBe(0);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM ring_connections WHERE user_id = ?1 OR friend_id = ?1").bind(b.id).first<{ n: number }>())?.n).toBe(0);
  });

  it("掃除：作った人しかいないまま期限から30日を過ぎた輪を、止めたものも消す。ほかに入っている人がいる輪と期限前の輪は消さない。輪でできた友達は残る（T-68「データ」）", async () => {
    const a = await u.user();
    const b = await u.user();
    const old = await createRing(a);
    await joinAll(b, old);
    const revoked = await createRing(a);
    await u.call("POST", `/api/v1/rings/${revoked.id}/revoke`, { token: a.token });
    const lonely = await createRing(a);
    const fresh = await createRing(a);
    await env.DB.prepare("UPDATE rings SET expires_at = ?2 WHERE id IN (?1, ?3, ?4)").bind(old.id, h.clock.now - RETENTION_MS - 1, revoked.id, lonely.id).run();
    await cleanupExpired(h.ctx);
    const kept = await env.DB.prepare("SELECT id FROM rings WHERE owner_id = ?1").bind(a.id).all<{ id: string }>();
    expect(kept.results.map((r) => r.id).sort()).toEqual(sorted(old.id, fresh.id));
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM ring_members WHERE ring_id IN (?1, ?2)").bind(revoked.id, lonely.id).first<{ n: number }>())?.n).toBe(0);
    // b が抜けると、作った人しかいない輪になり、次の掃除で消える。友達は残る
    await u.call("POST", `/api/v1/rings/${old.id}/leave`, { token: b.token });
    await cleanupExpired(h.ctx);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM rings WHERE id = ?1").bind(old.id).first<{ n: number }>())?.n).toBe(0);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM ring_connections WHERE ring_id = ?1").bind(old.id).first<{ n: number }>())?.n).toBe(0);
    expect(await friendIds(b)).toEqual([a.id]);
  });

  it("logout・logout-all で輪の Cookie も消す。logout-all で作った輪のリンクが止まる", async () => {
    const a = await u.user();
    const ring = await createRing(a);
    const out = await u.call("POST", "/api/v1/auth/logout", { cookie: `${RING_COOKIE}=${ring.token}` });
    expect(cookieHeader(out, RING_COOKIE)).toContain("Max-Age=0");
    const all = await u.call("POST", "/api/v1/auth/logout-all", { token: a.token });
    expect(all.status).toBe(204);
    expect(cookieHeader(all, RING_COOKIE)).toContain("Max-Age=0");
    expect((await lookup(ring.token)).status).toBe(404);
  });

  it("お知らせ：quiet の FriendshipEstablished は届け終えた印つきで作られ、送らず、一覧に残る。もとからいた側は今のとおり送る", async () => {
    const a = await u.user("あき");
    const b = await u.user("べに");
    for (const who of [a, b]) {
      await env.DB.prepare("UPDATE users SET email = ?2 WHERE id = ?1").bind(who.id, `${who.id}@mail.test`).run();
    }
    const ring = await createRing(a);
    await joinAll(b, ring);
    // このテストの2人の行だけを流す（同じファイルのほかのテストが残した行まで流すと、件数しだいで5秒を超える）
    const { results } = await env.DB.prepare(
      "SELECT id, type, payload FROM outbox WHERE type = 'FriendshipEstablished' AND processed_at IS NULL AND (payload LIKE ?1 OR payload LIKE ?2)",
    )
      .bind(`%${a.id}%`, `%${b.id}%`)
      .all<{
        id: string;
        type: OutboxType;
        payload: string;
      }>();
    for (const r of results) await handleJob(h.ctx, { kind: "outbox", id: r.id, type: r.type, payload: r.payload });
    while (h.jobs.length > 0) {
      const job = h.jobs.shift();
      if (job?.kind === "notification_deliver") await handleJob(h.ctx, job);
    }
    const row = (who: User) =>
      env.DB.prepare("SELECT kind, channel, outcome, delivered_at FROM notifications WHERE user_id = ?1").bind(who.id).first<{
        kind: string;
        channel: string | null;
        outcome: string | null;
        delivered_at: number | null;
      }>();
    expect(await row(b)).toEqual({ kind: "friend_added", channel: "none", outcome: "silent", delivered_at: expect.any(Number) });
    expect((await row(a))?.outcome).toBe("sent");
    expect(h.delivery.state.mails.filter((m) => m.to.includes(`${b.id}@mail.test`))).toEqual([]);
    expect(h.delivery.state.mails.filter((m) => m.to.includes(`${a.id}@mail.test`))).toHaveLength(1);
    const list = await u.call("GET", "/api/v1/notifications", { token: b.token });
    expect(((await list.json()) as { items: unknown[] }).items).toHaveLength(1);
  });

  it("ログにトークン・輪の名前・表示名・ref・利用者 ID を出さない", async () => {
    const lines: string[] = [];
    const spies = (["log", "info", "warn", "error"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation((...args: unknown[]) => {
        lines.push(args.map(String).join(" "));
      }),
    );
    const a = await u.user("あきのひみつ");
    const b = await u.user("べにのひみつ");
    const ring = await createRing(a, { name: "ひみつの輪" });
    await joinAll(b, ring);
    await remove(a, ring.id, await refOf(ring.id, b.id));
    await lookup("nope");
    for (const s of spies) s.mockRestore();
    const text = lines.join("\n");
    for (const secret of [ring.token, "ひみつの輪", "あきのひみつ", "べにのひみつ", a.id, b.id]) expect(text).not.toContain(secret);
  });
});

// 輪に入り直して解除した相手と友達に戻る穴と、公開の照会が失効したセッションを確かめない穴（docs/specs/T-89-ring-rejoin-session.md「テスト計画」）
describe("輪の中の解除の記録と、失効したセッションの照会（T-89）", () => {
  beforeEach(async () => {
    // ブロック（POST /blocks）を始める日より後にする（T-33）
    h = await createHarness({ safetyStartAt: 0 });
    u = makeUsers(h);
    // このファイルの中では D1 の行がテストをまたいで残るので、記録の表だけは毎回空にしてから数える
    await env.DB.prepare("DELETE FROM ring_unfriended_pairs").run();
  });

  type Pair = { ring_id: string; user_low: string; user_high: string };
  const pairOf = (ringId: string, x: string, y: string): Pair => ({ ring_id: ringId, user_low: x < y ? x : y, user_high: x < y ? y : x });
  const byKey = (p: Pair) => `${p.ring_id}:${p.user_low}:${p.user_high}`;
  async function records(): Promise<Pair[]> {
    const { results } = await env.DB.prepare("SELECT ring_id, user_low, user_high FROM ring_unfriended_pairs").all<Pair>();
    return results.sort((x, y) => byKey(x).localeCompare(byKey(y)));
  }
  const expected = (...pairs: Pair[]) => [...pairs].sort((x, y) => byKey(x).localeCompare(byKey(y)));
  const unfriend = (who: User, friendId: string) => u.call("DELETE", `/api/v1/friends/${friendId}`, { token: who.token });
  const leave = (who: User, ringId: string) => u.call("POST", `/api/v1/rings/${ringId}/leave`, { token: who.token });
  const blockApi = (who: User, userId: string) => u.call("POST", "/api/v1/blocks", { token: who.token, body: { userId } });
  /** a と b の組の FriendshipEstablished の数（どちらあてでも） */
  const pairEvents = async (a: User, b: User) =>
    (
      await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM outbox WHERE type = 'FriendshipEstablished' AND payload LIKE '%' || ?1 || '%' AND payload LIKE '%' || ?2 || '%'",
      )
        .bind(a.id, b.id)
        .first<{ n: number }>()
    )?.n ?? 0;
  const pairConnections = async (a: User, b: User) =>
    (
      await env.DB.prepare("SELECT COUNT(*) AS n FROM ring_connections WHERE (user_id = ?1 AND friend_id = ?2) OR (user_id = ?2 AND friend_id = ?1)")
        .bind(a.id, b.id)
        .first<{ n: number }>()
    )?.n ?? 0;
  /** 抜けた人が、ref を選んで入り直す */
  async function rejoin(who: User, ring: Created, choose: User[]) {
    h.clock.now += 1;
    const refs = await Promise.all(choose.map((c) => refOf(ring.id, c.id)));
    const res = await join(who, ring, { memberRefs: refs });
    expect(res.status).toBe(201);
    return joinRingResponseSchema.parse(await res.json());
  }

  describe("解除・ブロックで記録する", () => {
    it("輪でできた友達を解除すると、2人がどちらも行を持つ輪のすべてに組の記録が1行ずつできる（どちらがしたかの列はない）。片方しかいない輪にはできない", async () => {
      const o = await u.user("おー");
      const o2 = await u.user("おーに");
      const a = await u.user("あき");
      const b = await u.user("べに");
      const ring = await createRing(o);
      const second = await createRing(o2);
      const onlyB = await createRing(o2);
      await joinAll(a, ring);
      await joinAll(b, ring);
      await joinAll(a, second);
      await joinAll(b, second);
      await joinAll(b, onlyB);
      const before = await counts();
      expect((await unfriend(b, a.id)).status).toBe(204);
      expect(await records()).toEqual(expected(pairOf(ring.id, a.id, b.id), pairOf(second.id, a.id, b.id)));
      const columns = await env.DB.prepare("SELECT name FROM pragma_table_info('ring_unfriended_pairs') ORDER BY cid").all<{ name: string }>();
      expect(columns.results.map((c) => c.name)).toEqual(["ring_id", "user_low", "user_high"]);
      // 外に知らせない（outbox に何も書かない）
      expect((await counts()).outbox).toBe(before.outbox);
    });

    it("前から（招待リンクで）友達だった2人が同じ輪にいて解除しても記録ができる（決めたこと1）。抜けた・外された行も「行を持つ」に入る", async () => {
      const o = await u.user("おー");
      const a = await u.user("あき");
      const b = await u.user("べに");
      const c = await u.user("ちか");
      await u.befriend(a, b);
      await u.befriend(a, c);
      const ring = await createRing(o);
      await joinAll(a, ring);
      await joinAll(b, ring);
      await joinAll(c, ring);
      expect((await leave(b, ring.id)).status).toBe(204);
      expect((await remove(o, ring.id, await refOf(ring.id, c.id))).status).toBe(204);
      expect((await unfriend(a, b.id)).status).toBe(204);
      expect((await unfriend(a, c.id)).status).toBe(204);
      expect(await records()).toEqual(expected(pairOf(ring.id, a.id, b.id), pairOf(ring.id, a.id, c.id)));
    });

    it("友達でない相手の解除は404で、記録もできない。batch の途中で失敗すると、記録も友達の行も残ったまま", async () => {
      const o = await u.user("おー");
      const a = await u.user("あき");
      const b = await u.user("べに");
      const c = await u.user("ちか");
      const ring = await createRing(o);
      await joinAll(a, ring);
      await joinAll(b, ring);
      // c は a だけを選んで入る（b とは友達でない）
      expect((await join(c, ring, { memberRefs: [await refOf(ring.id, a.id)] })).status).toBe(201);
      expect((await unfriend(c, b.id)).status).toBe(404);
      expect(await records()).toEqual([]);

      const original = env.DB.batch.bind(env.DB);
      const spy = vi
        .spyOn(env.DB, "batch")
        .mockImplementationOnce(async (statements) => original([...statements, env.DB.prepare("INSERT INTO no_such_table VALUES (1)")]));
      expect((await unfriend(b, a.id)).status).toBe(500);
      spy.mockRestore();
      expect(await records()).toEqual([]);
      expect(await friendIds(b)).toEqual(sorted(o.id, a.id));
      expect(await friendIds(a)).toEqual(sorted(o.id, b.id, c.id));
    });

    it("ブロックも記録する：同じ輪にいる友達でない C・D で C が D をブロック → 外す → D が抜けて入り直し、C を選んでも友達にならない", async () => {
      const o = await u.user("おー");
      const c = await u.user("ちか");
      const d = await u.user("でん");
      const ring = await createRing(o);
      await joinAll(c, ring);
      // d はチェックを外して入る（c とは友達でない）
      expect((await join(d, ring, { memberRefs: [] })).status).toBe(201);
      await blocks.blockConfirmed(h.ctx, c.id, d.id);
      expect(await records()).toEqual([pairOf(ring.id, c.id, d.id)]);
      expect(await blocks.unblock(h.ctx, c.id, d.id)).toBe(true);
      // ブロックを外しても記録は消えない
      expect(await records()).toEqual([pairOf(ring.id, c.id, d.id)]);
      expect((await leave(d, ring.id)).status).toBe(204);
      const again = await rejoin(d, ring, [c]);
      expect(again.newFriends).toEqual([]);
      expect(await friendIds(d)).toEqual([o.id]);
      expect(await pairConnections(c, d)).toBe(0);
    });

    it("作った人と輪の人のブロックでも記録ができ、今のとおり輪から外される。すでにブロックしていて何も書かない経路は記録も書かない", async () => {
      const o = await u.user("おー");
      const e = await u.user("えみ");
      const ring = await createRing(o);
      await joinAll(e, ring);
      expect((await blockApi(o, e.id)).status).toBe(204);
      expect(await records()).toEqual([pairOf(ring.id, o.id, e.id)]);
      const row = await env.DB.prepare("SELECT removed_at FROM ring_members WHERE ring_id = ?1 AND user_id = ?2")
        .bind(ring.id, e.id)
        .first<{ removed_at: number | null }>();
      expect(row?.removed_at).not.toBeNull();
      // 2回目（hasOwnBlock の経路）。記録を消してから送っても、書き直さない
      await env.DB.prepare("DELETE FROM ring_unfriended_pairs").run();
      expect((await blockApi(o, e.id)).status).toBe(204);
      expect(await records()).toEqual([]);
    });
  });

  describe("入り直し", () => {
    it("B が A（作った人でない）を解除 → B が抜けて入り直し、A を選んでも友達にならない（ring_connections・friendships・FriendshipEstablished なし）。入ったことは201で、ほかの選んだ人とは友達になる", async () => {
      const o = await u.user("おー");
      const a = await u.user("あき");
      const b = await u.user("べに");
      const e = await u.user("えみ");
      const ring = await createRing(o);
      await joinAll(a, ring);
      await joinAll(b, ring);
      expect((await unfriend(b, a.id)).status).toBe(204);
      expect((await leave(b, ring.id)).status).toBe(204);
      await joinAll(e, ring);
      // b の受け口には a が出ない
      expect((await lookupOk(ring.token, b)).members.map((m) => m.displayName)).toEqual(["えみ"]);
      const events = await pairEvents(a, b);
      const again = await rejoin(b, ring, [a, e]);
      expect(again.alreadyMember).toBe(false);
      expect(again.newFriends.map((f) => f.id)).toEqual([e.id]);
      expect(await friendIds(b)).toEqual(sorted(o.id, e.id));
      expect(await friendIds(a)).toEqual(sorted(o.id, e.id));
      expect(await pairConnections(a, b)).toBe(0);
      expect(await pairEvents(a, b)).toBe(events);
    });

    it("向きを変えても同じ：A が B を解除 → B が入り直しても、A が入り直しても友達にならない", async () => {
      const o = await u.user("おー");
      const a = await u.user("あき");
      const b = await u.user("べに");
      const ring = await createRing(o);
      await joinAll(a, ring);
      await joinAll(b, ring);
      expect((await unfriend(a, b.id)).status).toBe(204);
      expect((await leave(b, ring.id)).status).toBe(204);
      expect((await rejoin(b, ring, [a])).newFriends).toEqual([]);
      expect((await leave(a, ring.id)).status).toBe(204);
      expect((await rejoin(a, ring, [b])).newFriends).toEqual([]);
      expect(await friendIds(a)).toEqual([o.id]);
      expect(await friendIds(b)).toEqual([o.id]);
      expect(await pairConnections(a, b)).toBe(0);
    });

    it("batch は SQL でも守る（connectTargets を通さずに A を candidateIds に渡しても、記録があれば書かない）", async () => {
      const o = await u.user("おー");
      const a = await u.user("あき");
      const b = await u.user("べに");
      const ring = await createRing(o);
      await joinAll(a, ring);
      await joinAll(b, ring);
      expect((await unfriend(b, a.id)).status).toBe(204);
      expect((await leave(b, ring.id)).status).toBe(204);
      const tokenHash =
        (await env.DB.prepare("SELECT token_hash FROM rings WHERE id = ?1").bind(ring.id).first<{ token_hash: string }>())?.token_hash ?? "";
      const outcome = await ringRepo.joinInBatch(env.DB, {
        ringId: ring.id,
        tokenHash,
        viewerId: b.id,
        connects: true,
        memberRefs: [await refOf(ring.id, a.id)],
        candidateIds: [o.id, a.id],
        now: h.clock.now,
      });
      expect(outcome).toEqual({ kind: "joined", newFriendIds: [] });
      expect(await friendIds(b)).toEqual([o.id]);
      expect(await pairConnections(a, b)).toBe(0);
    });

    it("作った人との記録：O が B を解除（または C が O を解除）すると、ログインした lookup・join は404（抜けていなくても）。本文・Cookie の消し方は期限切れ・止めた・作った人とのブロックと同じ。未ログインの lookup は200", async () => {
      const o = await u.user("おー");
      const b = await u.user("べに");
      const c = await u.user("ちか");
      const d = await u.user("でん");
      const ring = await createRing(o);
      await joinAll(b, ring);
      await joinAll(c, ring);
      const bodies: string[] = [];
      const cleared: string[] = [];
      const expect404 = async (res: Response) => {
        expect(res.status).toBe(404);
        const p = problemSchema.parse(await res.json());
        bodies.push(JSON.stringify({ ...p, requestId: undefined }));
        cleared.push(cookieHeader(res, RING_COOKIE)?.replace(/=.*?;/, "=;") ?? "");
      };
      expect((await unfriend(o, b.id)).status).toBe(204);
      // 抜けていない b
      await expect404(await lookup(ring.token, { viewer: b }));
      await expect404(await join(b, ring));
      expect((await leave(b, ring.id)).status).toBe(204);
      const before = await counts();
      await expect404(await lookup(ring.token, { viewer: b }));
      await expect404(await join(b, ring));
      expect(await counts()).toEqual(before);
      // 向き：c が作った人を解除
      expect((await unfriend(c, o.id)).status).toBe(204);
      await expect404(await lookup(ring.token, { viewer: c }));
      await expect404(await join(c, ring));
      // 未ログインは200（ほかの人と同じ）
      expect((await lookup(ring.token)).status).toBe(200);

      // 比べる：期限切れ・止めた・作った人とのブロック
      const expired = await createRing(o);
      await env.DB.prepare("UPDATE rings SET expires_at = ?2 WHERE id = ?1").bind(expired.id, h.clock.now).run();
      await expect404(await lookup(expired.token));
      await expect404(await join(d, expired));
      const revoked = await createRing(o);
      await u.call("POST", `/api/v1/rings/${revoked.id}/revoke`, { token: o.token });
      await expect404(await lookup(revoked.token, { viewer: d }));
      const blockedRing = await createRing(o);
      await env.DB.prepare("INSERT INTO blocks (blocker_id, blocked_id, created_at) VALUES (?1, ?2, 0)").bind(o.id, d.id).run();
      await expect404(await lookup(blockedRing.token, { viewer: d }));
      await expect404(await join(d, blockedRing));

      expect(new Set(bodies).size).toBe(1);
      expect(new Set(cleared).size).toBe(1);
      expect(cleared[0]).toContain("Max-Age=0");
    });

    it("lookup の members：記録のある相手は、ログインした閲覧者の members に出ない。ほかの閲覧者には出る。形・項目は除かないときと同じ", async () => {
      const o = await u.user("おー");
      const a = await u.user("あき");
      const b = await u.user("べに");
      const c = await u.user("ちか");
      const ring = await createRing(o);
      await joinAll(a, ring);
      await joinAll(b, ring);
      await joinAll(c, ring);
      expect((await unfriend(b, a.id)).status).toBe(204);
      const names = async (who: User) => (await lookupOk(ring.token, who)).members.map((m) => m.displayName);
      expect(await names(c)).toEqual(["あき", "べに"]);
      expect(await names(b)).toEqual(["ちか"]);
      expect(await names(a)).toEqual(["ちか"]);
      const shape = (r: RingLookupResponse) => ({ top: Object.keys(r).sort(), member: r.members.map((m) => Object.keys(m).sort()) });
      expect(shape(await lookupOk(ring.token, b))).toEqual(shape(await lookupOk(ring.token, a)));
      expect(shape(await lookupOk(ring.token, b)).top).toEqual(shape(await lookupOk(ring.token)).top);
      expect(JSON.stringify(await lookupOk(ring.token, b))).not.toMatch(/unfriend/i);
    });

    it("ほかの経路は止めない：記録のある2人も、招待リンク・誘いのリンク・新しい輪では友達になれる。招待リンクで戻ってまた解除しても記録は1行のまま", async () => {
      const o = await u.user("おー");
      const a = await u.user("あき");
      const b = await u.user("べに");
      const ring = await createRing(o);
      await joinAll(a, ring);
      await joinAll(b, ring);
      expect((await unfriend(b, a.id)).status).toBe(204);
      // 招待リンク
      await u.befriend(a, b);
      expect(await friendIds(b)).toEqual(sorted(o.id, a.id));
      expect((await unfriend(a, b.id)).status).toBe(204);
      expect(await records()).toEqual([pairOf(ring.id, a.id, b.id)]);
      // 誘いのリンク（T-37）
      const created = await u.call("POST", "/api/v1/link-invites", {
        token: a.token,
        body: { startsAt: "2026-10-10T11:00:00.000Z", endsAt: "2026-10-10T13:00:00.000Z", area: "渋谷", message: "ここどう？" },
      });
      expect(created.status).toBe(201);
      const link = createdLinkInviteSchema.parse(await created.json());
      const linkToken = decodeURIComponent(link.shareUrl.split("#t=")[1] ?? "");
      const replied = await u.call("POST", "/api/v1/link-invites/responses", {
        token: b.token,
        body: { linkInviteId: link.id, response: "accept" },
        cookie: `__Host-kh_link_invite=${linkToken}`,
      });
      expect(replied.status).toBe(201);
      expect(await friendIds(b)).toEqual(sorted(o.id, a.id));
      expect((await unfriend(b, a.id)).status).toBe(204);
      expect(await records()).toEqual([pairOf(ring.id, a.id, b.id)]);
      // 新しい輪
      const fresh = await createRing(o);
      await joinAll(a, fresh);
      const joined = await joinAll(b, fresh);
      expect(joined.newFriends.map((f) => f.id)).toEqual([a.id]);
      expect(await records()).toEqual([pairOf(ring.id, a.id, b.id)]);
    });
  });

  describe("他人のID・退会・掃除・ログ", () => {
    it("他人の組の記録は作れない：C が友達でない B を DELETE /friends・POST /blocks しても404で記録はできない。C が A をブロックすると C・A の組だけ。記録を返す経路はない", async () => {
      const o = await u.user("おー");
      const a = await u.user("あき");
      const b = await u.user("べに");
      const c = await u.user("ちか");
      const ring = await createRing(o);
      await joinAll(a, ring);
      await joinAll(b, ring);
      expect((await join(c, ring, { memberRefs: [await refOf(ring.id, a.id)] })).status).toBe(201);
      expect((await unfriend(c, b.id)).status).toBe(404);
      expect((await blockApi(c, b.id)).status).toBe(404);
      expect(await records()).toEqual([]);
      expect((await blockApi(c, a.id)).status).toBe(204);
      expect(await records()).toEqual([pairOf(ring.id, a.id, c.id)]);
      // どの応答にも記録の有無の項目がない
      const texts = [
        await (await lookup(ring.token, { viewer: a })).text(),
        await (await lookup(ring.token, { viewer: b })).text(),
        await (await u.call("GET", "/api/v1/rings", { token: c.token })).text(),
        await (await u.call("GET", `/api/v1/rings/${ring.id}/members`, { token: o.token })).text(),
        await (await u.call("GET", "/api/v1/friends", { token: a.token })).text(),
      ];
      for (const t of texts) expect(t).not.toMatch(/unfriend/i);
    });

    it("退会：A が退会すると、A が入った組の記録と、A が作った輪の記録がすべて消える。ほかの組の記録は残る", async () => {
      const o = await u.user("おー");
      const a = await u.user("あき");
      const b = await u.user("べに");
      const c = await u.user("ちか");
      const ring = await createRing(o);
      await joinAll(a, ring);
      await joinAll(b, ring);
      await joinAll(c, ring);
      expect((await unfriend(b, c.id)).status).toBe(204);
      expect((await unfriend(a, b.id)).status).toBe(204);
      const own = await createRing(a);
      await joinAll(b, own);
      await joinAll(c, own);
      expect((await unfriend(c, b.id)).status).toBe(204);
      expect(await records()).toEqual(expected(pairOf(ring.id, b.id, c.id), pairOf(ring.id, a.id, b.id), pairOf(own.id, b.id, c.id)));
      expect((await u.call("POST", "/api/v1/me/withdrawal", { token: a.token, body: { confirm: "withdraw" } })).status).toBe(204);
      expect(await records()).toEqual([pairOf(ring.id, b.id, c.id)]);
    });

    it("掃除：グループが消えると、そのグループの記録も消える。人が残っているグループの記録は、期限から30日を過ぎても残る（T-68）", async () => {
      const o = await u.user("おー");
      const a = await u.user("あき");
      const b = await u.user("べに");
      const old = await createRing(o);
      await joinAll(a, old);
      await joinAll(b, old);
      expect((await unfriend(b, a.id)).status).toBe(204);
      const fresh = await createRing(o);
      await joinAll(a, fresh);
      await joinAll(b, fresh);
      expect((await unfriend(a, b.id)).status).toBe(204);
      expect(await records()).toEqual(expected(pairOf(old.id, a.id, b.id), pairOf(fresh.id, a.id, b.id)));
      // T-68：グループは、作った人しかいないまま期限から30日で消える。old は2人とも抜け、fresh は2人とも入ったまま
      for (const who of [a, b]) expect((await u.call("POST", `/api/v1/rings/${old.id}/leave`, { token: who.token })).status).toBe(204);
      await env.DB.prepare("UPDATE rings SET expires_at = ?2 WHERE id IN (?1, ?3)").bind(old.id, h.clock.now - RETENTION_MS - 1, fresh.id).run();
      await cleanupExpired(h.ctx);
      expect(await records()).toEqual([pairOf(fresh.id, a.id, b.id)]);
    });

    it("ログに記録の組・利用者 ID を出さない", async () => {
      const lines: string[] = [];
      const spies = (["log", "info", "warn", "error"] as const).map((m) =>
        vi.spyOn(console, m).mockImplementation((...args: unknown[]) => {
          lines.push(args.map(String).join(" "));
        }),
      );
      const o = await u.user("おー");
      const a = await u.user("あき");
      const b = await u.user("べに");
      const ring = await createRing(o);
      await joinAll(a, ring);
      await joinAll(b, ring);
      await unfriend(b, a.id);
      await blockApi(o, a.id);
      await leave(b, ring.id);
      await join(b, ring, { memberRefs: [await refOf(ring.id, a.id)] });
      await lookup(ring.token, { viewer: a });
      for (const s of spies) s.mockRestore();
      const text = lines.join("\n");
      for (const secret of [o.id, a.id, b.id, ring.id, ring.token]) expect(text).not.toContain(secret);
    });
  });

  describe("失効したセッションの照会（決めたこと7・8）", () => {
    it("ログアウト・全端末ログアウト・退会のあとに残ったアクセストークンでの lookup は、未ログインと同じ200（alreadyMember は false、ブロックの相手も出る、外された人・作った人とブロックした人も404にしない）。生きているセッションでは今までどおり", async () => {
      const o = await u.user("おー");
      const b = await u.user("べに");
      const f = await u.user("ふう");
      const r = await u.user("りん");
      const k = await u.user("けい");
      const w = await u.user("わか");
      const ring = await createRing(o);
      await joinAll(b, ring);
      await joinAll(r, ring);
      await joinAll(k, ring);
      await joinAll(w, ring);
      expect((await remove(o, ring.id, await refOf(ring.id, r.id))).status).toBe(204);
      // f が b をブロック、作った人が k をブロック（どちらも輪から外さない形で行を入れる）
      await env.DB.prepare("INSERT INTO blocks (blocker_id, blocked_id, created_at) VALUES (?1, ?2, 0), (?3, ?4, 0)").bind(f.id, b.id, o.id, k.id).run();
      // 生きているセッション
      expect((await lookupOk(ring.token, b)).alreadyMember).toBe(true);
      expect((await lookupOk(ring.token, f)).members.map((m) => m.displayName)).not.toContain("べに");
      expect((await lookup(ring.token, { viewer: r })).status).toBe(404);
      expect((await lookup(ring.token, { viewer: k })).status).toBe(404);

      // 失効させる：b・k は全端末ログアウト、f・r はログアウト、w は退会
      for (const who of [b, k]) expect((await u.call("POST", "/api/v1/auth/logout-all", { token: who.token })).status).toBe(204);
      for (const who of [f, r]) {
        expect((await u.call("POST", "/api/v1/auth/logout", { cookie: `__Host-kh_rt=${who.refreshToken}` })).status).toBe(204);
      }
      expect((await u.call("POST", "/api/v1/me/withdrawal", { token: w.token, body: { confirm: "withdraw" } })).status).toBe(204);

      const anonRes = await lookup(ring.token);
      expect(anonRes.status).toBe(200);
      const anon = ringLookupResponseSchema.parse(await anonRes.json());
      expect(anon.alreadyMember).toBe(false);
      expect(anon.members.map((m) => m.displayName)).toContain("べに");
      for (const who of [b, f, r, k, w]) {
        const res = await lookup(ring.token, { viewer: who });
        expect(res.status, who.name).toBe(200);
        expect(ringLookupResponseSchema.parse(await res.json()), who.name).toEqual(anon);
        expect(cookieHeader(res, RING_COOKIE), who.name).toContain(ring.token);
      }
    });

    it("optionalViewerId は消え、apps/api/src のどこからも読まれていない。認証を求めない経路で Bearer を読むのは optionalActiveViewerId だけ", () => {
      const sources = import.meta.glob<string>(["../**/*.ts", "!../**/*.test.ts"], { query: "?raw", import: "default", eager: true });
      expect(Object.keys(sources).length).toBeGreaterThan(50);
      for (const [file, text] of Object.entries(sources)) {
        expect(text, file).not.toContain("optionalViewerId");
        // アクセストークンを確かめるのは identity の middleware だけ（requireAuth と optionalActiveViewerId）
        if (!file.endsWith("identity/middleware.ts") && !file.endsWith("identity/infra/accessToken.ts")) {
          expect(text, file).not.toContain("verifyAccessToken");
        }
      }
      const middleware = Object.entries(sources).find(([file]) => file.endsWith("identity/middleware.ts"))?.[1] ?? "";
      expect(middleware.match(/verifyAccessToken\(/g)).toHaveLength(2);
      // 公開の照会（招待リンク・輪のリンク・誘いのリンクの lookup）は optionalActiveViewerId で読む
      // このファイルと同じ場所の social/routes.ts は "./routes.ts" で入る
      const routes = Object.entries(sources).filter(([file]) => /^(\.\/|\.\.\/invitation\/)routes\.ts$/.test(file));
      expect(routes).toHaveLength(2);
      const uses = routes.map(([, text]) => (text.match(/optionalActiveViewerId\(c\)/g) ?? []).length);
      expect(uses.reduce((x, y) => x + y, 0)).toBe(3);
    });
  });
});
