import { env } from "cloudflare:workers";
import { createdRingSchema, inviteLookupResponseSchema, problemSchema, ringLookupResponseSchema } from "@kokohima/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { cookieHeader, createHarness } from "../../test/identity-harness";
import { makeUsers, type User } from "../../test/users";
import { DAY_MS } from "./domain/inviteLink";

// ゲストページ（docs/specs/T-80-guest-preview.md「テスト計画」）。経路は足さず、招待リンクの lookup を strict にしただけ。
// ゲストに渡る値（未ログインの lookup の応答）が増えないこと・使えない理由で区別できないこと・何も書かないことを確かめる

let h: Awaited<ReturnType<typeof createHarness>>;
let u: ReturnType<typeof makeUsers>;

beforeEach(async () => {
  h = await createHarness();
  u = makeUsers(h);
});

const INVITE_COOKIE = "__Host-kh_invite";

async function inviteLink(owner: User, body: unknown = {}) {
  const res = await u.call("POST", "/api/v1/invite-links", { token: owner.token, body });
  expect(res.status).toBe(201);
  const link = (await res.json()) as { id: string; url: string };
  return { id: link.id, token: decodeURIComponent(link.url.split("#t=")[1] ?? "") };
}

async function ring(owner: User) {
  const res = await u.call("POST", "/api/v1/rings", { token: owner.token, body: { name: "地元の5人" } });
  expect(res.status).toBe(201);
  const created = createdRingSchema.parse(await res.json());
  return { id: created.id, token: decodeURIComponent(created.url.split("#t=")[1] ?? "") };
}

const inviteLookup = (body: unknown, viewer?: User) => u.call("POST", "/api/v1/invite-links/lookup", { token: viewer?.token, body });
const ringLookup = (body: unknown, viewer?: User) => u.call("POST", "/api/v1/rings/lookup", { token: viewer?.token, body });

/** オブジェクトの項目名を、入れ子も含めて並べる（配列は中の1件目の形） */
function shape(value: unknown): unknown {
  if (Array.isArray(value)) return value.length ? [shape(value[0])] : [];
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shape(v)]).sort(([a], [b]) => String(a).localeCompare(String(b))));
  }
  return typeof value;
}

/** lookup が書いてはいけない表の中身（T-80「何も書かない」） */
async function tables() {
  const all = async (sql: string) => (await env.DB.prepare(sql).all()).results;
  return {
    inviteLinks: await all("SELECT * FROM invite_links ORDER BY id"),
    ringMembers: await all("SELECT * FROM ring_members ORDER BY ring_id, user_id"),
    outbox: await all("SELECT id, type, payload FROM outbox ORDER BY id"),
    notifications: await all("SELECT * FROM notifications ORDER BY id"),
  };
}

describe("入力検証（招待リンクの lookup を strict にする）", () => {
  it("本文に token 以外の項目（userId・linkId・inviterId・ringId）があると400 validation_failed で、招待 Cookie を出さない", async () => {
    const a = await u.user("あき");
    const link = await inviteLink(a);
    for (const extra of [{ userId: a.id }, { linkId: link.id }, { inviterId: a.id }, { ringId: crypto.randomUUID() }]) {
      const res = await inviteLookup({ token: link.token, ...extra });
      expect(res.status, JSON.stringify(extra)).toBe(400);
      expect(problemSchema.parse(await res.json()).code).toBe("validation_failed");
      expect(cookieHeader(res, INVITE_COOKIE)).toBeUndefined();
    }
    // トークンだけなら今のとおり200
    expect((await inviteLookup({ token: link.token })).status).toBe(200);
  });
});

describe("他人の ID では取得できない（未ログインの lookup の応答）", () => {
  it("招待リンク：応答の項目はスキーマと同じで、ユーザー ID・ここ暇・人数・期限が入らない。他人の ID を本文に入れても、その人のものは返らない", async () => {
    const a = await u.user("あき");
    const other = await u.user("ほか");
    await u.call("POST", "/api/v1/availabilities", {
      token: a.token,
      body: { startsAt: "2026-10-10T10:00:00.000Z", endsAt: "2026-10-10T12:00:00.000Z" },
    });
    const link = await inviteLink(a, { maxUses: 3, expiresInDays: 7 });
    const res = await inviteLookup({ token: link.token });
    expect(res.status).toBe(200);
    const raw = (await res.json()) as unknown;
    expect(shape(raw)).toEqual({ inviter: { avatarUrl: "object", displayName: "string" }, linkId: "string" });
    expect(inviteLookupResponseSchema.strict().safeParse(raw).success).toBe(true);
    const text = JSON.stringify(raw);
    for (const leak of [a.id, other.id, "expiresAt", "maxUses", "uses", "availab", "2026-10-10"]) expect(text).not.toContain(leak);
    // 本文の他人の ID は使われず、400（ほかの人の発行者が返ることはない）
    const withOther = await inviteLookup({ token: link.token, userId: other.id });
    expect(withOther.status).toBe(400);
    expect(JSON.stringify(await withOther.json())).not.toContain("ほか");
  });

  it("グループのリンク：応答の項目はスキーマと同じで、ユーザー ID・人数の合計・期限が入らない。本文にユーザー ID・グループの ID があると400", async () => {
    const owner = await u.user("あき");
    const member = await u.user("べに");
    const r = await ring(owner);
    // ここ暇が応答に入らないことを確かめるため、作った人と入っている人の両方に1件ずつ入れる
    for (const who of [owner, member]) {
      await u.call("POST", "/api/v1/availabilities", {
        token: who.token,
        body: { startsAt: "2026-10-10T10:00:00.000Z", endsAt: "2026-10-10T12:00:00.000Z" },
      });
    }
    const found = ringLookupResponseSchema.parse(await (await ringLookup({ token: r.token }, member)).json());
    expect(
      (await u.call("POST", "/api/v1/rings/join", {
        token: member.token,
        body: { ringId: r.id, connectWithMembers: true, memberRefs: found.members.map((m) => m.ref) },
        cookie: `__Host-kh_ring=${r.token}`,
      })).status,
    ).toBe(201);

    const res = await ringLookup({ token: r.token });
    expect(res.status).toBe(200);
    const raw = (await res.json()) as unknown;
    expect(shape(raw)).toEqual({
      alreadyMember: "boolean",
      members: [{ avatarUrl: "object", displayName: "string", ref: "string" }],
      name: "string",
      owner: { avatarUrl: "object", displayName: "string" },
      ringId: "string",
    });
    const text = JSON.stringify(raw);
    for (const leak of [owner.id, member.id, "expiresAt", "count", "total", "availab", "2026-10-10"]) expect(text).not.toContain(leak);
    for (const extra of [{ userId: member.id }, { ringId: r.id }]) {
      expect((await ringLookup({ token: r.token, ...extra })).status, JSON.stringify(extra)).toBe(400);
    }
  });
});

describe("区別させない（招待リンク）", () => {
  it("存在しない・期限切れ・止めた・使い切った・作った人の退会・ログインしてのブロックは、どれも同じ404（本文と Cookie の消し方も同じ）", async () => {
    const a = await u.user("あき");
    const viewer = await u.user("べに");
    const expired = await inviteLink(a, { expiresInDays: 1 });
    const full = await inviteLink(a, { maxUses: 1 });
    const used = await u.user("つかった");
    expect(
      (await u.call("POST", "/api/v1/invite-links/accept", {
        token: used.token,
        body: { linkId: full.id },
        cookie: `${INVITE_COOKIE}=${full.token}`,
      })).status,
    ).toBe(201);
    const revoked = await inviteLink(a);
    await u.call("POST", `/api/v1/invite-links/${revoked.id}/revoke`, { token: a.token });
    const blocked = await inviteLink(a);
    await env.DB.prepare("INSERT INTO blocks (blocker_id, blocked_id, created_at) VALUES (?1, ?2, 0)").bind(a.id, viewer.id).run();

    const leaver = await u.user("やめた");
    const left = await inviteLink(leaver);
    expect(
      (await u.call("POST", "/api/v1/me/withdrawal", {
        token: leaver.token,
        body: { confirm: "withdraw" },
        cookie: `__Host-kh_rt=${leaver.refreshToken}`,
      })).status,
    ).toBe(204);

    // 期限切れにする（ブロックを確かめる閲覧者のアクセストークンは取り直す）
    await u.advance(DAY_MS, viewer);
    const bodies: string[] = [];
    const headers: string[] = [];
    const cleared: string[] = [];
    const cases: [string, Response][] = [
      ["存在しない", await inviteLookup({ token: "unknown-token" })],
      ["期限切れ", await inviteLookup({ token: expired.token })],
      ["使い切った", await inviteLookup({ token: full.token })],
      ["止めた", await inviteLookup({ token: revoked.token })],
      ["作った人の退会", await inviteLookup({ token: left.token })],
      ["ブロック", await inviteLookup({ token: blocked.token }, viewer)],
    ];
    for (const [name, res] of cases) {
      expect(res.status, name).toBe(404);
      // 生の本文から requestId だけを除いて比べる（problemSchema は知らない項目を捨てるので、余分な項目の差を見逃す）
      const raw = (await res.json()) as Record<string, unknown>;
      expect(problemSchema.safeParse(raw).success, name).toBe(true);
      bodies.push(JSON.stringify({ ...raw, requestId: null }));
      headers.push(`${res.headers.get("content-type")}|${res.headers.get("cache-control")}`);
      cleared.push(cookieHeader(res, INVITE_COOKIE)?.replace(/=.*?;/, "=;") ?? "");
    }
    expect(new Set(bodies).size).toBe(1);
    expect(new Set(headers).size).toBe(1);
    expect(new Set(cleared).size).toBe(1);
    expect(cleared[0]).toContain("Max-Age=0");
  });
});

describe("何も書かない", () => {
  it("未ログインで lookup を呼んでも、invite_links・ring_members・outbox・notifications の行が変わらない", async () => {
    const a = await u.user("あき");
    const link = await inviteLink(a);
    const r = await ring(a);
    const before = await tables();
    expect((await inviteLookup({ token: link.token })).status).toBe(200);
    expect((await inviteLookup({})).status).toBe(404);
    expect((await inviteLookup({ token: "unknown-token" })).status).toBe(404);
    expect((await ringLookup({ token: r.token })).status).toBe(200);
    expect((await ringLookup({ token: "unknown-token" })).status).toBe(404);
    expect(await tables()).toEqual(before);
  });

  it("受け口からログインを始めても、oauth_transactions の return_to は受け口のパスだけ（トークン・ref・linkId は入らない）", async () => {
    const a = await u.user("あき");
    const link = await inviteLink(a);
    expect((await inviteLookup({ token: link.token })).status).toBe(200);
    await h.start("google", "/invite");
    await h.start("line", "/ring");
    const rows = (await env.DB.prepare("SELECT return_to FROM oauth_transactions").all<{ return_to: string }>()).results;
    expect(rows.map((r) => r.return_to).sort()).toEqual(["/invite", "/ring"]);
    for (const row of rows) {
      expect(row.return_to).not.toContain(link.token);
      expect(row.return_to).not.toContain(link.id);
    }
  });
});
