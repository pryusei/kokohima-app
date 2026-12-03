import { env } from "cloudflare:workers";
import {
  createdRingSchema,
  friendAvailabilityPageSchema,
  friendPageSchema,
  joinRingResponseSchema,
  renewedRingLinkSchema,
  ringDetailSchema,
  ringLookupResponseSchema,
  ringMemberListSchema,
  ringPageSchema,
  RING_MAX_MEMBERS,
  RETENTION,
  type RingLookupResponse,
} from "@kokohima/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHarness } from "../../test/identity-harness";
import { makeUsers, type User } from "../../test/users";
import { cleanupExpired } from "../jobs/dispatch";
import * as blocks from "./application/blocks";
import { DAY_MS } from "./domain/inviteLink";

// グループ（docs/specs/T-68-ring-group.md「テスト計画」）。時計は 2026-10-10T00:00:00Z（土曜、東京は 09:00）

let h: Awaited<ReturnType<typeof createHarness>>;
let u: ReturnType<typeof makeUsers>;

beforeEach(async () => {
  h = await createHarness();
  u = makeUsers(h);
});

const RING_COOKIE = "__Host-kh_ring";
type Created = { id: string; name: string; url: string; token: string };

const tokenOf = (url: string) => decodeURIComponent(url.split("#t=")[1] ?? "");

async function createRing(owner: User, body: unknown = { name: "地元の5人" }): Promise<Created> {
  const res = await u.call("POST", "/api/v1/rings", { token: owner.token, body });
  expect(res.status).toBe(201);
  const ring = createdRingSchema.parse(await res.json());
  return { ...ring, token: tokenOf(ring.url) };
}

async function lookupOk(token: string, viewer?: User): Promise<RingLookupResponse> {
  const res = await u.call("POST", "/api/v1/rings/lookup", { token: viewer?.token, body: { token } });
  expect(res.status).toBe(200);
  return ringLookupResponseSchema.parse(await res.json());
}

const lookupStatus = async (token: string, viewer?: User) =>
  (await u.call("POST", "/api/v1/rings/lookup", { token: viewer?.token, body: { token } })).status;

/** lookup で見えた人を全員（または選んだ人だけ）選んで入る */
async function joinRing(viewer: User, ring: { id: string; token: string }, opts: { connect?: boolean; only?: string[] } = {}) {
  h.clock.now += 1;
  const found = await lookupOk(ring.token, viewer);
  const connect = opts.connect ?? true;
  const refs = connect ? found.members.filter((m) => !opts.only || opts.only.includes(m.displayName ?? "")).map((m) => m.ref) : [];
  const res = await u.call("POST", "/api/v1/rings/join", {
    token: viewer.token,
    body: { ringId: ring.id, connectWithMembers: connect, memberRefs: refs },
    cookie: `${RING_COOKIE}=${ring.token}`,
  });
  expect(res.status).toBe(201);
  return joinRingResponseSchema.parse(await res.json());
}

async function members(viewer: User, ringId: string) {
  const res = await u.call("GET", `/api/v1/rings/${ringId}/members`, { token: viewer.token });
  expect(res.status).toBe(200);
  return ringMemberListSchema.parse(await res.json()).items;
}

async function detail(viewer: User, ringId: string) {
  return u.call("GET", `/api/v1/rings/${ringId}`, { token: viewer.token });
}

async function friendIds(who: User) {
  const res = await u.call("GET", "/api/v1/friends", { token: who.token });
  return friendPageSchema.parse(await res.json()).items.map((f) => f.id).sort();
}

const refOf = async (ringId: string, userId: string) =>
  (await env.DB.prepare("SELECT ref FROM ring_members WHERE ring_id = ?1 AND user_id = ?2").bind(ringId, userId).first<{ ref: string }>())?.ref ?? "";

const leave = (who: User, ringId: string) => u.call("POST", `/api/v1/rings/${ringId}/leave`, { token: who.token });
const remove = (owner: User, ringId: string, ref: string) => u.call("POST", `/api/v1/rings/${ringId}/members/${ref}/remove`, { token: owner.token });
const renew = (owner: User, ringId: string, body: unknown = {}) => u.call("POST", `/api/v1/rings/${ringId}/link`, { token: owner.token, body });
const hide = (owner: User, friend: User) => u.call("PATCH", `/api/v1/friends/${friend.id}`, { token: owner.token, body: { sharesMyAvailability: false } });

const iso = (ms: number) => new Date(ms).toISOString();
const range = () => `from=${iso(h.clock.now)}&to=${iso(h.clock.now + 7 * DAY_MS)}`;

async function addNight(owner: User, date = "2026-10-11") {
  expect((await u.call("POST", "/api/v1/availabilities", { token: owner.token, body: { date, preset: "night" } })).status).toBe(201);
}

async function everyoneIn(viewer: User, ringId?: string) {
  const res = await u.call("GET", `/api/v1/friend-availabilities?${range()}${ringId ? `&ringId=${ringId}` : ""}`, { token: viewer.token });
  expect(res.status).toBe(200);
  return friendAvailabilityPageSchema.parse(await res.json()).items;
}

const names = (items: { friend: { displayName: string | null } }[]) => [...new Set(items.map((i) => i.friend.displayName))].sort();

const count = async (sql: string, ...values: unknown[]) =>
  (await env.DB.prepare(sql).bind(...values).first<{ n: number }>())?.n ?? 0;

describe("グループの1件（GET /rings/{id}）", () => {
  it("入っている人は名前と作った人を読める。リンクの状態は作った人にだけ返す（URL は返さない）", async () => {
    const a = await u.user("あき");
    const b = await u.user("べに");
    const ring = await createRing(a);
    await joinRing(b, ring);
    const forB = ringDetailSchema.parse(await (await detail(b, ring.id)).json());
    expect(forB).toEqual({ id: ring.id, name: "地元の5人", isOwner: false, owner: { displayName: "あき", avatarUrl: null }, link: null });
    const forA = ringDetailSchema.parse(await (await detail(a, ring.id)).json());
    expect(forA.isOwner).toBe(true);
    expect(forA.link).toEqual({ expiresAt: expect.any(String), active: true });
    expect(JSON.stringify(forA)).not.toContain(ring.token);
    await u.call("POST", `/api/v1/rings/${ring.id}/revoke`, { token: a.token });
    expect(ringDetailSchema.parse(await (await detail(a, ring.id)).json()).link?.active).toBe(false);
    // リンクを止めても、入っている人には残る
    expect((await detail(b, ring.id)).status).toBe(200);
  });

  it("入っていない人・抜けた人・外された人・存在しない ID・UUID でない ID は、どれも同じ404", async () => {
    const a = await u.user();
    const b = await u.user();
    const c = await u.user();
    const outsider = await u.user();
    const ring = await createRing(a);
    await joinRing(b, ring);
    await joinRing(c, ring);
    await leave(b, ring.id);
    await remove(a, ring.id, await refOf(ring.id, c.id));
    const bodies = [];
    for (const [who, id] of [
      [outsider, ring.id],
      [b, ring.id],
      [c, ring.id],
      [a, crypto.randomUUID()],
      [a, "not-a-uuid"],
    ] as const) {
      for (const path of [`/api/v1/rings/${id}`, `/api/v1/rings/${id}/members`]) {
        const res = await u.call("GET", path, { token: who.token });
        expect(res.status, path).toBe(404);
        const body = (await res.json()) as Record<string, unknown>;
        bodies.push(JSON.stringify({ ...body, instance: null, requestId: null }));
      }
      const filtered = await u.call("GET", `/api/v1/friend-availabilities?${range()}&ringId=${id}`, { token: who.token });
      expect(filtered.status).toBe(id === "not-a-uuid" ? 400 : 404);
    }
    expect(new Set(bodies).size).toBe(1);
  });
});

describe("グループの人（GET /rings/{id}/members）", () => {
  it("入っている人には、作った人と「友達になる」で入って今もいる人を出す。自分・connects = 0・抜けた・外された・ブロックの人は出ず、どの理由でも形が同じ", async () => {
    const a = await u.user("あき");
    const b = await u.user("べに");
    const c = await u.user("ちか");
    const d = await u.user("でん");
    const e = await u.user("えみ");
    const f = await u.user("ふう");
    const g = await u.user("ぎん");
    const ring = await createRing(a);
    await joinRing(b, ring);
    await joinRing(c, ring, { connect: false });
    await joinRing(d, ring);
    await joinRing(e, ring);
    await joinRing(f, ring);
    await joinRing(g, ring);
    await leave(d, ring.id);
    await remove(a, ring.id, await refOf(ring.id, e.id));
    await blocks.blockConfirmed(h.ctx, f.id, b.id);
    const forB = await members(b, ring.id);
    expect(forB.map((m) => m.displayName)).toEqual(["あき", "ぎん"]);
    // 項目はいつも同じ。友達の人だけ friendId と sharesMyAvailability が入り、joinedAt は作った人でなければ null
    for (const m of forB) expect(Object.keys(m).sort()).toEqual(["avatarUrl", "displayName", "friendId", "isOwner", "joinedAt", "ref", "sharesMyAvailability"]);
    expect(forB.map((m) => [m.isOwner, m.friendId, m.sharesMyAvailability, m.joinedAt])).toEqual([
      [true, a.id, true, null],
      [false, g.id, true, null],
    ]);
    // 作った人には、抜けた人も区別せずに出す（外された人は出ない）。joinedAt が入る
    const forA = await members(a, ring.id);
    expect(forA.map((m) => m.displayName)).toEqual(["べに", "ちか", "でん", "ふう", "ぎん"]);
    expect(forA.every((m) => m.joinedAt !== null && !m.isOwner)).toBe(true);
  });

  it("友達でない人は friendId・sharesMyAvailability が null。閲覧者が見せないにした友達は sharesMyAvailability が false（友達でない人のユーザー ID はどこにも入らない）", async () => {
    const a = await u.user("あき");
    const b = await u.user("べに");
    const c = await u.user("ちか");
    const ring = await createRing(a);
    await joinRing(b, ring);
    // ちかはべにを選ばずに入る（べにとちかは友達でない）
    await joinRing(c, ring, { only: [] });
    await hide(c, a);
    const forC = await members(c, ring.id);
    expect(forC.map((m) => [m.displayName, m.friendId, m.sharesMyAvailability])).toEqual([
      ["あき", a.id, false],
      ["べに", null, null],
    ]);
    expect(JSON.stringify(forC)).not.toContain(b.id);
  });

  it("作った人の一覧で、抜けた友達の friendId は null（絞り込み・募集のチップに入れない）", async () => {
    const a = await u.user("あき");
    const b = await u.user("べに");
    const c = await u.user("ちか");
    const ring = await createRing(a);
    await joinRing(b, ring);
    await joinRing(c, ring);
    await leave(b, ring.id);
    expect((await members(a, ring.id)).map((m) => [m.displayName, m.friendId])).toEqual([
      ["べに", null],
      ["ちか", c.id],
    ]);
    expect(await friendIds(a)).toContain(b.id);
  });
});

describe("「みんな」の絞り込み（friend-availabilities?ringId=）", () => {
  it("グループの人で、友達で、自分に見せている人のここ暇だけを返す。手動の枠とくり返しの両方", async () => {
    const a = await u.user("あき");
    const b = await u.user("べに");
    const c = await u.user("ちか");
    const outside = await u.user("そと");
    const ring = await createRing(a);
    await joinRing(b, ring);
    await joinRing(c, ring, { only: [] });
    await u.befriend(b, outside);
    await addNight(a);
    await addNight(c);
    await addNight(outside);
    expect((await u.call("POST", "/api/v1/recurrence-rules", { token: a.token, body: { weekday: 1, preset: "day" } })).status).toBe(201);
    // べにから：あき（グループ・友達）は出る。ちか（グループ・友達でない）とそと（友達・グループでない）は出ない
    expect(names(await everyoneIn(b))).toEqual(["あき", "そと"]);
    const filtered = await everyoneIn(b, ring.id);
    expect(names(filtered)).toEqual(["あき"]);
    expect(filtered.length).toBeGreaterThan(1); // 手動の夜とくり返しの昼
  });

  it("見せないにされた友達と暇がない友達は、絞っても同じく出ない（応答が同じ）", async () => {
    const a = await u.user("あき");
    const b = await u.user("べに");
    const c = await u.user("ちか");
    const d = await u.user("でん");
    const ring = await createRing(a);
    await joinRing(b, ring);
    await joinRing(c, ring);
    await joinRing(d, ring);
    const get = (who: User) => u.call("GET", `/api/v1/friend-availabilities?${range()}&ringId=${ring.id}`, { token: who.token });
    // 誰にも枠がないときのちかの応答
    const noSlot = await (await get(c)).text();
    // べにが枠を置き、ちかにだけ見せない
    await addNight(b);
    await hide(b, c);
    expect(names(friendAvailabilityPageSchema.parse(await (await get(d)).json()).items)).toEqual(["べに"]);
    expect(await (await get(c)).text()).toBe(noSlot);
  });

  it("connects = 0 で入った人が、閲覧者のほかの経路での友達でも、作った人でない閲覧者の絞り込みに出ない。作った人の絞り込みには出る", async () => {
    const a = await u.user("あき");
    const b = await u.user("べに");
    const c = await u.user("ちか");
    await u.befriend(b, c);
    const ring = await createRing(a);
    await joinRing(b, ring);
    await joinRing(c, ring, { connect: false });
    await addNight(c);
    expect(names(await everyoneIn(b))).toEqual(["ちか"]);
    expect(await everyoneIn(b, ring.id)).toEqual([]);
    expect((await members(b, ring.id)).map((m) => m.displayName)).toEqual(["あき"]);
    expect(names(await everyoneIn(a, ring.id))).toEqual(["ちか"]);
  });

  it("作った人でない人どうしのブロックの相手は、互いの一覧と絞り込みに出ない（ほかの経路で友達でも）", async () => {
    const a = await u.user("あき");
    const b = await u.user("べに");
    const c = await u.user("ちか");
    const ring = await createRing(a);
    await joinRing(b, ring);
    await joinRing(c, ring);
    await addNight(b);
    await addNight(c);
    expect(names(await everyoneIn(c, ring.id))).toEqual(["べに"]);
    await blocks.blockConfirmed(h.ctx, b.id, c.id);
    expect((await members(c, ring.id)).map((m) => m.displayName)).toEqual(["あき"]);
    expect((await members(b, ring.id)).map((m) => m.displayName)).toEqual(["あき"]);
    expect(await everyoneIn(c, ring.id)).toEqual([]);
    expect(await everyoneIn(b, ring.id)).toEqual([]);
  });

  it("グループの中で解除した組（T-89 の記録）は、招待リンクで友達に戻っても、互いの一覧・絞り込み・募集のチップに出ない。作った人の一覧には出る", async () => {
    const a = await u.user("あき");
    const b = await u.user("べに");
    const c = await u.user("ちか");
    const ring = await createRing(a);
    await joinRing(b, ring);
    await joinRing(c, ring);
    await addNight(b);
    await addNight(c);
    expect((await u.call("DELETE", `/api/v1/friends/${c.id}`, { token: b.token })).status).toBe(204);
    // 招待リンクで友達に戻っても、記録は残る（T-89 振る舞い 1.）
    await u.befriend(b, c);
    expect(names(await everyoneIn(c))).toEqual(["べに"]);
    // 受け口と同じく、記録のある相手は除く。除いた形は、ほかの理由と同じ（項目は出さない）
    expect((await members(c, ring.id)).map((m) => m.displayName)).toEqual(["あき"]);
    expect((await members(b, ring.id)).map((m) => m.displayName)).toEqual(["あき"]);
    expect(await everyoneIn(c, ring.id)).toEqual([]);
    expect(await everyoneIn(b, ring.id)).toEqual([]);
    expect((await members(a, ring.id)).map((m) => m.displayName)).toEqual(["べに", "ちか"]);
  });

  it("作った人の絞り込みに、抜けた友達は出ない（作った人の一覧には出る）", async () => {
    const a = await u.user("あき");
    const b = await u.user("べに");
    const ring = await createRing(a);
    await joinRing(b, ring);
    await addNight(b);
    expect(names(await everyoneIn(a, ring.id))).toEqual(["べに"]);
    await leave(b, ring.id);
    expect(await everyoneIn(a, ring.id)).toEqual([]);
    expect(names(await everyoneIn(a))).toEqual(["べに"]);
    expect((await members(a, ring.id)).map((m) => m.displayName)).toEqual(["べに"]);
  });
});

describe("名前を変える・なくす", () => {
  it("作った人は名前を変えられ、入っている人の詳細と一覧に出る。作った人でない人は404。名前の規則と strict は400。誰にも知らせない", async () => {
    const a = await u.user();
    const b = await u.user();
    const ring = await createRing(a);
    await joinRing(b, ring);
    const outbox = await count("SELECT COUNT(*) AS n FROM outbox");
    const res = await u.call("PATCH", `/api/v1/rings/${ring.id}`, { token: a.token, body: { name: "  いつもの4人  " } });
    expect(res.status).toBe(200);
    expect(ringDetailSchema.parse(await res.json()).name).toBe("いつもの4人");
    expect(ringDetailSchema.parse(await (await detail(b, ring.id)).json()).name).toBe("いつもの4人");
    expect(ringPageSchema.parse(await (await u.call("GET", "/api/v1/rings", { token: b.token })).json()).items[0]?.name).toBe("いつもの4人");
    expect(await count("SELECT COUNT(*) AS n FROM outbox")).toBe(outbox);
    expect((await u.call("PATCH", `/api/v1/rings/${ring.id}`, { token: b.token, body: { name: "のっとり" } })).status).toBe(404);
    expect((await u.call("PATCH", `/api/v1/rings/${crypto.randomUUID()}`, { token: a.token, body: { name: "x" } })).status).toBe(404);
    for (const body of [{ name: "" }, { name: "あ".repeat(21) }, { name: "a\u0007b" }, { name: "ok", extra: 1 }, {}]) {
      expect((await u.call("PATCH", `/api/v1/rings/${ring.id}`, { token: a.token, body })).status, JSON.stringify(body)).toBe(400);
    }
    expect(ringDetailSchema.parse(await (await detail(b, ring.id)).json()).name).toBe("いつもの4人");
  });

  it("なくすと、グループの人の行と組の記録が消え、友達と公開設定は残る。入っていた人には404、一覧から消える。作った人でない人は404で消えない。誰にも知らせない", async () => {
    const a = await u.user();
    const b = await u.user();
    const c = await u.user();
    const ring = await createRing(a);
    await joinRing(b, ring);
    await joinRing(c, ring);
    await hide(b, c);
    // グループの中の解除の記録（T-89）もグループと一緒に消える。b と c は記録のあと招待リンクで友達に戻す
    expect((await u.call("DELETE", `/api/v1/friends/${c.id}`, { token: b.token })).status).toBe(204);
    await u.befriend(b, c);
    await hide(b, c);
    expect(await count("SELECT COUNT(*) AS n FROM ring_unfriended_pairs WHERE ring_id = ?1", ring.id)).toBe(1);
    expect((await u.call("DELETE", `/api/v1/rings/${ring.id}`, { token: b.token })).status).toBe(404);
    expect((await detail(b, ring.id)).status).toBe(200);
    const outbox = await count("SELECT COUNT(*) AS n FROM outbox");
    expect((await u.call("DELETE", `/api/v1/rings/${ring.id}`, { token: a.token })).status).toBe(204);
    expect(await count("SELECT COUNT(*) AS n FROM outbox")).toBe(outbox);
    expect((await detail(b, ring.id)).status).toBe(404);
    expect(ringPageSchema.parse(await (await u.call("GET", "/api/v1/rings", { token: b.token })).json()).items).toEqual([]);
    expect(await count("SELECT COUNT(*) AS n FROM ring_members WHERE ring_id = ?1", ring.id)).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM ring_connections WHERE ring_id = ?1", ring.id)).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM ring_unfriended_pairs WHERE ring_id = ?1", ring.id)).toBe(0);
    expect(await friendIds(b)).toEqual([a.id, c.id].sort());
    expect(await count("SELECT COUNT(*) AS n FROM sharing_policies WHERE owner_id = ?1 AND target_id = ?2 AND visible = 0", b.id, c.id)).toBe(1);
    expect(await lookupStatus(ring.token, b)).toBe(404);
    // もう一度は、存在しないグループと同じ404
    expect((await u.call("DELETE", `/api/v1/rings/${ring.id}`, { token: a.token })).status).toBe(404);
  });
});

describe("新しいリンク（POST /rings/{id}/link）", () => {
  it("前のリンクは使えなくなり、新しいリンク（/group）で入れる。止めた・期限の過ぎたグループでも作れる", async () => {
    const a = await u.user("あき");
    const b = await u.user("べに");
    const c = await u.user("ちか");
    const ring = await createRing(a);
    await joinRing(b, ring);
    await u.call("POST", `/api/v1/rings/${ring.id}/revoke`, { token: a.token });
    await env.DB.prepare("UPDATE rings SET expires_at = ?2 WHERE id = ?1").bind(ring.id, h.clock.now - 1).run();
    const res = await renew(a, ring.id, { expiresInDays: 7 });
    expect(res.status).toBe(201);
    const link = renewedRingLinkSchema.parse(await res.json());
    expect(link.url).toMatch(/^https:\/\/app\.test\/group#t=[A-Za-z0-9_-]{43}$/);
    expect(Date.parse(link.expiresAt)).toBe(h.clock.now + 7 * DAY_MS);
    expect(await lookupStatus(ring.token)).toBe(404);
    const renewed = { id: ring.id, token: tokenOf(link.url) };
    await joinRing(c, renewed);
    expect(await friendIds(c)).toEqual([a.id, b.id].sort());
    expect(ringDetailSchema.parse(await (await detail(a, ring.id)).json()).link?.active).toBe(true);
    // 前のトークンのハッシュは残らない
    expect(await count("SELECT COUNT(*) AS n FROM rings WHERE token_hash = ?1", ring.token)).toBe(0);
  });

  it("10人のときは新しいリンクでも入れない。外された人は新しいリンクでも入れない", async () => {
    const a = await u.user();
    const ring = await createRing(a);
    const joined: User[] = [];
    for (let i = 1; i < RING_MAX_MEMBERS; i++) {
      const m = await u.user(`人${i}`);
      await joinRing(m, ring);
      joined.push(m);
    }
    const link = renewedRingLinkSchema.parse(await (await renew(a, ring.id)).json());
    const late = await u.user();
    expect(await lookupStatus(tokenOf(link.url), late)).toBe(404);
    expect(ringDetailSchema.parse(await (await detail(a, ring.id)).json()).link?.active).toBe(false);
    const removedOne = joined[0]!;
    await remove(a, ring.id, await refOf(ring.id, removedOne.id));
    const again = renewedRingLinkSchema.parse(await (await renew(a, ring.id)).json());
    expect(await lookupStatus(tokenOf(again.url), removedOne)).toBe(404);
    expect(await lookupStatus(tokenOf(again.url), late)).toBe(200);
  });

  it("作った人でない人・存在しないグループは404。期限の値と strict は400", async () => {
    const a = await u.user();
    const b = await u.user();
    const ring = await createRing(a);
    await joinRing(b, ring);
    expect((await renew(b, ring.id)).status).toBe(404);
    expect((await renew(a, crypto.randomUUID())).status).toBe(404);
    expect((await renew(a, "not-a-uuid")).status).toBe(404);
    expect((await renew(a, ring.id, { expiresInDays: 2 })).status).toBe(400);
    expect((await renew(a, ring.id, { expiresInDays: 3, name: "x" })).status).toBe(400);
    expect(await lookupStatus(ring.token)).toBe(200);
  });

  it("招待リンク・グループの作成・新しいリンクの合計で24時間20本。21本目は429と Retry-After で、前のリンクは使えるまま", async () => {
    const a = await u.user();
    const ring = await createRing(a);
    for (let i = 0; i < 18; i++) expect((await u.call("POST", "/api/v1/invite-links", { token: a.token, body: {} })).status).toBe(201);
    expect((await renew(a, ring.id)).status).toBe(201);
    const current = await env.DB.prepare("SELECT token_hash FROM rings WHERE id = ?1").bind(ring.id).first<{ token_hash: string }>();
    const res = await renew(a, ring.id);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect((await env.DB.prepare("SELECT token_hash FROM rings WHERE id = ?1").bind(ring.id).first<{ token_hash: string }>())?.token_hash).toBe(current?.token_hash);
    expect((await u.call("POST", "/api/v1/rings", { token: a.token, body: { name: "もう1つ" } })).status).toBe(429);
    expect((await u.call("POST", "/api/v1/invite-links", { token: a.token, body: {} })).status).toBe(429);
    // 24時間たつと作れる
    await u.advance(DAY_MS + 1, a);
    expect((await renew(a, ring.id)).status).toBe(201);
  });

  it("作ってすぐなくしても本数は戻らない（21本目は429）", async () => {
    const a = await u.user();
    for (let i = 0; i < 20; i++) {
      const ring = await createRing(a, { name: `回${i}` });
      expect((await u.call("DELETE", `/api/v1/rings/${ring.id}`, { token: a.token })).status).toBe(204);
    }
    expect((await u.call("POST", "/api/v1/rings", { token: a.token, body: { name: "21本目" } })).status).toBe(429);
    expect(await count("SELECT COUNT(*) AS n FROM rings WHERE owner_id = ?1", a.id)).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM ring_link_issues WHERE owner_id = ?1", a.id)).toBe(20);
  });

  it("同時に作り直しても20本を超えない", async () => {
    const a = await u.user();
    const ring = await createRing(a);
    for (let i = 0; i < 17; i++) await u.call("POST", "/api/v1/invite-links", { token: a.token, body: {} });
    const results = await Promise.all(Array.from({ length: 5 }, () => renew(a, ring.id)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(2);
    expect(results.filter((r) => r.status === 429)).toHaveLength(3);
    expect(await count("SELECT COUNT(*) AS n FROM ring_link_issues WHERE owner_id = ?1", a.id)).toBe(3);
  });
});

describe("掃除・退会・未ログイン・ログ", () => {
  it("抜けてから30日の行は、その人の組の記録と一緒に消え、友達は残る。そのあとは外せず、リンクが有効なら入り直せる（席も空く）。外された行は残る", async () => {
    const a = await u.user("あき");
    const b = await u.user("べに");
    const c = await u.user("ちか");
    const d = await u.user("でん");
    const ring = await createRing(a, { name: "長く" });
    const token = tokenOf(renewedRingLinkSchema.parse(await (await renew(a, ring.id, { expiresInDays: 7 })).json()).url);
    await joinRing(b, { id: ring.id, token });
    await joinRing(c, { id: ring.id, token });
    await joinRing(d, { id: ring.id, token });
    const bRef = await refOf(ring.id, b.id);
    await leave(b, ring.id);
    await remove(a, ring.id, await refOf(ring.id, d.id));
    // 抜けた・外された時刻を前に動かす（時計を30日進めるとログインが切れるため）
    const shift = (ms: number) =>
      env.DB.prepare("UPDATE ring_members SET left_at = left_at - ?2, removed_at = removed_at - ?2 WHERE ring_id = ?1").bind(ring.id, ms).run();
    await shift(RETENTION.ringLeftMembersDays * DAY_MS - 1000);
    await cleanupExpired(h.ctx);
    expect(await count("SELECT COUNT(*) AS n FROM ring_members WHERE ring_id = ?1 AND user_id = ?2", ring.id, b.id)).toBe(1);
    await shift(2000);
    await cleanupExpired(h.ctx);
    expect(await count("SELECT COUNT(*) AS n FROM ring_members WHERE ring_id = ?1 AND user_id = ?2", ring.id, b.id)).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM ring_connections WHERE ring_id = ?1 AND (user_id = ?2 OR friend_id = ?2)", ring.id, b.id)).toBe(0);
    // 外された行は残る。ちかの組の記録は残る
    expect(await count("SELECT COUNT(*) AS n FROM ring_members WHERE ring_id = ?1 AND user_id = ?2 AND removed_at IS NOT NULL", ring.id, d.id)).toBe(1);
    expect(await count("SELECT COUNT(*) AS n FROM ring_connections WHERE ring_id = ?1 AND user_id = ?2", ring.id, c.id)).toBeGreaterThan(0);
    // 友達は残り、作った人はもう外せない（存在しない ref と同じ404）
    expect(await friendIds(b)).toEqual([a.id, c.id].sort());
    expect((await remove(a, ring.id, bRef)).status).toBe(404);
    expect((await members(a, ring.id)).map((m) => m.displayName)).toEqual(["ちか"]);
    // 新しいリンクで入り直せる
    const fresh = tokenOf(renewedRingLinkSchema.parse(await (await renew(a, ring.id)).json()).url);
    await joinRing(b, { id: ring.id, token: fresh });
    expect((await members(a, ring.id)).map((m) => m.displayName)).toEqual(["ちか", "べに"]);
  });

  it("作る回数の記録は24時間で消える。退会で消える", async () => {
    const a = await u.user();
    const b = await u.user();
    await createRing(a);
    await createRing(b);
    await u.advance(DAY_MS + 1, a);
    await createRing(a);
    await cleanupExpired(h.ctx);
    expect(await count("SELECT COUNT(*) AS n FROM ring_link_issues WHERE owner_id = ?1", a.id)).toBe(1);
    expect(await count("SELECT COUNT(*) AS n FROM ring_link_issues WHERE owner_id = ?1", b.id)).toBe(0);
    // 退会（直前のログインが要るので、時計を進めていない人で確かめる）
    const c = await u.user();
    await createRing(c);
    expect((await u.call("POST", "/api/v1/me/withdrawal", { token: c.token, body: { confirm: "withdraw" } })).status).toBe(204);
    expect(await count("SELECT COUNT(*) AS n FROM ring_link_issues WHERE owner_id = ?1", c.id)).toBe(0);
  });

  it("作った人の退会でグループが消える", async () => {
    const a = await u.user();
    const b = await u.user();
    const ring = await createRing(a);
    await joinRing(b, ring);
    expect((await u.call("POST", "/api/v1/me/withdrawal", { token: a.token, body: { confirm: "withdraw" } })).status).toBe(204);
    expect((await detail(b, ring.id)).status).toBe(404);
    expect(await count("SELECT COUNT(*) AS n FROM rings WHERE id = ?1", ring.id)).toBe(0);
  });

  it("未ログインは401", async () => {
    const id = crypto.randomUUID();
    for (const [method, path] of [
      ["GET", `/api/v1/rings/${id}`],
      ["PATCH", `/api/v1/rings/${id}`],
      ["DELETE", `/api/v1/rings/${id}`],
      ["POST", `/api/v1/rings/${id}/link`],
    ] as const) {
      expect((await u.call(method, path, method === "GET" || method === "DELETE" ? {} : { body: {} })).status, `${method} ${path}`).toBe(401);
    }
  });

  it("ログにグループの名前・表示名・ref・利用者 ID・トークンを出さない", async () => {
    const lines: string[] = [];
    const spies = (["log", "info", "warn", "error"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation((...args: unknown[]) => {
        lines.push(args.map(String).join(" "));
      }),
    );
    const a = await u.user("あきのひみつ");
    const b = await u.user("べにのひみつ");
    const ring = await createRing(a, { name: "ひみつのグループ" });
    await joinRing(b, ring);
    await u.call("PATCH", `/api/v1/rings/${ring.id}`, { token: a.token, body: { name: "ひみつの新名" } });
    const link = renewedRingLinkSchema.parse(await (await renew(a, ring.id)).json());
    await members(b, ring.id);
    await everyoneIn(b, ring.id);
    await u.call("DELETE", `/api/v1/rings/${ring.id}`, { token: a.token });
    for (const s of spies) s.mockRestore();
    const text = lines.join("\n");
    for (const secret of [ring.token, tokenOf(link.url), "ひみつのグループ", "ひみつの新名", "あきのひみつ", "べにのひみつ", a.id, b.id]) {
      expect(text).not.toContain(secret);
    }
  });
});
