import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createHarness } from "../../test/identity-harness";
import { makeUsers, type User } from "../../test/users";
import { friendshipEstablishStatements } from "./infra/repository";

// 初めて友達ができた時刻（docs/specs/T-92-signup-src-first-friend.md「テスト計画」。Issue #346 の C2）

type Harness = Awaited<ReturnType<typeof createHarness>>;
let h: Harness;
let u: ReturnType<typeof makeUsers>;
beforeEach(async () => {
  h = await createHarness();
  u = makeUsers(h);
});

const firstFriendAt = async (user: User) =>
  (await env.DB.prepare("SELECT first_friend_at AS t FROM users WHERE id = ?").bind(user.id).first<{ t: number | null }>())?.t ?? null;

describe("初めて友達ができた時刻（C2）", () => {
  it("招待リンクで友達になると、2人ともその時刻が入る。登録しただけでは入らない", async () => {
    const a = await u.user("A");
    const b = await u.user("B");
    expect(await firstFriendAt(a)).toBeNull();
    const at = h.clock.now;
    await u.befriend(a, b);
    expect(await firstFriendAt(a)).toBe(at);
    expect(await firstFriendAt(b)).toBe(at);
  });

  it("2人めの友達・解除してもう一度友達になっても、初めの時刻は変わらない（人ごとに1回）", async () => {
    const a = await u.user("A");
    const b = await u.user("B");
    const c = await u.user("C");
    const t0 = h.clock.now;
    await u.befriend(a, b);
    await u.advance(60_000, a, b, c);
    await u.befriend(a, c);
    expect(await firstFriendAt(a)).toBe(t0);
    expect(await firstFriendAt(c)).toBe(t0 + 60_000);
    // 解除しても残る（一度成立すれば到達）
    expect((await u.call("DELETE", `/api/v1/friends/${b.id}`, { token: a.token })).status).toBe(204);
    expect(await firstFriendAt(a)).toBe(t0);
    expect(await firstFriendAt(b)).toBe(t0);
    await u.advance(60_000, a, b, c);
    await u.befriend(b, a);
    expect(await firstFriendAt(a)).toBe(t0);
    expect(await firstFriendAt(b)).toBe(t0);
  });

  it("共通の友達になる文（招待・グループ・誘いのリンク）：条件が通ったときだけ、まだの人にだけ入れる。両方向の行があるときだけ", async () => {
    const a = await u.user("A");
    const b = await u.user("B");
    const run = (guard: { sql: string; values: unknown[] }, now: number) =>
      env.DB.batch(friendshipEstablishStatements(env.DB, { viewerId: a.id, otherId: b.id, now, guard }));
    // 条件が通らない（グループの ring_connections がない・誘いのリンクを使い切れなかった）：何も入らない
    await run({ sql: "1 = 0", values: [] }, 1000);
    expect(await firstFriendAt(a)).toBeNull();
    // 条件が通る（グループ・誘いのリンクの EXISTS の条件と同じ形）
    await run({ sql: "EXISTS (SELECT 1 FROM users WHERE id = ?)", values: [a.id] }, 2000);
    expect(await firstFriendAt(a)).toBe(2000);
    expect(await firstFriendAt(b)).toBe(2000);
    // 同じ組でもう一度（再試行）：変わらない
    await run({ sql: "1 = 1", values: [] }, 3000);
    expect(await firstFriendAt(a)).toBe(2000);
  });

  it("退会すると、来た元と初めての時刻を消す（集計から除く）", async () => {
    const a = await u.user("A");
    const b = await u.user("B");
    await u.befriend(a, b);
    await env.DB.prepare("UPDATE users SET signup_src = 'x' WHERE id = ?").bind(a.id).run();
    const res = await u.call("POST", "/api/v1/me/withdrawal", { token: a.token, body: { confirm: "withdraw" }, cookie: `__Host-kh_rt=${a.refreshToken}` });
    expect([200, 202, 204]).toContain(res.status);
    const row = await env.DB.prepare("SELECT signup_src AS s, first_friend_at AS t, withdrawn_at AS w FROM users WHERE id = ?").bind(a.id).first<{ s: string | null; t: number | null; w: number | null }>();
    expect(row?.w).not.toBeNull();
    expect(row?.s).toBeNull();
    expect(row?.t).toBeNull();
  });
});
