import { env } from "cloudflare:workers";
import { directInviteSchema, broadcastSchema, notificationPageSchema } from "@kokohima/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cookieValue, createHarness, ORIGIN } from "../../test/identity-harness";
import { makeUsers, type User } from "../../test/users";
import { activeConnectionsOf, connectionsDueForSync } from "../calendar/infra/repository";
import { eventContent } from "../calendar/application/eventContent";
import { meetupForCalendar } from "../invitation/application/calendarFacing";
import { decideBroadcast } from "../invitation/infra/broadcastRepository";
import { handleJob } from "../jobs/consumer";
import { cleanupExpired } from "../jobs/dispatch";
import { createFromEvent } from "../notification/application/delivery";
import { WITHDRAWAL_BATCH } from "../invitation/application/withdrawal";
import { REAUTH_WINDOW_MS, retryIncompleteWithdrawals } from "./application/withdrawal";
import * as repo from "./infra/repository";
import { insertManualWithinLimits } from "../availability/infra/repository";
import type { OutboxType } from "../shared/outbox/types";

// 退会（docs/specs/T-16-withdrawal.md）。時計は 2026-10-10T00:00:00Z
// テストの間で DB は共有されるので、関係する ID だけを読む

let h: Awaited<ReturnType<typeof createHarness>>;
let u: ReturnType<typeof makeUsers>;

beforeEach(async () => {
  h = await createHarness();
  u = makeUsers(h);
});

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const T = (s: string, day = "11") => `2026-10-${day}T${s}:00.000Z`;

const withdraw = (who: User, body: unknown = { confirm: "withdraw" }, origin?: string | null) =>
  u.call("POST", "/api/v1/me/withdrawal", { token: who.token, body, origin, cookie: `__Host-kh_rt=${who.refreshToken}` });

const count = async (sql: string, ...binds: unknown[]) =>
  (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${sql}`).bind(...binds).first<{ n: number }>())?.n ?? 0;

const userRow = (id: string) =>
  env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first<{
    display_name: string | null;
    avatar_id: string | null;
    email: string | null;
    timezone: string;
    withdrawn_at: number | null;
    withdrawal_completed_at: number | null;
  }>();

/** outbox の行を consumer に直接渡す（Queue を通さない） */
async function deliver(type: OutboxType, id: string) {
  const { results } = await env.DB.prepare("SELECT id, payload FROM outbox WHERE type = ? AND payload LIKE ? ORDER BY created_at, rowid")
    .bind(type, `%${id}%`)
    .all<{ id: string; payload: string }>();
  for (const r of results) await handleJob(h.ctx, { kind: "outbox", id: r.id, type, payload: r.payload });
  return results.length;
}

const completeWithdrawalOf = (who: User) => deliver("UserWithdrew", who.id);

async function sendInvite(from: User, to: User, startsAt = T("11:00"), endsAt = T("13:00"), extra: Record<string, unknown> = {}) {
  const res = await u.call("POST", "/api/v1/direct-invites", {
    token: from.token,
    body: { recipientId: to.id, startsAt, endsAt, area: "渋谷", message: "ひとこと", ...extra },
  });
  expect(res.status).toBe(201);
  return directInviteSchema.parse(await res.json());
}

async function meetupOf(from: User, to: User, startsAt = T("11:00"), endsAt = T("13:00")) {
  const invite = await sendInvite(from, to, startsAt, endsAt);
  const res = await u.call("POST", `/api/v1/direct-invites/${invite.id}/responses`, { token: to.token, body: { response: "accept" } });
  expect(res.status).toBe(200);
  return directInviteSchema.parse(await res.json()).meetupId ?? "";
}

async function broadcastOf(owner: User, recipients: User[]) {
  const res = await u.call("POST", "/api/v1/broadcasts", {
    token: owner.token,
    body: { recipientIds: recipients.map((r) => r.id), startsAt: T("11:00"), endsAt: T("13:00"), area: "新宿", message: "募集のひとこと" },
  });
  expect(res.status).toBe(201);
  return broadcastSchema.parse(await res.json());
}

const respondTo = async (who: User, broadcastId: string) =>
  expect((await u.call("POST", `/api/v1/broadcasts/${broadcastId}/responses`, { token: who.token })).status).toBe(200);

const meetupStatus = async (id: string) =>
  (await env.DB.prepare("SELECT status FROM meetups WHERE id = ?").bind(id).first<{ status: string }>())?.status;

const inviteRow = (id: string) =>
  env.DB.prepare("SELECT status, expires_at, area, message, url FROM direct_invites WHERE id = ?")
    .bind(id)
    .first<{ status: string; expires_at: number; area: string | null; message: string | null; url: string | null }>();

/** カレンダーを連携する（T-59 からの連携。calendar_id は NULL）。受け取った更新用トークン */
async function connectCalendar(who: User) {
  const auth = await u.call("POST", "/api/v1/calendar/google/authorizations", { token: who.token });
  const url = new URL(((await auth.json()) as { authorizeUrl: string }).authorizeUrl);
  await h.request(`/api/v1/calendar/google/callback?${new URLSearchParams({ code: "auth-code", state: url.searchParams.get("state") ?? "" })}`, {
    headers: { Cookie: `__Host-kh_cal=${cookieValue(auth, "__Host-kh_cal") ?? ""}` },
  });
  expect(await count("calendar_connections WHERE user_id = ? AND status = 'active'", who.id)).toBe(1);
  return { refreshToken: `refresh-${h.google.state.refreshCounter}` };
}

/** 前に（T-59 より前に）作った「ここ暇」カレンダーを、連携に持たせる */
async function seedLegacy(who: User, meetupIds: string[] = []) {
  const calendarId = `cal-legacy-${who.id}`;
  h.google.seedLegacyCalendar(calendarId, meetupIds);
  await env.DB.prepare("UPDATE calendar_connections SET calendar_id = ?2 WHERE user_id = ?1").bind(who.id, calendarId).run();
  return calendarId;
}

const connectionRow = (who: User) =>
  env.DB.prepare("SELECT status, refresh_token_enc, calendar_id FROM calendar_connections WHERE user_id = ? AND provider = 'google'")
    .bind(who.id)
    .first<{ status: string; refresh_token_enc: string | null; calendar_id: string | null }>();

/** Google に届いた要求（経路） */
const googleCalls = (from: number) => h.google.state.requests.slice(from).map((r) => `${r.method} ${r.path}`);

describe("入口を止める段", () => {
  it("利用者の行を抜け殻にし、本人の行を消し、相手の行は残す。UserWithdrew を書き、Cookie を消す", async () => {
    const a = await u.user("あき");
    const b = await u.user("べに");
    const c = await u.user("ちか");
    await u.befriend(a, b);
    await u.befriend(b, c);
    await u.call("PATCH", `/api/v1/friends/${b.id}`, { token: a.token, body: { sharesMyAvailability: false } });
    await u.call("PATCH", `/api/v1/friends/${a.id}`, { token: b.token, body: { sharesMyAvailability: false } });
    expect((await u.call("POST", "/api/v1/availabilities", { token: a.token, body: { startsAt: T("10:00"), endsAt: T("12:00") } })).status).toBe(201);
    expect((await u.call("POST", "/api/v1/availabilities", { token: b.token, body: { startsAt: T("10:00"), endsAt: T("12:00") } })).status).toBe(201);
    expect((await u.call("POST", "/api/v1/recurrence-rules", { token: a.token, body: { weekday: 1, preset: "night" } })).status).toBe(201);
    expect((await u.call("PATCH", "/api/v1/me/notification-preferences", { token: a.token, body: { invites: false } })).status).toBe(200);
    expect((await u.call("POST", "/api/v1/invite-links", { token: a.token, body: {} })).status).toBe(201);
    const invite = await sendInvite(b, a);

    const res = await withdraw(a);
    expect(res.status).toBe(204);
    expect(cookieValue(res, "__Host-kh_rt")).toBe("");

    const row = await userRow(a.id);
    expect(row).toMatchObject({ display_name: null, avatar_id: null, email: null, timezone: "Asia/Tokyo", withdrawal_completed_at: null });
    expect(row?.withdrawn_at).toBe(h.clock.now);
    for (const [table, column] of [
      ["sessions", "user_id"],
      ["user_identities", "user_id"],
      ["invite_links", "owner_id"],
      ["availabilities", "user_id"],
      ["recurrence_rules", "user_id"],
      ["notification_preferences", "user_id"],
      ["notifications", "user_id"],
    ] as const) {
      expect(await count(`${table} WHERE ${column} = ?`, a.id), table).toBe(0);
    }
    expect(await count("friendships WHERE user_id = ?1 OR friend_id = ?1", a.id)).toBe(0);
    expect(await count("sharing_policies WHERE owner_id = ?1 OR target_id = ?1", a.id)).toBe(0);
    expect(await count("outbox WHERE type = 'SessionStarted' AND json_extract(payload, '$.userId') = ?", a.id)).toBe(0);
    expect(await count("outbox WHERE type = 'UserWithdrew' AND json_extract(payload, '$.userId') = ?", a.id)).toBe(1);
    // 他人の行は残る
    expect(await count("friendships WHERE user_id = ? AND friend_id = ?", b.id, c.id)).toBe(1);
    expect(await count("availabilities WHERE user_id = ?", b.id)).toBe(1);
    expect(await count("sessions WHERE user_id = ?", b.id)).toBe(1);
    expect(await count("outbox WHERE type = 'SessionStarted' AND json_extract(payload, '$.userId') = ?", b.id)).toBe(1);
    expect(await count("direct_invites WHERE id = ?", invite.id)).toBe(1);
  });

  it("2回目はセッションがないので401で、何も変わらない", async () => {
    const a = await u.user();
    expect((await withdraw(a)).status).toBe(204);
    const before = await userRow(a.id);
    h.clock.now += MIN;
    expect((await withdraw(a)).status).toBe(401);
    expect(await userRow(a.id)).toEqual(before);
    expect(await count("outbox WHERE type = 'UserWithdrew' AND json_extract(payload, '$.userId') = ?", a.id)).toBe(1);
  });

  it("ログインから10分を過ぎたら403 reauth_required で、何も変えない。ちょうど10分なら退会できる", async () => {
    const a = await u.user();
    await u.advance(REAUTH_WINDOW_MS + 1, a);
    const res = await withdraw(a);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code: string }).code).toBe("reauth_required");
    expect((await userRow(a.id))?.withdrawn_at).toBeNull();
    expect((await u.call("GET", "/api/v1/me", { token: a.token })).status).toBe(200);

    const b = await u.user();
    await u.advance(REAUTH_WINDOW_MS, b);
    expect((await withdraw(b)).status).toBe(204);
  });

  it("確認の値がない・違うと400、同じオリジンでないと401、未認証は401。どれも何も変えない", async () => {
    const a = await u.user();
    expect((await withdraw(a, {})).status).toBe(400);
    expect((await withdraw(a, { confirm: "yes" })).status).toBe(400);
    expect((await withdraw(a, { confirm: "withdraw", userId: a.id })).status).toBe(400);
    expect((await withdraw(a, null)).status).toBe(400);
    expect((await withdraw(a, { confirm: "withdraw" }, "https://evil.test")).status).toBe(401);
    expect((await withdraw(a, { confirm: "withdraw" }, null)).status).toBe(401);
    expect((await u.call("POST", "/api/v1/me/withdrawal", { body: { confirm: "withdraw" } })).status).toBe(401);
    expect((await userRow(a.id))?.withdrawn_at).toBeNull();
  });

  it("他人の ID を渡す口がなく、退会するのは閲覧者本人だけ", async () => {
    const a = await u.user();
    const b = await u.user();
    await u.befriend(a, b);
    // 本文の ID は受けない（strict）。パスにも ID がない
    expect((await withdraw(a, { confirm: "withdraw", userId: b.id })).status).toBe(400);
    expect((await u.call("POST", `/api/v1/me/withdrawal/${b.id}`, { token: a.token, body: { confirm: "withdraw" } })).status).toBe(404);
    expect((await withdraw(a)).status).toBe(204);
    expect((await userRow(b.id))?.withdrawn_at).toBeNull();
    expect((await u.call("GET", "/api/v1/me", { token: b.token })).status).toBe(200);
  });

  it("ログに ID・メール・名前を出さない", async () => {
    const info = vi.spyOn(console, "info");
    const a = await u.user("ひみつの名前");
    await withdraw(a);
    const lines = info.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("user_withdrew"));
    expect(lines).toEqual([JSON.stringify({ event: "user_withdrew" })]);
    info.mockRestore();
  });
});

describe("退会のあと", () => {
  it("残っているアクセストークンでは書き込めず、更新用トークンも使えない。GET /me も401（T-48「4.」）", async () => {
    const a = await u.user();
    const b = await u.user();
    await u.befriend(a, b);
    const meetupId = await meetupOf(b, a);
    await withdraw(a);
    const writes: [string, string, unknown?][] = [
      ["PATCH", "/api/v1/me", { displayName: "x" }],
      ["PUT", "/api/v1/me/presets", { day: { start: "10:00", end: "17:00" }, evening: { start: "17:00", end: "21:00" }, night: { start: "21:00", end: "24:00" } }],
      ["POST", "/api/v1/availabilities", { startsAt: T("10:00"), endsAt: T("12:00") }],
      ["POST", "/api/v1/recurrence-rules", { weekday: 1, preset: "night" }],
      ["POST", "/api/v1/direct-invites", { recipientId: b.id, startsAt: T("15:00"), endsAt: T("16:00") }],
      ["POST", `/api/v1/meetups/${meetupId}/cancel`],
      ["POST", `/api/v1/meetups/${meetupId}/ics-links`],
      ["POST", "/api/v1/invite-links", {}],
      ["POST", `/api/v1/invite-links/${crypto.randomUUID()}/revoke`],
      ["DELETE", `/api/v1/friends/${b.id}`],
      ["PATCH", `/api/v1/friends/${b.id}`, { sharesMyAvailability: true }],
      ["POST", "/api/v1/notifications/read", { upTo: new Date(h.clock.now).toISOString() }],
      ["PATCH", "/api/v1/me/notification-preferences", { invites: true }],
      ["DELETE", "/api/v1/push/subscriptions", { endpoint: "https://fcm.googleapis.com/fcm/send/x" }],
      ["POST", "/api/v1/calendar/google/authorizations"],
      ["PUT", "/api/v1/me/avatar", {}],
      ["DELETE", "/api/v1/me/avatar"],
    ];
    for (const [method, path, body] of writes) {
      expect((await u.call(method, path, { token: a.token, body })).status, `${method} ${path}`).toBe(401);
    }
    expect((await h.refresh(a.refreshToken)).status).toBe(401);
    expect((await u.call("GET", "/api/v1/me", { token: a.token })).status).toBe(401);
    expect(await count("presets WHERE user_id = ?", a.id)).toBe(0);
    expect(await meetupStatus(meetupId)).toBe("confirmed");
  });

  it("同じ Google でログインし直すと、新しい利用者になる", async () => {
    const sub = `sub-${crypto.randomUUID()}`;
    const first = await h.login("google", sub);
    const before = (await (await u.call("GET", "/api/v1/me", { token: first.accessToken })).json()) as { id: string };
    expect(
      (await u.call("POST", "/api/v1/me/withdrawal", { token: first.accessToken, body: { confirm: "withdraw" } })).status,
    ).toBe(204);
    const again = await h.login("google", sub);
    const after = (await (await u.call("GET", "/api/v1/me", { token: again.accessToken })).json()) as { id: string };
    expect(after.id).not.toBe(before.id);
  });

  it("退会と同時に進んでいたログインの完了・カレンダーの連携・書き込みは、行を作り直さない", async () => {
    const sub = `sub-${crypto.randomUUID()}`;
    const first = await h.login("google", sub);
    const me = (await (await u.call("GET", "/api/v1/me", { token: first.accessToken })).json()) as { id: string };
    // ログインの途中（コールバックまで）
    const s = await h.start("google");
    h.respondWithIdToken((p) => h.signIdToken(p, { sub, nonce: s.nonce }));
    const cb = await h.callback("google", { code: "auth-code", state: s.state }, s.binding);
    const loginCode = new URL(cb.headers.get("Location") ?? "", ORIGIN).hash.replace("#code=", "");
    // カレンダーの連携の途中
    const auth = await u.call("POST", "/api/v1/calendar/google/authorizations", { token: first.accessToken });
    const state = new URL(((await auth.json()) as { authorizeUrl: string }).authorizeUrl).searchParams.get("state") ?? "";
    const calBinding = cookieValue(auth, "__Host-kh_cal") ?? "";

    expect((await u.call("POST", "/api/v1/me/withdrawal", { token: first.accessToken, body: { confirm: "withdraw" } })).status).toBe(204);

    expect((await h.complete(decodeURIComponent(loginCode), s.binding)).status).toBe(401);
    // 連携の途中の state は退会で消えているので、callback は失敗になる
    const cal = await h.request(`/api/v1/calendar/google/callback?${new URLSearchParams({ code: "auth-code", state })}`, {
      headers: { Cookie: `__Host-kh_cal=${calBinding}` },
    });
    expect(cal.headers.get("Location")).toBe("https://app.test/settings/calendar?calendar=failed");
    expect(await count("calendar_connections WHERE user_id = ?", me.id)).toBe(0);
    expect(await count("sessions WHERE user_id = ?", me.id)).toBe(0);
    // アクセストークンの確認をすり抜けた要求があっても、リポジトリの条件で書かない
    await repo.updateDisplayName(repo.db(env.DB), me.id, "作り直し", h.clock.now);
    expect((await userRow(me.id))?.display_name).toBeNull();
    const added = await insertManualWithinLimits(
      env.DB,
      { id: crypto.randomUUID(), userId: me.id, startsAt: Date.parse(T("10:00")), endsAt: Date.parse(T("12:00")), label: null, now: h.clock.now },
      100,
    );
    expect(added).toBe(false);
    expect(await count("availabilities WHERE user_id = ?", me.id)).toBe(0);
    const created = await repo.createSessionRows(repo.db(env.DB), {
      sessionId: crypto.randomUUID(),
      userId: me.id,
      tokenHash: "x",
      tokenExpiresAt: h.clock.now + HOUR,
      sessionExpiresAt: h.clock.now + HOUR,
      provider: "google",
      event: { userId: me.id },
      now: h.clock.now,
    });
    expect(created).toBe(false);
    expect(await count("sessions WHERE user_id = ?", me.id)).toBe(0);
  });
});

describe("退会と同時のカレンダーの連携", () => {
  it("callback が state を取り出したあとに退会が入ると、保存せずに失敗し、受け取った許可を revoke する", async () => {
    const a = await u.user();
    const auth = await u.call("POST", "/api/v1/calendar/google/authorizations", { token: a.token });
    const state = new URL(((await auth.json()) as { authorizeUrl: string }).authorizeUrl).searchParams.get("state") ?? "";
    const binding = cookieValue(auth, "__Host-kh_cal") ?? "";
    // 競合の再現：state の行は残したまま、退会の印だけが先に立った状態
    await env.DB.prepare("UPDATE users SET withdrawn_at = ? WHERE id = ?").bind(h.clock.now, a.id).run();
    const revokedBefore = h.google.state.revoked.size;
    const res = await h.request(`/api/v1/calendar/google/callback?${new URLSearchParams({ code: "auth-code", state })}`, {
      headers: { Cookie: `__Host-kh_cal=${binding}` },
    });
    expect(res.headers.get("Location")).toBe("https://app.test/settings/calendar?calendar=failed");
    expect(h.google.state.revoked.size).toBe(revokedBefore + 1);
    expect(await count("calendar_connections WHERE user_id = ?", a.id)).toBe(0);
    expect(await count("outbox WHERE type = 'CalendarConnected' AND json_extract(payload, '$.userId') = ?", a.id)).toBe(0);
  });
});

describe("後始末の段", () => {
  it("カレンダー：「ここ暇」カレンダーを消し、revoke し、連携の行を消す", async () => {
    const a = await u.user();
    const b = await u.user();
    const { refreshToken } = await connectCalendar(a);
    await u.befriend(a, b);
    const meetupId = await meetupOf(b, a);
    const calendarId = await seedLegacy(a, [meetupId]);
    await withdraw(a);
    await completeWithdrawalOf(a);
    expect(h.google.state.calendars.has(calendarId)).toBe(false);
    expect(h.google.state.revoked.has(refreshToken)).toBe(true);
    expect(await count("calendar_connections WHERE user_id = ?", a.id)).toBe(0);
    expect((await userRow(a.id))?.withdrawal_completed_at).toBe(h.clock.now);
  });

  it("これからの個別の予定は cancelled と MeetupCancelled。相手に退会したユーザーとして知らせる。開始後の予定は触らない", async () => {
    const a = await u.user();
    const b = await u.user("べに");
    await u.befriend(a, b);
    const upcoming = await meetupOf(b, a, T("11:00"), T("13:00"));
    const started = await meetupOf(a, b, T("00:30", "10"), T("02:00", "10"));
    h.clock.now = Date.parse(T("01:00", "10"));
    await u.advance(0, a, b);
    await reloginAs(a);
    await withdraw(a);
    await completeWithdrawalOf(a);
    expect(await meetupStatus(upcoming)).toBe("cancelled");
    expect(await meetupStatus(started)).toBe("confirmed");
    expect(await deliver("MeetupCancelled", upcoming)).toBe(1);
    const page = notificationPageSchema.parse(await (await u.call("GET", "/api/v1/notifications", { token: b.token })).json());
    expect(page.items.filter((n) => n.kind === "meetup_cancelled" && n.subjectId === upcoming)).toHaveLength(1);
    // 退会した人あてのお知らせは作らない
    expect(await count("notifications WHERE user_id = ?", a.id)).toBe(0);
  });

  it("募集の予定：退会した人だけが抜けて MeetupLeft。募集者が退会したときは予定ごと MeetupCancelled", async () => {
    const owner = await u.user();
    const x = await u.user();
    const y = await u.user();
    await u.befriend(owner, x);
    await u.befriend(owner, y);
    const bc = await broadcastOf(owner, [x, y]);
    await respondTo(x, bc.id);
    await respondTo(y, bc.id);
    const decided = broadcastSchema.parse(await (await u.call("POST", `/api/v1/broadcasts/${bc.id}/decide`, { token: owner.token })).json());
    const meetupId = decided.meetupId ?? "";
    await withdraw(x);
    await completeWithdrawalOf(x);
    expect(await meetupStatus(meetupId)).toBe("confirmed");
    expect(await count("outbox WHERE type = 'MeetupLeft' AND json_extract(payload, '$.meetupId') = ?", meetupId)).toBe(1);
    await withdraw(owner);
    await completeWithdrawalOf(owner);
    expect(await meetupStatus(meetupId)).toBe("cancelled");
    expect(await count("outbox WHERE type = 'MeetupCancelled' AND json_extract(payload, '$.meetupId') = ?", meetupId)).toBe(1);
  });

  it("返事待ち：受けた pending は declined、送った pending は期限切れ、受信者として返した counter_proposed は触らない、open の募集は締め切り。期限を過ぎた誘いは触らない", async () => {
    const a = await u.user();
    const b = await u.user();
    const c = await u.user();
    await u.befriend(a, b);
    await u.befriend(a, c);
    const received = await sendInvite(b, a, T("11:00"), T("12:00"));
    const sent = await sendInvite(a, b, T("13:00"), T("14:00"));
    const old = await sendInvite(a, c, T("15:00"), T("16:00"), { expiresIn: "1h" });
    const countered = await sendInvite(c, a, T("17:00"), T("18:00"));
    await u.call("POST", `/api/v1/direct-invites/${countered.id}/responses`, {
      token: a.token,
      body: { response: "counter", startsAt: T("19:00"), endsAt: T("20:00") },
    });
    const bc = await broadcastOf(a, [b, c]);
    h.clock.now += 2 * HOUR;
    await u.advance(0, a, b, c);
    await reloginAs(a);
    const oldExpiry = (await inviteRow(old.id))?.expires_at;

    await withdraw(a);
    await completeWithdrawalOf(a);
    expect((await inviteRow(received.id))?.status).toBe("declined");
    expect(await count("outbox WHERE type = 'DirectInviteDeclined' AND json_extract(payload, '$.inviteId') = ?", received.id)).toBe(1);
    expect(await inviteRow(sent.id)).toMatchObject({ status: "pending", expires_at: h.clock.now });
    // 退会した人が受信者の counter_proposed は触らない（送信者に「見送りました」と出さない）
    expect((await inviteRow(countered.id))?.status).toBe("counter_proposed");
    expect((await u.call("POST", `/api/v1/direct-invites/${countered.id}/decide`, { token: c.token, body: { decision: "accept" } })).status).toBe(409);
    expect((await inviteRow(old.id))?.expires_at).toBe(oldExpiry);
    // 相手には期限切れ・締め切りに見える
    const seen = directInviteSchema.parse(await (await u.call("GET", `/api/v1/direct-invites/${sent.id}`, { token: b.token })).json());
    expect(seen.status).toBe("expired");
    expect(seen.counterpart).toEqual({ id: a.id, displayName: null, avatarUrl: null, withdrawn: true });
    const closed = broadcastSchema.parse(await (await u.call("GET", `/api/v1/broadcasts/${bc.id}`, { token: b.token })).json());
    expect(closed.status).toBe("closed");
    // 通知は受けた pending の「今回は難しい」だけ。お知らせの相手は withdrawn: true
    expect(await count("outbox WHERE type = 'DirectInviteDeclined' AND json_extract(payload, '$.actorId') = ?", a.id)).toBe(1);
    await deliver("DirectInviteDeclined", received.id);
    const page = notificationPageSchema.parse(await (await u.call("GET", "/api/v1/notifications", { token: b.token })).json());
    const declined = page.items.find((n) => n.kind === "invite_declined" && n.subjectId === received.id);
    expect(declined?.actor).toEqual({ id: a.id, displayName: null, avatarUrl: null, withdrawn: true });
  });

  it("書いた内容：送った誘い・作った募集の area・message・url を消し、リンクの参照も消す。相手が書いた内容は残る", async () => {
    const a = await u.user();
    const b = await u.user();
    const c = await u.user();
    await u.befriend(a, b);
    await u.befriend(a, c);
    const mine = await sendInvite(a, b, T("11:00"), T("12:00"), { url: "https://ogp.example/page" });
    const theirs = await sendInvite(b, a, T("13:00"), T("14:00"));
    const bc = await broadcastOf(a, [b, c]);
    const previewId = crypto.randomUUID();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO link_previews (id, url_hash, status, claimed_at, fetched_at) VALUES (?1, ?2, 'ok', ?3, ?3)").bind(
        previewId,
        crypto.randomUUID(),
        h.clock.now,
      ),
      env.DB.prepare("INSERT INTO link_preview_refs (id, direct_invite_id, preview_id, created_at) VALUES (?1, ?2, ?3, ?4)").bind(
        crypto.randomUUID(),
        mine.id,
        previewId,
        h.clock.now,
      ),
    ]);
    expect(await count("link_preview_refs WHERE direct_invite_id = ?", mine.id)).toBe(1);

    await withdraw(a);
    await completeWithdrawalOf(a);
    expect(await inviteRow(mine.id)).toMatchObject({ area: null, message: null, url: null });
    expect(await inviteRow(theirs.id)).toMatchObject({ area: "渋谷", message: "ひとこと" });
    const b2 = await env.DB.prepare("SELECT area, message, url FROM broadcasts WHERE id = ?").bind(bc.id).first();
    expect(b2).toEqual({ area: null, message: null, url: null });
    expect(await count("link_preview_refs WHERE direct_invite_id = ?", mine.id)).toBe(0);
    // 消したあとに LinkAttached が処理されても参照を作らない
    await deliver("LinkAttached", mine.id);
    expect(await count("link_preview_refs WHERE direct_invite_id = ?", mine.id)).toBe(0);
  });

  it("上限を超える件数は、投げて再試行で続きを進める", async () => {
    const a = await u.user();
    const b = await u.user();
    await u.befriend(a, b);
    const n = WITHDRAWAL_BATCH + 5;
    const stmts = Array.from({ length: n }, (_, i) =>
      env.DB.prepare(
        `INSERT INTO direct_invites (id, sender_id, recipient_id, kind, starts_at, ends_at, status, expires_at, created_at)
         VALUES (?1, ?2, ?3, 'time', ?4, ?5, 'pending', ?6, ?7)`,
      ).bind(crypto.randomUUID(), b.id, a.id, Date.parse(T("11:00")) + i * HOUR, Date.parse(T("11:30")) + i * HOUR, Date.parse(T("10:00")), h.clock.now),
    );
    await env.DB.batch(stmts);
    await withdraw(a);
    const row = await env.DB.prepare("SELECT id, payload FROM outbox WHERE type = 'UserWithdrew' AND json_extract(payload, '$.userId') = ?").bind(a.id).first<{ id: string; payload: string }>();
    const job = { kind: "outbox" as const, id: row?.id ?? "", type: "UserWithdrew" as const, payload: row?.payload ?? "" };
    await expect(handleJob(h.ctx, job)).rejects.toThrow();
    expect((await userRow(a.id))?.withdrawal_completed_at).toBeNull();
    await handleJob(h.ctx, job);
    expect(await count("direct_invites WHERE recipient_id = ? AND status = 'pending'", a.id)).toBe(0);
    expect((await userRow(a.id))?.withdrawal_completed_at).not.toBeNull();
  });

  it("毎分の掃除が、1時間を過ぎて終わっていない後始末を呼び直す", async () => {
    const a = await u.user();
    await withdraw(a);
    // DB はテストの間で共有されるので、ほかのテストで退会した人の後始末は終わったことにしておく
    await env.DB.prepare("UPDATE users SET withdrawal_completed_at = 0 WHERE withdrawn_at IS NOT NULL AND withdrawal_completed_at IS NULL AND id != ?")
      .bind(a.id)
      .run();
    h.clock.now += 30 * MIN;
    await cleanupExpired(h.ctx);
    expect((await userRow(a.id))?.withdrawal_completed_at).toBeNull();
    h.clock.now += 31 * MIN;
    await cleanupExpired(h.ctx);
    expect((await userRow(a.id))?.withdrawal_completed_at).toBe(h.clock.now);
  });
});

describe("相手から見た退会した人", () => {
  it("友達の一覧から消え、誘いは送れない。履歴の相手は withdrawn: true（列に名前が残っていても null）", async () => {
    const a = await u.user("あき");
    const b = await u.user();
    await u.befriend(a, b);
    const invite = await sendInvite(b, a);
    await withdraw(a);
    await env.DB.prepare("UPDATE users SET display_name = '残った名前' WHERE id = ?").bind(a.id).run();
    const friends = (await (await u.call("GET", "/api/v1/friends", { token: b.token })).json()) as { items: { id: string }[] };
    expect(friends.items.map((f) => f.id)).not.toContain(a.id);
    expect((await u.call("GET", `/api/v1/friends/${a.id}`, { token: b.token })).status).toBe(404);
    expect(
      (await u.call("POST", "/api/v1/direct-invites", { token: b.token, body: { recipientId: a.id, startsAt: T("15:00"), endsAt: T("16:00") } })).status,
    ).toBe(404);
    const seen = directInviteSchema.parse(await (await u.call("GET", `/api/v1/direct-invites/${invite.id}`, { token: b.token })).json());
    expect(seen.counterpart).toEqual({ id: a.id, displayName: null, avatarUrl: null, withdrawn: true });
  });

  it("退会のあと、相手の「行く」「この時間で決める」は409で予定ができない", async () => {
    const a = await u.user();
    const b = await u.user();
    await u.befriend(a, b);
    const toB = await sendInvite(a, b, T("11:00"), T("12:00"));
    const toA = await sendInvite(b, a, T("13:00"), T("14:00"));
    await u.call("POST", `/api/v1/direct-invites/${toA.id}/responses`, {
      token: a.token,
      body: { response: "counter", startsAt: T("15:00"), endsAt: T("16:00") },
    });
    await withdraw(a);
    // 後始末の前（同時の操作）
    expect((await u.call("POST", `/api/v1/direct-invites/${toB.id}/responses`, { token: b.token, body: { response: "accept" } })).status).toBe(409);
    expect((await u.call("POST", `/api/v1/direct-invites/${toA.id}/decide`, { token: b.token, body: { decision: "accept" } })).status).toBe(409);
    expect(await count("meetups WHERE direct_invite_id IN (?, ?)", toB.id, toA.id)).toBe(0);
  });

  it("募集の「決める」：退会した人を参加者にしない。応じたのが退会した人だけなら409。応じた人数は変わらない", async () => {
    const owner = await u.user();
    const x = await u.user();
    const y = await u.user();
    await u.befriend(owner, x);
    await u.befriend(owner, y);
    const both = await broadcastOf(owner, [x, y]);
    await respondTo(x, both.id);
    await respondTo(y, both.id);
    const only = await broadcastOf(owner, [x, y]);
    await respondTo(x, only.id);
    const before = broadcastSchema.parse(await (await u.call("GET", `/api/v1/broadcasts/${both.id}`, { token: owner.token })).json());
    await withdraw(x);
    const after = broadcastSchema.parse(await (await u.call("GET", `/api/v1/broadcasts/${both.id}`, { token: owner.token })).json());
    expect(after.responseCount).toBe(before.responseCount);
    expect((await u.call("POST", `/api/v1/broadcasts/${only.id}/decide`, { token: owner.token })).status).toBe(409);
    const decided = await u.call("POST", `/api/v1/broadcasts/${both.id}/decide`, { token: owner.token });
    expect(decided.status).toBe(200);
    const meetupId = broadcastSchema.parse(await decided.json()).meetupId ?? "";
    const { results } = await env.DB.prepare("SELECT user_id FROM meetup_participants WHERE meetup_id = ?").bind(meetupId).all<{ user_id: string }>();
    expect(results.map((r) => r.user_id).sort()).toEqual([owner.id, y.id].sort());
  });

  it("退会した人あてのお知らせを作らず、定期の確認は退会した人の連携を扱わない", async () => {
    const a = await u.user();
    const b = await u.user();
    await env.DB.prepare(
      "INSERT INTO calendar_connections (user_id, provider, status, refresh_token_enc, connected_at, updated_at) VALUES (?1, 'google', 'active', 'x', ?2, ?2)",
    ).bind(a.id, h.clock.now).run();
    await withdraw(a);
    await createFromEvent(h.ctx, {
      id: crypto.randomUUID(),
      type: "FriendshipEstablished",
      payload: { userId: a.id, friendId: b.id, occurredAt: new Date(h.clock.now).toISOString() },
      outboxCreatedAt: h.clock.now,
    });
    expect(await count("notifications WHERE user_id = ?", a.id)).toBe(0);
    const due = await connectionsDueForSync(env.DB, h.clock.now + HOUR, 0, 1000);
    expect(due.map((d) => d.user_id)).not.toContain(a.id);
  });
});

/** 直前のログインをやり直す（同じ利用者のまま新しいセッション）。テスト用に、セッションの作成時刻を今にする */
async function reloginAs(who: User) {
  await env.DB.prepare("UPDATE sessions SET created_at = ?2 WHERE user_id = ?1").bind(who.id, h.clock.now).run();
  return who;
}

describe("レビューで足した確認", () => {
  it("入口を止める段：本人のほかの表・本人の outbox の型も消え、相手の予定・参加者・宛先・相手あてのお知らせは残る", async () => {
    const a = await u.user();
    const b = await u.user();
    const c = await u.user();
    await u.befriend(a, b);
    await u.befriend(a, c);
    await u.befriend(b, c);
    // 本人あてのお知らせ（友達追加）と、相手あてのお知らせ
    await deliver("FriendshipEstablished", a.id);
    expect(await count("notifications WHERE user_id = ?", a.id)).toBeGreaterThan(0);
    const othersNotifications = await count("notifications WHERE user_id IN (?, ?)", b.id, c.id);
    expect(othersNotifications).toBeGreaterThan(0);
    // 本人の表
    const presets = { day: { start: "10:00", end: "17:00" }, evening: { start: "17:00", end: "21:00" }, night: { start: "21:00", end: "24:00" } };
    expect((await u.call("PUT", "/api/v1/me/presets", { token: a.token, body: presets })).status).toBe(200);
    expect(
      (await u.call("POST", "/api/v1/availabilities", { token: a.token, body: { startsAt: T("10:00"), endsAt: T("12:00") }, headers: { "Idempotency-Key": crypto.randomUUID() } })).status,
    ).toBe(201);
    const meetupId = await meetupOf(b, a);
    expect((await u.call("POST", `/api/v1/meetups/${meetupId}/ics-links`, { token: a.token })).status).toBe(200);
    expect((await u.call("POST", "/api/v1/calendar/google/authorizations", { token: a.token })).status).toBe(200);
    const bc = await broadcastOf(b, [a, c]);
    const sessionId = (await env.DB.prepare("SELECT id FROM sessions WHERE user_id = ?").bind(a.id).first<{ id: string }>())?.id;
    await env.DB.batch([
      env.DB.prepare("INSERT INTO push_subscriptions (id, user_id, session_id, endpoint_hash, endpoint_enc, created_at) VALUES (?1, ?2, ?3, ?4, 'x', ?5)").bind(
        crypto.randomUUID(),
        a.id,
        sessionId,
        crypto.randomUUID(),
        h.clock.now,
      ),
      env.DB.prepare("INSERT INTO notification_daily_counts (user_id, day, channel, count) VALUES (?1, '2026-10-10', 'push', 1)").bind(a.id),
      env.DB.prepare("INSERT INTO login_codes (code_hash, user_id, provider, binding_hash, return_to, expires_at) VALUES (?1, ?2, 'google', 'b', '/', ?3)").bind(
        crypto.randomUUID(),
        a.id,
        h.clock.now + HOUR,
      ),
      env.DB.prepare("INSERT INTO outbox (id, type, payload, created_at) VALUES (?1, 'CalendarConnected', ?2, ?3)").bind(crypto.randomUUID(), JSON.stringify({ userId: a.id }), h.clock.now),
      env.DB.prepare("INSERT INTO outbox (id, type, payload, created_at) VALUES (?1, 'AvailabilityCancelledByCalendar', ?2, ?3)").bind(crypto.randomUUID(), JSON.stringify({ userId: a.id }), h.clock.now),
    ]);

    expect((await withdraw(a)).status).toBe(204);
    for (const table of ["presets", "push_subscriptions", "notification_daily_counts", "idempotency_keys", "ics_tokens", "calendar_oauth_states", "login_codes", "notifications"]) {
      expect(await count(`${table} WHERE user_id = ?`, a.id), table).toBe(0);
    }
    expect(await count("outbox WHERE type IN ('CalendarConnected', 'AvailabilityCancelledByCalendar') AND json_extract(payload, '$.userId') = ?", a.id)).toBe(0);
    // 相手の行
    expect(await count("meetups WHERE id = ?", meetupId)).toBe(1);
    expect(await count("meetup_participants WHERE meetup_id = ?", meetupId)).toBe(2);
    expect(await count("broadcast_recipients WHERE broadcast_id = ?", bc.id)).toBe(2);
    expect(await count("notifications WHERE user_id IN (?, ?)", b.id, c.id)).toBe(othersNotifications);
  });

  it("ログインし直しは同じ方法で求める（403 の本文の reauthProvider）", async () => {
    for (const provider of ["google", "apple"] as const) {
      const r = await h.login(provider, `sub-${crypto.randomUUID()}`);
      h.clock.now += REAUTH_WINDOW_MS + 1;
      const refreshed = await h.refresh(r.refreshToken);
      const token = ((await refreshed.json()) as { accessToken: string }).accessToken;
      const res = await u.call("POST", "/api/v1/me/withdrawal", { token, body: { confirm: "withdraw" } });
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ code: "reauth_required", reauthProvider: provider });
    }
  });

  it("これからの予定：開始ちょうど・すでに抜けた予定は触らない。残りが1人以下になる募集の予定は予定ごと取り消す", async () => {
    const owner = await u.user();
    const x = await u.user();
    const y = await u.user();
    await u.befriend(owner, x);
    await u.befriend(owner, y);
    // owner と x だけの募集の予定（x が退会すると残りは1人）
    const pair = await broadcastOf(owner, [x, y]);
    await respondTo(x, pair.id);
    const pairMeetup = broadcastSchema.parse(await (await u.call("POST", `/api/v1/broadcasts/${pair.id}/decide`, { token: owner.token })).json()).meetupId ?? "";
    // 開始ちょうどになる予定
    const atStart = await meetupOf(owner, x, T("00:30", "10"), T("01:30", "10"));
    // x がすでに抜けた予定（3人）
    const trio = await broadcastOf(owner, [x, y]);
    await respondTo(x, trio.id);
    await respondTo(y, trio.id);
    const trioMeetup = broadcastSchema.parse(await (await u.call("POST", `/api/v1/broadcasts/${trio.id}/decide`, { token: owner.token })).json()).meetupId ?? "";
    expect((await u.call("POST", `/api/v1/meetups/${trioMeetup}/cancel`, { token: x.token })).status).toBe(200);
    const leftBefore = await count("outbox WHERE type = 'MeetupLeft' AND json_extract(payload, '$.meetupId') = ?", trioMeetup);

    h.clock.now = Date.parse(T("00:30", "10"));
    await u.advance(0, x);
    await reloginAs(x);
    await withdraw(x);
    await completeWithdrawalOf(x);
    expect(await meetupStatus(pairMeetup)).toBe("cancelled");
    expect(await meetupStatus(atStart)).toBe("confirmed");
    expect(await meetupStatus(trioMeetup)).toBe("confirmed");
    expect(await count("outbox WHERE type = 'MeetupLeft' AND json_extract(payload, '$.meetupId') = ?", trioMeetup)).toBe(leftBefore);
  });

  it("counter_proposed：退会した人が送信者でも skipped で通知なし。代わりの時間の開始を過ぎたものは触らない", async () => {
    const a = await u.user();
    const b = await u.user();
    await u.befriend(a, b);
    const live = await sendInvite(a, b, T("11:00"), T("12:00"));
    await u.call("POST", `/api/v1/direct-invites/${live.id}/responses`, { token: b.token, body: { response: "counter", startsAt: T("15:00"), endsAt: T("16:00") } });
    const past = await sendInvite(a, b, T("13:00"), T("14:00"));
    await u.call("POST", `/api/v1/direct-invites/${past.id}/responses`, { token: b.token, body: { response: "counter", startsAt: T("00:30", "10"), endsAt: T("01:00", "10") } });
    h.clock.now = Date.parse(T("00:45", "10"));
    await u.advance(0, a, b);
    await reloginAs(a);
    await withdraw(a);
    await completeWithdrawalOf(a);
    expect((await inviteRow(live.id))?.status).toBe("skipped");
    expect((await inviteRow(past.id))?.status).toBe("counter_proposed");
    expect(await count("outbox WHERE type = 'DirectInviteSkipped' AND json_extract(payload, '$.inviteId') IN (?, ?)", live.id, past.id)).toBe(0);
    const seen = directInviteSchema.parse(await (await u.call("GET", `/api/v1/direct-invites/${past.id}`, { token: b.token })).json());
    expect(seen.status).toBe("expired");
  });

  it("退会のあと、残りの書き込みの経路もどれも401", async () => {
    const a = await u.user();
    const b = await u.user();
    const c = await u.user();
    await u.befriend(a, b);
    await u.befriend(b, c);
    const toA = await sendInvite(b, a);
    const bc = await broadcastOf(b, [a, c]);
    const mine = await broadcastOf(b, [a, c]);
    await withdraw(a);
    const id = crypto.randomUUID();
    const writes: [string, string, unknown?][] = [
      ["POST", `/api/v1/direct-invites/${toA.id}/responses`, { response: "accept" }],
      ["POST", `/api/v1/direct-invites/${toA.id}/decide`, { decision: "accept" }],
      ["POST", "/api/v1/broadcasts", { recipientIds: [b.id, c.id], startsAt: T("11:00"), endsAt: T("13:00") }],
      ["POST", `/api/v1/broadcasts/${bc.id}/responses`],
      ["DELETE", `/api/v1/broadcasts/${bc.id}/responses/me`],
      ["POST", `/api/v1/broadcasts/${mine.id}/decide`],
      ["DELETE", `/api/v1/availabilities/${id}`],
      ["DELETE", `/api/v1/recurrence-rules/${id}`],
      ["POST", `/api/v1/recurrence-rules/${id}/exceptions`, { date: "2026-10-12" }],
      ["DELETE", `/api/v1/recurrence-rules/${id}/exceptions/2026-10-12`],
      ["DELETE", "/api/v1/calendar/connections/google"],
      ["POST", "/api/v1/push/subscriptions", { endpoint: "https://fcm.googleapis.com/fcm/send/x" }],
      ["POST", "/api/v1/invite-links/accept", { linkId: id }],
      ["POST", "/api/v1/auth/logout-all"],
    ];
    for (const [method, path, body] of writes) {
      expect((await u.call(method, path, { token: a.token, body })).status, `${method} ${path}`).toBe(401);
    }
  });

  it("相手の「みんな」から消え、カレンダーの書き込みは退会した人の連携を扱わない。退会した募集者の「決める」は予定を作らない", async () => {
    const a = await u.user();
    const b = await u.user();
    const c = await u.user();
    await u.befriend(a, b);
    await u.befriend(a, c);
    expect((await u.call("POST", "/api/v1/availabilities", { token: a.token, body: { startsAt: T("10:00"), endsAt: T("12:00") } })).status).toBe(201);
    const slots = async () =>
      ((await (await u.call("GET", `/api/v1/friend-availabilities?from=${new Date(h.clock.now).toISOString()}&to=${new Date(h.clock.now + 7 * 24 * HOUR).toISOString()}`, { token: b.token })).json()) as { items: { friend: { id: string } }[] }).items.map((i) => i.friend.id);
    expect(await slots()).toContain(a.id);
    await env.DB.prepare(
      "INSERT INTO calendar_connections (user_id, provider, status, refresh_token_enc, connected_at, updated_at) VALUES (?1, 'google', 'active', 'x', ?2, ?2)",
    ).bind(a.id, h.clock.now).run();
    const bc = await broadcastOf(a, [b, c]);
    await respondTo(b, bc.id);
    await withdraw(a);
    expect(await slots()).not.toContain(a.id);
    expect(await activeConnectionsOf(env.DB, [a.id], "google")).toEqual([]);
    // 「決める」が退会と同時に送られて、セッションの確認を通っていた場合
    const ok = await decideBroadcast(env.DB, a.id, bc.id, { meetupId: crypto.randomUUID(), decidedEventId: crypto.randomUUID(), confirmedEventId: crypto.randomUUID() }, h.clock.now);
    expect(ok).toBe(false);
    expect(await count("meetups WHERE broadcast_id = ?", bc.id)).toBe(0);
  });

  it("カレンダー（.ics・Google）に書くタイトルは、退会した人を「退会したユーザー」にする", async () => {
    const a = await u.user("あき");
    const b = await u.user();
    await u.befriend(a, b);
    const meetupId = await meetupOf(b, a);
    await withdraw(a);
    const meetup = await meetupForCalendar(h.ctx, meetupId);
    expect(meetup).not.toBeNull();
    const content = await eventContent(h.ctx, meetup!, b.id);
    expect(content.title).toBe("ここ暇：退会したユーザー");
  });
});

describe("後始末のカレンダーの失敗の分け方（決定事項12）", () => {
  const TOKEN = "POST /token";
  const REVOKE = "POST /revoke";
  const calendarPath = (id: string) => `DELETE /calendar/v3/calendars/${id}`;

  /** 連携のある人が、これからの予定・送った返事待ちの誘い・作った募集を持ったまま退会する（2〜5 が進んだかを確かめる） */
  async function withdrawnWithCalendar(opts: { legacy: boolean }) {
    const a = await u.user();
    const b = await u.user();
    const c = await u.user();
    const { refreshToken } = await connectCalendar(a);
    const calendarId = opts.legacy ? await seedLegacy(a) : null;
    await u.befriend(a, b);
    await u.befriend(a, c);
    const meetupId = await meetupOf(b, a, T("15:00"), T("16:00"));
    const sent = await sendInvite(a, b);
    const bc = await broadcastOf(a, [b, c]);
    await withdraw(a);
    return { a, b, refreshToken, calendarId, sent, meetupId, broadcastId: bc.id };
  }

  /** 2〜5（これからの予定の取り消し・返事待ち・募集・書いた内容）が進んでいる */
  async function expectInvitationsCleaned(x: Awaited<ReturnType<typeof withdrawnWithCalendar>>, label: string) {
    expect(await meetupStatus(x.meetupId), label).toBe("cancelled");
    expect(await count("outbox WHERE type = 'MeetupCancelled' AND json_extract(payload, '$.meetupId') = ?", x.meetupId), label).toBe(1);
    expect(await inviteRow(x.sent.id), label).toMatchObject({ status: "pending", expires_at: h.clock.now, area: null, message: null });
    const bc = await env.DB.prepare("SELECT expires_at, area, message FROM broadcasts WHERE id = ?").bind(x.broadcastId).first();
    expect(bc, label).toEqual({ expires_at: h.clock.now, area: null, message: null });
  }

  it("calendar_id が NULL の連携は、アクセストークンもカレンダーの削除も呼ばずに revoke し、行を消す", async () => {
    const x = await withdrawnWithCalendar({ legacy: false });
    const from = h.google.state.requests.length;
    await completeWithdrawalOf(x.a);
    expect(googleCalls(from)).toEqual([REVOKE]);
    expect(h.google.state.revoked.has(x.refreshToken)).toBe(true);
    expect(await connectionRow(x.a)).toBeNull();
    expect((await userRow(x.a.id))?.withdrawal_completed_at).toBe(h.clock.now);
  });

  it("一時的な失敗では投げて、連携の行と暗号化したトークンを残し、後始末を終えない。2〜5 は進める", async () => {
    type Case = { name: string; legacy: boolean; arrange: (calendarId: string | null, a: User) => Promise<void> | void; noRevoke?: boolean };
    const cases: Case[] = [
      {
        name: "復号の失敗（知らない kid）",
        legacy: true,
        arrange: async (_c, a) => {
          await env.DB.prepare("UPDATE calendar_connections SET refresh_token_enc = 'v1.gone-1.' || substr(refresh_token_enc, length('v1.cal-1.') + 1) WHERE user_id = ?")
            .bind(a.id)
            .run();
        },
        noRevoke: true,
      },
      { name: "アクセストークンの取得が500", legacy: true, arrange: () => void h.google.state.failNext.set(TOKEN, 500), noRevoke: true },
      { name: "アクセストークンの取得がタイムアウト", legacy: true, arrange: () => void h.google.state.throwNext.add(TOKEN), noRevoke: true },
      { name: "カレンダーの削除が500", legacy: true, arrange: (c) => void h.google.state.failNext.set(calendarPath(c ?? ""), 500), noRevoke: true },
      { name: "カレンダーの削除が429", legacy: true, arrange: (c) => void h.google.state.failNext.set(calendarPath(c ?? ""), 429), noRevoke: true },
      {
        name: "カレンダーの削除が上限による403",
        legacy: true,
        arrange: (c) => {
          h.google.state.failNext.set(calendarPath(c ?? ""), 403);
          h.google.state.failReason.set(calendarPath(c ?? ""), "rateLimitExceeded");
        },
        noRevoke: true,
      },
      { name: "revoke が500", legacy: true, arrange: () => void h.google.state.failNext.set(REVOKE, 500) },
      { name: "revoke がタイムアウト", legacy: false, arrange: () => void h.google.state.throwNext.add(REVOKE) },
      { name: "revoke が500（calendar_id が NULL）", legacy: false, arrange: () => void h.google.state.failNext.set(REVOKE, 500) },
    ];
    for (const c of cases) {
      const x = await withdrawnWithCalendar({ legacy: c.legacy });
      await c.arrange(x.calendarId, x.a);
      const from = h.google.state.requests.length;
      await expect(completeWithdrawalOf(x.a), c.name).rejects.toThrow();
      expect(await connectionRow(x.a), c.name).toMatchObject({ refresh_token_enc: expect.any(String) });
      expect((await userRow(x.a.id))?.withdrawal_completed_at, c.name).toBeNull();
      await expectInvitationsCleaned(x, c.name);
      if (c.noRevoke) expect(googleCalls(from), c.name).not.toContain(REVOKE);
    }
  });

  it("復号の失敗のログは kid だけ", async () => {
    const log = vi.spyOn(console, "log");
    const x = await withdrawnWithCalendar({ legacy: false });
    await env.DB.prepare("UPDATE calendar_connections SET refresh_token_enc = 'v1.gone-1.' || substr(refresh_token_enc, length('v1.cal-1.') + 1) WHERE user_id = ?")
      .bind(x.a.id)
      .run();
    await expect(completeWithdrawalOf(x.a)).rejects.toThrow();
    const lines = log.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("calendar_decrypt_failed"));
    expect(lines).toEqual([JSON.stringify({ event: "calendar_decrypt_failed", kid: "gone-1" })]);
    log.mockRestore();
  });

  it("一時的な失敗のあと、次の試行で成功すると、カレンダーが消え、revoke され、行が消えて後始末が終わる", async () => {
    const x = await withdrawnWithCalendar({ legacy: true });
    const calendarId = x.calendarId ?? "";
    // カレンダーの削除は通り、revoke で失敗する
    h.google.state.failNext.set(REVOKE, 500);
    await expect(completeWithdrawalOf(x.a)).rejects.toThrow();
    expect(h.google.state.calendars.has(calendarId)).toBe(false);
    expect(h.google.state.revoked.has(x.refreshToken)).toBe(false);
    // 次の試行のカレンダーの削除は404で続ける
    const from = h.google.state.requests.length;
    await completeWithdrawalOf(x.a);
    expect(googleCalls(from)).toEqual([TOKEN, calendarPath(calendarId), REVOKE]);
    expect(h.google.state.revoked.has(x.refreshToken)).toBe(true);
    expect(await connectionRow(x.a)).toBeNull();
    expect((await userRow(x.a.id))?.withdrawal_completed_at).toBe(h.clock.now);
  });

  it("やり直しても変わらない失敗は続け、行を消して後始末を終える", async () => {
    type Case = { name: string; arrange: (calendarId: string, x: { refreshToken: string }) => void; calls: (calendarId: string) => string[] };
    const cases: Case[] = [
      {
        name: "アクセストークンの取得が invalid_grant（削除と revoke を呼ばない）",
        arrange: (_c, x) => void h.google.state.revoked.add(x.refreshToken),
        calls: () => [TOKEN],
      },
      { name: "カレンダーの削除が404", arrange: (c) => void h.google.state.failNext.set(calendarPath(c), 404), calls: (c) => [TOKEN, calendarPath(c), REVOKE] },
      { name: "カレンダーの削除が410", arrange: (c) => void h.google.state.failNext.set(calendarPath(c), 410), calls: (c) => [TOKEN, calendarPath(c), REVOKE] },
      {
        name: "カレンダーの削除が上限によらない403",
        arrange: (c) => void h.google.state.failNext.set(calendarPath(c), 403),
        calls: (c) => [TOKEN, calendarPath(c), REVOKE],
      },
      { name: "revoke が400", arrange: () => void h.google.state.failNext.set(REVOKE, 400), calls: (c) => [TOKEN, calendarPath(c), REVOKE] },
    ];
    for (const c of cases) {
      const x = await withdrawnWithCalendar({ legacy: true });
      const calendarId = x.calendarId ?? "";
      c.arrange(calendarId, x);
      const from = h.google.state.requests.length;
      await completeWithdrawalOf(x.a);
      expect(googleCalls(from), c.name).toEqual(c.calls(calendarId));
      expect(await connectionRow(x.a), c.name).toBeNull();
      expect((await userRow(x.a.id))?.withdrawal_completed_at, c.name).toBe(h.clock.now);
      // invalid_grant でも needs_reauth・CalendarReauthRequired にしない
      expect(await count("outbox WHERE type = 'CalendarReauthRequired' AND payload LIKE ?", `%${x.a.id}%`), c.name).toBe(0);
    }
  });

  it("退会から72時間を過ぎても一時的な失敗が続くと、revoke まで試し、warn を出して行を消し、後始末を終える。ちょうど72時間までは投げる", async () => {
    const warn = vi.spyOn(console, "warn");
    const x = await withdrawnWithCalendar({ legacy: true });
    const withdrawnAt = h.clock.now;
    h.clock.now = withdrawnAt + 72 * HOUR;
    h.google.state.failNext.set(TOKEN, 500);
    await expect(completeWithdrawalOf(x.a)).rejects.toThrow();
    expect(await connectionRow(x.a)).not.toBeNull();
    expect((await userRow(x.a.id))?.withdrawal_completed_at).toBeNull();

    h.clock.now = withdrawnAt + 72 * HOUR + 1;
    h.google.state.failNext.set(calendarPath(x.calendarId ?? ""), 503);
    const from = h.google.state.requests.length;
    await completeWithdrawalOf(x.a);
    // カレンダーは消せなかったが、許可は取り消す
    expect(googleCalls(from)).toEqual([TOKEN, calendarPath(x.calendarId ?? ""), REVOKE]);
    expect(h.google.state.revoked.has(x.refreshToken)).toBe(true);
    expect(await connectionRow(x.a)).toBeNull();
    expect((await userRow(x.a.id))?.withdrawal_completed_at).toBe(h.clock.now);
    const lines = warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("withdrawal_calendar_abandoned"));
    expect(lines).toEqual([JSON.stringify({ event: "withdrawal_calendar_abandoned", step: "delete_calendar", reason: "calendar_delete_error" })]);
    for (const secret of [x.a.id, x.refreshToken, x.calendarId ?? ""]) expect(lines.join("\n")).not.toContain(secret);
    warn.mockRestore();
  });

  it("72時間を過ぎて、アクセストークンの取得も revoke も失敗したら、最初に止まった手順を出して諦める", async () => {
    const warn = vi.spyOn(console, "warn");
    const x = await withdrawnWithCalendar({ legacy: true });
    h.clock.now += 73 * HOUR;
    h.google.state.failNext.set(TOKEN, 500);
    h.google.state.failNext.set(REVOKE, 503);
    const from = h.google.state.requests.length;
    await completeWithdrawalOf(x.a);
    expect(googleCalls(from)).toEqual([TOKEN, REVOKE]);
    expect(h.google.state.revoked.has(x.refreshToken)).toBe(false);
    expect(await connectionRow(x.a)).toBeNull();
    expect((await userRow(x.a.id))?.withdrawal_completed_at).toBe(h.clock.now);
    const lines = warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("withdrawal_calendar_abandoned"));
    expect(lines).toEqual([JSON.stringify({ event: "withdrawal_calendar_abandoned", step: "access_token", reason: "token_endpoint_error" })]);
    warn.mockRestore();
  });

  it("復号の失敗のまま72時間を過ぎたら、kid だけを出して諦める", async () => {
    const warn = vi.spyOn(console, "warn");
    const x = await withdrawnWithCalendar({ legacy: false });
    await env.DB.prepare("UPDATE calendar_connections SET refresh_token_enc = 'v1.gone-1.' || substr(refresh_token_enc, length('v1.cal-1.') + 1) WHERE user_id = ?")
      .bind(x.a.id)
      .run();
    h.clock.now += 73 * HOUR;
    await completeWithdrawalOf(x.a);
    expect(await connectionRow(x.a)).toBeNull();
    const lines = warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("withdrawal_calendar_abandoned"));
    expect(lines).toEqual([JSON.stringify({ event: "withdrawal_calendar_abandoned", step: "decrypt", reason: "decrypt_failed", kid: "gone-1" })]);
    warn.mockRestore();
  });

  it("遅れて通った revoke：退会した人の行だけが消え、同じ Google で連携した新しい利用者の行は残る（許可が失効すれば needs_reauth、連携し直せば戻る）", async () => {
    const x = await withdrawnWithCalendar({ legacy: false });
    h.google.state.failNext.set(REVOKE, 500);
    await expect(completeWithdrawalOf(x.a)).rejects.toThrow();
    const again = await u.user();
    const fresh = await connectCalendar(again);
    await completeWithdrawalOf(x.a);
    expect(await connectionRow(x.a)).toBeNull();
    expect((await connectionRow(again))?.status).toBe("active");
    // Google の revoke は許可全体を失効させる（T-06 決定事項13）。偽の Google はトークンごとなので、ここで同じことにする
    h.google.state.revoked.add(fresh.refreshToken);
    const slots = await u.call("GET", `/api/v1/calendar/free-slots?from=${T("00:00")}&to=${T("00:00", "13")}`, { token: again.token });
    expect(((await slots.json()) as { status: string }).status).toBe("needs_reauth");
    await connectCalendar(again);
    expect((await connectionRow(again))?.status).toBe("active");
  });
});

describe("毎分の掃除の順番（決定事項12）", () => {
  it("呼び直した時刻を記録し、終わらない人が6人以上いても次の回は前の回に呼んでいない人を先に選ぶ。15分以内に呼び直した人は選ばない", async () => {
    const people: User[] = [];
    for (let i = 0; i < 7; i++) {
      const p = await u.user();
      await connectCalendar(p);
      await withdraw(p);
      people.push(p);
      h.clock.now += MIN;
    }
    // DB はテストの間で共有されるので、ほかのテストで退会した人の後始末は終わったことにしておく
    await env.DB.prepare(
      `UPDATE users SET withdrawal_completed_at = 0 WHERE withdrawn_at IS NOT NULL AND withdrawal_completed_at IS NULL AND id NOT IN (${people.map(() => "?").join(",")})`,
    )
      .bind(...people.map((p) => p.id))
      .run();
    // 復号がずっと一時的な失敗になる（知らない kid）
    await env.DB.prepare(
      `UPDATE calendar_connections SET refresh_token_enc = 'v1.gone-1.' || substr(refresh_token_enc, length('v1.cal-1.') + 1)
       WHERE user_id IN (${people.map(() => "?").join(",")})`,
    )
      .bind(...people.map((p) => p.id))
      .run();
    const retriedAt = async () =>
      new Map(
        await Promise.all(
          people.map(async (p) => [p.id, (await env.DB.prepare("SELECT withdrawal_retried_at AS t FROM users WHERE id = ?").bind(p.id).first<{ t: number | null }>())?.t ?? null] as const),
        ),
      );
    h.clock.now += 2 * HOUR;
    const first = h.clock.now;
    await cleanupExpired(h.ctx);
    let t = await retriedAt();
    // 退会の古い順に5人
    expect(people.map((p) => t.get(p.id))).toEqual([first, first, first, first, first, null, null]);

    // 15分ちょうどでは、呼び直した5人は選ばれず、残りの2人だけ
    h.clock.now = first + 15 * MIN;
    await cleanupExpired(h.ctx);
    t = await retriedAt();
    expect(people.map((p) => t.get(p.id))).toEqual([first, first, first, first, first, h.clock.now, h.clock.now]);

    // 15分を過ぎると、前に呼び直した古い順に選ぶ（最後の2人はまだ15分以内）
    // （毎分の掃除は1分より短い間隔では回らないので、後始末の呼び直しを直接呼ぶ）
    h.clock.now = first + 15 * MIN + 1;
    await retryIncompleteWithdrawals(h.ctx);
    t = await retriedAt();
    expect(people.slice(0, 5).every((p) => t.get(p.id) === h.clock.now)).toBe(true);
    expect(people.slice(5).every((p) => t.get(p.id) === first + 15 * MIN)).toBe(true);
    for (const p of people) expect((await userRow(p.id))?.withdrawal_completed_at).toBeNull();
  });
});

describe("募集者の退会と決まった募集（決定事項11）", () => {
  it("期限前の decided の募集も期限を退会の時刻にし、参加者でない宛先の人には決まっていない募集と同じ本文・同じ409を返す", async () => {
    const owner = await u.user();
    const p = await u.user();
    const q = await u.user();
    const n = await u.user();
    for (const f of [p, q, n]) await u.befriend(owner, f);
    const decided = await broadcastOf(owner, [p, q, n]);
    const open = await broadcastOf(owner, [p, q, n]);
    // decided：p が応じて決める。q は決めたあとに応じる（参加者にならない）。open：q だけが応じる
    await respondTo(p, decided.id);
    expect((await u.call("POST", `/api/v1/broadcasts/${decided.id}/decide`, { token: owner.token })).status).toBe(200);
    await respondTo(q, decided.id);
    await respondTo(q, open.id);
    // 期限を過ぎていた募集は触らない
    const pastBody = { recipientIds: [p.id, n.id], startsAt: T("11:00"), endsAt: T("13:00"), expiresIn: "1h" };
    const pastOpen = broadcastSchema.parse(await (await u.call("POST", "/api/v1/broadcasts", { token: owner.token, body: pastBody })).json());
    const pastDecided = broadcastSchema.parse(await (await u.call("POST", "/api/v1/broadcasts", { token: owner.token, body: pastBody })).json());
    await respondTo(p, pastDecided.id);
    expect((await u.call("POST", `/api/v1/broadcasts/${pastDecided.id}/decide`, { token: owner.token })).status).toBe(200);
    const expiryOf = async (id: string) =>
      (await env.DB.prepare("SELECT status, expires_at FROM broadcasts WHERE id = ?").bind(id).first<{ status: string; expires_at: number }>()) ?? null;
    const pastBefore = [await expiryOf(pastOpen.id), await expiryOf(pastDecided.id)];
    h.clock.now += 2 * HOUR;
    await u.advance(0, owner, p, q, n);
    await reloginAs(owner);

    await withdraw(owner);
    await completeWithdrawalOf(owner);
    expect(await expiryOf(decided.id)).toEqual({ status: "decided", expires_at: h.clock.now });
    expect(await expiryOf(open.id)).toEqual({ status: "open", expires_at: h.clock.now });
    expect([await expiryOf(pastOpen.id), await expiryOf(pastDecided.id)]).toEqual(pastBefore);

    const view = async (who: User, id: string) => {
      const res = await u.call("GET", `/api/v1/broadcasts/${id}`, { token: who.token });
      expect(res.status).toBe(200);
      // id・createdAt は募集ごとに違うので除いて比べる
      return { ...broadcastSchema.parse(await res.json()), id: undefined, createdAt: undefined };
    };
    // 応じていない人どうし（n）と、応じた人どうし（q：決めたあとに応じた／決まっていない募集に応じた）
    for (const who of [n, q]) {
      const a = await view(who, decided.id);
      expect(a).toEqual(await view(who, open.id));
      expect(a).toMatchObject({ status: "closed", expiresAt: new Date(h.clock.now).toISOString() });
    }
    // requestId は要求ごとに違うので除いて比べる
    const answer = async (res: Response) => ({ status: res.status, body: { ...((await res.json()) as object), requestId: undefined } });
    const respondRes = (who: User, id: string) => u.call("POST", `/api/v1/broadcasts/${id}/responses`, { token: who.token });
    const leaveRes = (who: User, id: string) => u.call("DELETE", `/api/v1/broadcasts/${id}/responses/me`, { token: who.token });
    const respondDecided = await answer(await respondRes(n, decided.id));
    expect(respondDecided).toEqual(await answer(await respondRes(n, open.id)));
    expect(respondDecided).toMatchObject({ status: 409, body: { code: "expired" } });
    const leaveDecided = await answer(await leaveRes(q, decided.id));
    expect(leaveDecided).toEqual(await answer(await leaveRes(q, open.id)));
    expect(leaveDecided).toMatchObject({ status: 409, body: { code: "expired" } });
    // 予定の参加者には decided のまま
    expect((await view(p, decided.id)).status).toBe("decided");
  });
});
