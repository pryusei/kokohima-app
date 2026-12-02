import { env } from "cloudflare:workers";
import { calendarConnectionsSchema, freeSlotsSchema, icsLinkSchema } from "@kokohima/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cookieValue, createHarness } from "../../test/identity-harness";
import { makeUsers, type User } from "../../test/users";
import { handleJob } from "../jobs/consumer";
import { dispatchOutbox } from "../jobs/dispatch";
import { runScheduled } from "../worker";
import { viewersWhoCanSee } from "../availability/application/sharing";
import { accessTokenFor } from "./application/connections";
import { syncConnection } from "./application/sync";
import { ReauthRequired } from "./domain/provider";
import * as calendarRepo from "./infra/repository";
import type { OutboxType } from "../shared/outbox/types";

// カレンダー連携（docs/specs/T-06-calendar.md）。時計は 2026-10-10T00:00:00Z（土曜、東京は 09:00）

let h: Awaited<ReturnType<typeof createHarness>>;
let u: ReturnType<typeof makeUsers>;

let people: User[] = [];

beforeEach(async () => {
  h = await createHarness();
  u = makeUsers(h);
  people = [];
});

/** 時計を進め、作った利用者全員のアクセストークンを取り直す */
const tick = (ms: number) => u.advance(ms, ...people);

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const T = (s: string, day = "10") => `2026-10-${day}T${s}:00.000Z`;
const ms = (s: string, day = "10") => Date.parse(T(s, day));

async function authorize(who: User, request?: unknown) {
  const res = await u.call("POST", "/api/v1/calendar/google/authorizations", { token: who.token, body: request });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { authorizeUrl: string };
  const url = new URL(body.authorizeUrl);
  return { res, body, url, state: url.searchParams.get("state") ?? "", binding: cookieValue(res, "__Host-kh_cal") ?? "" };
}

function callback(params: Record<string, string>, binding?: string) {
  const headers: Record<string, string> = binding ? { Cookie: `__Host-kh_cal=${binding}` } : {};
  return h.request(`/api/v1/calendar/google/callback?${new URLSearchParams(params)}`, { headers });
}

async function connect(who: User) {
  const a = await authorize(who);
  const res = await callback({ code: "auth-code", state: a.state }, a.binding);
  expect(res.headers.get("Location")).toBe("https://app.test/settings/calendar?calendar=connected");
}

const connectionRow = (who: User) =>
  env.DB.prepare("SELECT * FROM calendar_connections WHERE user_id = ?1 AND provider = 'google'")
    .bind(who.id)
    .first<{ status: string; refresh_token_enc: string | null; calendar_id: string | null; busy_snapshot: string | null; large_change_held: number; connected_at: number }>();

const status = async (who: User) =>
  calendarConnectionsSchema.parse(await (await u.call("GET", "/api/v1/calendar/connections", { token: who.token })).json());

/** テストの間で DB は共有されるので、関係する ID を含むイベントだけを読む */
async function outbox(type: string, id: string) {
  const { results } = await env.DB.prepare(
    "SELECT id, payload, processed_at FROM outbox WHERE type = ? AND payload LIKE ? ORDER BY created_at, rowid",
  )
    .bind(type, `%${id}%`)
    .all<{ id: string; payload: string; processed_at: number | null }>();
  return results.map(
    (r): Record<string, unknown> & { id: string; processedAt: number | null } => ({
      ...(JSON.parse(r.payload) as Record<string, unknown>),
      id: r.id,
      processedAt: r.processed_at,
    }),
  );
}

/** outbox の行を consumer に直接渡す（Queue を通さない） */
async function deliver(type: OutboxType, id: string) {
  for (const e of await outbox(type, id)) {
    const row = await env.DB.prepare("SELECT payload FROM outbox WHERE id = ?1").bind(e.id).first<{ payload: string }>();
    await handleJob(h.ctx, { kind: "outbox", id: e.id, type, payload: row?.payload ?? "{}" });
  }
}

const busy = (start: string, end: string) => ({ start, end });

describe("連携の開始", () => {
  it("authorizeUrl のパラメータと結びつけCookie", async () => {
    const a = await authenticated();
    const { url, res } = await authorize(a);
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    const p = url.searchParams;
    // 求めるのは空き／埋まりだけ（T-59「5.」）
    expect(p.get("scope")).toBe("https://www.googleapis.com/auth/calendar.freebusy");
    expect(p.get("access_type")).toBe("offline");
    expect(p.get("prompt")).toBe("consent");
    expect(p.get("code_challenge_method")).toBe("S256");
    expect(p.get("code_challenge")).toBeTruthy();
    expect(p.get("redirect_uri")).toBe("https://app.test/api/v1/calendar/google/callback");
    expect(p.has("include_granted_scopes")).toBe(false);
    const cookie = res.headers.get("Set-Cookie") ?? "";
    expect(cookie).toMatch(/__Host-kh_cal=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Max-Age=600/);
  });

  it("10分に10回まで。11回目は429と Retry-After（同時に送っても超えない）", async () => {
    const a = await authenticated();
    const results = await Promise.all(
      Array.from({ length: 12 }, () => u.call("POST", "/api/v1/calendar/google/authorizations", { token: a.token })),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(10);
    const limited = results.find((r) => r.status === 429);
    expect(limited?.headers.get("Retry-After")).toBe("600");
    h.clock.now += 4 * MIN;
    const again = await u.call("POST", "/api/v1/calendar/google/authorizations", { token: a.token });
    expect(again.status).toBe(429);
    expect(again.headers.get("Retry-After")).toBe("360");
  });

  it("未ログイン・失効したセッションでは401", async () => {
    expect((await u.call("POST", "/api/v1/calendar/google/authorizations")).status).toBe(401);
    const a = await authenticated();
    await u.call("POST", "/api/v1/auth/logout-all", { token: a.token, cookie: `__Host-kh_rt=${a.refreshToken}` });
    expect((await u.call("POST", "/api/v1/calendar/google/authorizations", { token: a.token })).status).toBe(401);
  });
});

/** 表示名つきの利用者 */
async function authenticated(name = "あき") {
  const who = await u.user(name);
  people.push(who);
  return who;
}

describe("コールバック", () => {
  it("成功：暗号化した行と CalendarConnected。更新用トークンは平文で残らない", async () => {
    const a = await authenticated();
    await connect(a);
    const row = await connectionRow(a);
    expect(row?.status).toBe("active");
    expect(row?.refresh_token_enc).toMatch(/^v1\.cal-1\./);
    expect(row?.refresh_token_enc).not.toContain("refresh-");
    const events = await outbox("CalendarConnected", a.id);
    expect(events).toHaveLength(1);
    expect(Object.keys(events[0] ?? {}).sort()).toEqual(["id", "occurredAt", "processedAt", "provider", "userId"]);
    expect(await status(a)).toEqual({ google: { status: "connected", connectedAt: new Date(h.clock.now).toISOString() } });
  });

  it("失敗はすべて同じ ?calendar=failed（state の使い回し・期限切れ・別のブラウザ・error・スコープ不足）", async () => {
    const a = await authenticated();
    const failed = "https://app.test/settings/calendar?calendar=failed";

    const reused = await authorize(a);
    await callback({ code: "c", state: reused.state }, reused.binding);
    expect((await callback({ code: "c", state: reused.state }, reused.binding)).headers.get("Location")).toBe(failed);

    const expired = await authorize(a);
    h.clock.now += 10 * MIN;
    expect((await callback({ code: "c", state: expired.state }, expired.binding)).headers.get("Location")).toBe(failed);

    const noCookie = await authorize(a);
    expect((await callback({ code: "c", state: noCookie.state })).headers.get("Location")).toBe(failed);
    const otherCookie = await authorize(a);
    expect((await callback({ code: "c", state: otherCookie.state }, "x".repeat(43))).headers.get("Location")).toBe(failed);

    const denied = await authorize(a);
    expect((await callback({ error: "access_denied", state: denied.state }, denied.binding)).headers.get("Location")).toBe(failed);

    expect((await callback({ code: "c" })).headers.get("Location")).toBe(failed);
  });

  it("前に許可した calendar.app.created が付いて返っても成功（T-59「5.」）", async () => {
    const a = await authenticated();
    h.google.state.grantedScopes = [
      "https://www.googleapis.com/auth/calendar.freebusy",
      "https://www.googleapis.com/auth/calendar.app.created",
    ];
    await connect(a);
    expect((await connectionRow(a))?.status).toBe("active");
    expect((await connectionRow(a))?.calendar_id).toBeNull();
  });

  it("スコープ不足：連携していなければ受け取ったトークンを失効させる", async () => {
    const a = await authenticated();
    h.google.state.grantedScopes = ["https://www.googleapis.com/auth/calendar.app.created"];
    const s = await authorize(a);
    const res = await callback({ code: "c", state: s.state }, s.binding);
    expect(res.headers.get("Location")).toBe("https://app.test/settings/calendar?calendar=failed");
    expect(h.google.state.requests.filter((r) => r.path === "/revoke")).toHaveLength(1);
    expect(await connectionRow(a)).toBeNull();
  });

  it("スコープ不足：連携が active なら失効させず、今の連携が残る", async () => {
    const a = await authenticated();
    await connect(a);
    const before = await connectionRow(a);
    h.google.state.grantedScopes = ["https://www.googleapis.com/auth/calendar.app.created"];
    const s = await authorize(a);
    expect((await callback({ code: "c", state: s.state }, s.binding)).headers.get("Location")).toContain("failed");
    expect(h.google.state.requests.filter((r) => r.path === "/revoke")).toHaveLength(0);
    expect((await connectionRow(a))?.refresh_token_enc).toBe(before?.refresh_token_enc);
    expect((await status(a)).google.status).toBe("connected");
  });

  it("連携し直すと calendar_id が残り、埋まりの記録が消える。古いトークンは失効させない", async () => {
    const a = await authenticated();
    await connect(a);
    await env.DB.prepare(
      "UPDATE calendar_connections SET calendar_id = 'cal-x', busy_snapshot = '[]', snapshot_from = 1, snapshot_to = 2 WHERE user_id = ?1",
    )
      .bind(a.id)
      .run();
    await connect(a);
    const row = await connectionRow(a);
    expect(row?.calendar_id).toBe("cal-x");
    expect(row?.busy_snapshot).toBeNull();
    expect(h.google.state.requests.filter((r) => r.path === "/revoke")).toHaveLength(0);
  });

  it("ログに、コード・トークン・Googleの応答の本文が出ない", async () => {
    const spy = vi.spyOn(console, "log");
    const err = vi.spyOn(console, "error");
    const a = await authenticated();
    await connect(a);
    const s = await authorize(a);
    await callback({ code: "secret-code", state: s.state });
    const logged = [...spy.mock.calls, ...err.mock.calls].flat().join("\n");
    expect(logged).not.toMatch(/secret-code|refresh-|access-|v1\.cal-1/);
    spy.mockRestore();
    err.mockRestore();
  });
});

describe("成立した予定からの連携（T-57）", () => {
  const MEETUP = "55555555-5555-4555-8555-555555555555";
  const toMeetup = (result: string, id = MEETUP) => `https://app.test/meetups/${id}?calendar=${result}`;
  const returnOf = async (who: User) =>
    (
      await env.DB.prepare("SELECT return_meetup_id FROM calendar_oauth_states WHERE user_id = ?1 ORDER BY created_at DESC, rowid DESC")
        .bind(who.id)
        .first<{ return_meetup_id: string | null }>()
    )?.return_meetup_id;

  /** 2人の成立した予定（a が誘い、b が「行く」） */
  async function meetupBetween(a: User, b: User) {
    await u.befriend(a, b);
    const sent = await u.call("POST", "/api/v1/direct-invites", {
      token: a.token,
      body: { recipientId: b.id, startsAt: T("11:00", "11"), endsAt: T("13:00", "11") },
    });
    expect(sent.status).toBe(201);
    const { id } = (await sent.json()) as { id: string };
    const accepted = await u.call("POST", `/api/v1/direct-invites/${id}/responses`, { token: b.token, body: { response: "accept" } });
    return ((await accepted.json()) as { meetupId: string }).meetupId;
  }

  it("meetupId 付きで始めると行に入り、成功で /meetups/<id>?calendar=connected へ303", async () => {
    const a = await authenticated();
    const s = await authorize(a, { meetupId: MEETUP });
    expect(await returnOf(a)).toBe(MEETUP);
    const res = await callback({ code: "c", state: s.state }, s.binding);
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe(toMeetup("connected"));
    expect((await status(a)).google.status).toBe("connected");
    expect(await outbox("CalendarConnected", a.id)).toHaveLength(1);
  });

  it("行を取り出したあとの失敗（結びつけCookieの不一致・error・スコープ不足）は /meetups/<id>?calendar=failed", async () => {
    const a = await authenticated();
    const noCookie = await authorize(a, { meetupId: MEETUP });
    expect((await callback({ code: "c", state: noCookie.state })).headers.get("Location")).toBe(toMeetup("failed"));
    const otherCookie = await authorize(a, { meetupId: MEETUP });
    expect((await callback({ code: "c", state: otherCookie.state }, "x".repeat(43))).headers.get("Location")).toBe(toMeetup("failed"));
    const denied = await authorize(a, { meetupId: MEETUP });
    expect((await callback({ error: "access_denied", state: denied.state }, denied.binding)).headers.get("Location")).toBe(toMeetup("failed"));
    h.google.state.grantedScopes = ["https://www.googleapis.com/auth/calendar.app.created"];
    const scope = await authorize(a, { meetupId: MEETUP });
    expect((await callback({ code: "c", state: scope.state }, scope.binding)).headers.get("Location")).toBe(toMeetup("failed"));
    expect(await connectionRow(a)).toBeNull();
  });

  it("state がない・期限切れ・使用済みは、戻り先を知れないので /settings/calendar?calendar=failed", async () => {
    const a = await authenticated();
    const failed = "https://app.test/settings/calendar?calendar=failed";
    expect((await callback({ code: "c" })).headers.get("Location")).toBe(failed);
    const expired = await authorize(a, { meetupId: MEETUP });
    h.clock.now += 10 * MIN;
    expect((await callback({ code: "c", state: expired.state }, expired.binding)).headers.get("Location")).toBe(failed);
    const reused = await authorize(a, { meetupId: MEETUP });
    expect((await callback({ code: "c", state: reused.state }, reused.binding)).headers.get("Location")).toBe(toMeetup("connected"));
    expect((await callback({ code: "c", state: reused.state }, reused.binding)).headers.get("Location")).toBe(failed);
  });

  it("本文なし・空の本文・{} は今までどおり設定へ戻る", async () => {
    const a = await authenticated();
    const none = await authorize(a);
    expect(await returnOf(a)).toBeNull();
    expect((await callback({ code: "c", state: none.state }, none.binding)).headers.get("Location")).toBe(
      "https://app.test/settings/calendar?calendar=connected",
    );
    const emptyObject = await authorize(a, {});
    expect((await callback({ error: "access_denied", state: emptyObject.state }, emptyObject.binding)).headers.get("Location")).toBe(
      "https://app.test/settings/calendar?calendar=failed",
    );
    const blank = await h.request("/api/v1/calendar/google/authorizations", {
      method: "POST",
      headers: { Authorization: `Bearer ${a.token}`, Origin: "https://app.test", "Content-Type": "application/json" },
      body: "",
    });
    expect(blank.status).toBe(200);
  });

  it("行を取り出したあとの想定外の例外でも /meetups/<id>?calendar=failed（設定にならない）", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const a = await authenticated();
    const s = await authorize(a, { meetupId: MEETUP });
    const batch = vi.spyOn(env.DB, "batch").mockRejectedValueOnce(new Error("boom"));
    const res = await callback({ code: "c", state: s.state }, s.binding);
    batch.mockRestore();
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe(toMeetup("failed"));
    expect(err.mock.calls.flat().join("\n")).toContain("unexpected");
    expect(await connectionRow(a)).toBeNull();
    err.mockRestore();
  });

  it("入力検証：UUID でない・知らない項目・JSON でない本文は400で、行を足さない（上限に数えない）", async () => {
    const a = await authenticated();
    const bad = [{ meetupId: "not-a-uuid" }, { meetupId: "//evil.example" }, { meetupId: `../${MEETUP}` }, { meetupId: MEETUP, returnTo: "https://evil.example" }, [], "x"];
    for (const body of bad) {
      const res = await u.call("POST", "/api/v1/calendar/google/authorizations", { token: a.token, body });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { code: string }).code).toBe("validation_failed");
    }
    const notJson = await h.request("/api/v1/calendar/google/authorizations", {
      method: "POST",
      headers: { Authorization: `Bearer ${a.token}`, Origin: "https://app.test", "Content-Type": "application/json" },
      body: "{meetupId:",
    });
    expect(notJson.status).toBe(400);
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM calendar_oauth_states WHERE user_id = ?1").bind(a.id).first<{ n: number }>();
    expect(count?.n).toBe(0);
  });

  it("戻り先はオープンリダイレクトにならない：Location は常に APP_ORIGIN の /meetups/<uuid> か /settings/calendar", async () => {
    const a = await authenticated();
    const locations: string[] = [];
    for (const body of [{ meetupId: MEETUP }, {}, undefined]) {
      const s = await authorize(a, body);
      locations.push((await callback({ code: "c", state: s.state }, s.binding)).headers.get("Location") ?? "");
      const t = await authorize(a, body);
      locations.push((await callback({ error: "x", state: t.state }, t.binding)).headers.get("Location") ?? "");
    }
    locations.push((await callback({ code: "c", state: "unknown" })).headers.get("Location") ?? "");
    for (const location of locations) {
      expect(location).toMatch(/^https:\/\/app\.test\/(meetups\/[0-9a-f-]{36}|settings\/calendar)\?calendar=(connected|failed)$/);
    }
    // 保存した値が UUID でなくても（検証の前の行など）、パスにはしない
    const s = await authorize(a, { meetupId: MEETUP });
    await env.DB.prepare("UPDATE calendar_oauth_states SET return_meetup_id = '//evil.example' WHERE user_id = ?1 AND used_at IS NULL")
      .bind(a.id)
      .run();
    expect((await callback({ code: "c", state: s.state }, s.binding)).headers.get("Location")).toBe(
      "https://app.test/settings/calendar?calendar=connected",
    );
  });

  it("他人のIDでは取得できない：他人の予定・存在しない ID でも応答は自分の予定と同じ200。戻った先の予定は404", async () => {
    const a = await authenticated("あき");
    const b = await authenticated("はる");
    const c = await authenticated("なつ");
    const own = await meetupBetween(a, b);
    const others = await meetupBetween(b, c);
    const shapes: string[] = [];
    for (const meetupId of [own, others, crypto.randomUUID()]) {
      const s = await authorize(a, { meetupId });
      expect(s.res.status).toBe(200);
      shapes.push(Object.keys(s.body).sort().join(","));
      expect(s.res.headers.get("Set-Cookie")).toMatch(/__Host-kh_cal=/);
      expect((await callback({ code: "c", state: s.state }, s.binding)).headers.get("Location")).toBe(toMeetup("connected", meetupId));
    }
    expect(new Set(shapes)).toEqual(new Set(["authorizeUrl"]));
    expect((await u.call("GET", `/api/v1/meetups/${own}`, { token: a.token })).status).toBe(200);
    expect((await u.call("GET", `/api/v1/meetups/${others}`, { token: a.token })).status).toBe(404);
    // 連携の状態は閲覧者自身の行だけ（c は連携していない）
    expect((await status(c)).google.status).toBe("none");
  });
});

describe("状態と解除", () => {
  it("none → connected → 解除で none。revoke を呼び、トークンと記録が消える", async () => {
    const a = await authenticated();
    expect((await status(a)).google).toEqual({ status: "none", connectedAt: null });
    await connect(a);
    const res = await u.call("DELETE", "/api/v1/calendar/connections/google", { token: a.token });
    expect(res.status).toBe(204);
    const revokes = h.google.state.requests.filter((r) => r.path === "/revoke");
    expect(revokes).toHaveLength(1);
    expect(new URLSearchParams(revokes[0]?.body).get("token")).toMatch(/^refresh-/);
    const row = await connectionRow(a);
    expect(row?.status).toBe("disconnected");
    expect(row?.refresh_token_enc).toBeNull();
    expect((await status(a)).google.status).toBe("none");
    expect((await u.call("DELETE", "/api/v1/calendar/connections/google", { token: a.token })).status).toBe(404);
  });

  it("revoke が失敗しても204でトークンが消える", async () => {
    const a = await authenticated();
    await connect(a);
    h.google.state.failNext.set("POST /revoke", 500);
    expect((await u.call("DELETE", "/api/v1/calendar/connections/google", { token: a.token })).status).toBe(204);
    expect((await connectionRow(a))?.refresh_token_enc).toBeNull();
  });

  it("他人の連携は見えず、消せない", async () => {
    const a = await authenticated();
    const b = await authenticated("べに");
    await connect(a);
    expect((await status(b)).google.status).toBe("none");
    expect((await u.call("DELETE", "/api/v1/calendar/connections/google", { token: b.token })).status).toBe(404);
    expect((await connectionRow(a))?.status).toBe("active");
  });

  it("invalid_grant で needs_reauth と CalendarReauthRequired。その後は Google を呼ばない", async () => {
    const a = await authenticated();
    await connect(a);
    for (let n = 0; n <= h.google.state.refreshCounter; n++) h.google.state.revoked.add(`refresh-${n}`);
    const res = await u.call("GET", `/api/v1/calendar/free-slots?from=${T("00:00")}&to=${T("00:00", "13")}`, { token: a.token });
    expect(freeSlotsSchema.parse(await res.json()).status).toBe("needs_reauth");
    expect((await status(a)).google.status).toBe("needs_reauth");
    expect(await outbox("CalendarReauthRequired", a.id)).toHaveLength(1);
    const count = h.google.state.requests.length;
    await u.call("GET", `/api/v1/calendar/free-slots?from=${T("00:00")}&to=${T("00:00", "13")}`, { token: a.token });
    expect(await syncConnection(h.ctx, a.id, "google")).toBe("skipped");
    expect(h.google.state.requests.length).toBe(count);
  });

  it("知らない鍵IDの行は一時的な失敗（unavailable）で、needs_reauth にせず連携を壊さない", async () => {
    const a = await authenticated();
    await connect(a);
    const row = await connectionRow(a);
    // 暗号化した行があることを先に確かめる（ないと、書き換えた値が何であっても通ってしまう）
    expect(row?.refresh_token_enc).toMatch(/^v1\.[^.]+\.[^.]+\.[^.]+$/);
    // 設定の誤りで鍵が消えた場合を、行の鍵IDを知らない値に書き換えて再現する（形は v1.<kid>.<iv>.<暗号文>）
    const [, , iv, cipher] = (row?.refresh_token_enc ?? "").split(".");
    await env.DB.prepare("UPDATE calendar_connections SET refresh_token_enc = ?1 WHERE user_id = ?2 AND provider = 'google'")
      .bind(`v1.unknown-kid.${iv}.${cipher}`, a.id)
      .run();
    const count = h.google.state.requests.length;
    const res = await u.call("GET", `/api/v1/calendar/free-slots?from=${T("00:00")}&to=${T("00:00", "13")}`, { token: a.token });
    expect(freeSlotsSchema.parse(await res.json()).status).toBe("unavailable");
    // Google を呼ばず、連携はそのまま。失効のイベントも書かない
    expect(h.google.state.requests.length).toBe(count);
    expect((await status(a)).google.status).toBe("connected");
    expect((await connectionRow(a))?.status).toBe("active");
    expect(await outbox("CalendarReauthRequired", a.id)).toHaveLength(0);
  });
});

describe("カレンダーの空き（候補）", () => {
  const range = `from=${T("00:00")}&to=${T("00:00", "12")}`;
  const get = async (who: User, q = range) =>
    u.call("GET", `/api/v1/calendar/free-slots?${q}`, { token: who.token });

  it("連携していなければ none", async () => {
    const a = await authenticated();
    expect(freeSlotsSchema.parse(await (await get(a)).json())).toEqual({ status: "none", items: [], nextCursor: null });
  });

  it("プリセットの枠のうち、過去・埋まりと重なる・自分のここ暇と重なる枠を外す。freeBusy は primary だけ", async () => {
    const a = await authenticated();
    await connect(a);
    // 東京の 10/10：昼 11-15（02-06Z）は過去でない（今は 09:00）。夕方 16-19（07-10Z）、夜 19-23（10-14Z）
    h.google.state.busy = [busy(T("08:00"), T("08:30"))];
    await u.call("POST", "/api/v1/availabilities", { token: a.token, body: { date: "2026-10-11", preset: "day" } });
    const body = freeSlotsSchema.parse(await (await get(a)).json());
    expect(body.status).toBe("ok");
    expect(body.items.map((i) => `${i.date} ${i.preset}`)).toEqual([
      "2026-10-10 day",
      "2026-10-10 night",
      "2026-10-11 evening",
      "2026-10-11 night",
    ]);
    const fb = h.google.state.requests.filter((r) => r.path.endsWith("/freeBusy"));
    expect(fb).toHaveLength(1);
    const req = JSON.parse(fb[0]?.body ?? "{}") as { items: { id: string }[]; timeMin: string; timeMax: string };
    expect(req.items).toEqual([{ id: "primary" }]);
    expect(req.timeMin).toBe(T("02:00"));
    expect(req.timeMax).toBe(T("14:00", "11"));
  });

  it("範囲が上限を超えると400（rangeQuerySchema。#118）", async () => {
    const a = await authenticated();
    await connect(a);
    const res = await get(a, "from=9999-12-25T00:00:00Z&to=9999-12-31T00:00:00Z");
    expect(res.status).toBe(400);
  });

  it("くり返しと重なる枠も出さない", async () => {
    const a = await authenticated();
    await connect(a);
    await u.call("POST", "/api/v1/recurrence-rules", { token: a.token, body: { weekday: 6, preset: "night" } });
    const body = freeSlotsSchema.parse(await (await get(a, `from=${T("00:00")}&to=${T("00:00", "11")}`)).json());
    expect(body.items.map((i) => i.preset)).toEqual(["day", "evening"]);
  });

  it("時間帯の名前を変えても preset は何行めかのまま、時刻は今の行の時刻（T-41）", async () => {
    const a = await authenticated();
    await connect(a);
    const put = await u.call("PUT", "/api/v1/me/presets", {
      token: a.token,
      body: {
        day: { start: "12:00", end: "13:00", label: "lunch_break" },
        evening: { start: "16:15", end: "19:00", label: "after_4th_period" },
        night: { start: "19:00", end: "23:00", label: "night" },
      },
    });
    expect(put.status).toBe(200);
    const body = freeSlotsSchema.parse(await (await get(a, `from=${T("00:00")}&to=${T("00:00", "11")}`)).json());
    expect(body.items.filter((i) => i.date === "2026-10-10").map((i) => [i.preset, i.startsAt, i.endsAt])).toEqual([
      ["day", T("03:00"), T("04:00")],
      ["evening", T("07:15"), T("10:00")],
      ["night", T("10:00"), T("14:00")],
    ]);
  });

  it("Google の失敗・エラー付きの200・primary がないときは unavailable", async () => {
    const a = await authenticated();
    await connect(a);
    h.google.state.failNext.set("POST /calendar/v3/freeBusy", 500);
    expect(freeSlotsSchema.parse(await (await get(a)).json()).status).toBe("unavailable");
    h.google.state.freeBusyOverride = () =>
      Response.json({ calendars: { primary: { errors: [{ domain: "global", reason: "internalError" }], busy: [] } } });
    expect(freeSlotsSchema.parse(await (await get(a)).json()).status).toBe("unavailable");
    h.google.state.freeBusyOverride = () => Response.json({ calendars: {} });
    expect(freeSlotsSchema.parse(await (await get(a)).json()).status).toBe("unavailable");
  });

  it("他人の連携は使われない（連携していない人は none、freeBusy を呼ばない）", async () => {
    const a = await authenticated();
    const b = await authenticated("べに");
    await connect(a);
    h.google.state.busy = [busy(T("08:00"), T("08:30"))];
    const before = h.google.state.requests.length;
    expect(freeSlotsSchema.parse(await (await get(b)).json())).toEqual({ status: "none", items: [], nextCursor: null });
    expect(h.google.state.requests.length).toBe(before);
    // A が needs_reauth になっても B の応答は変わらない
    await env.DB.prepare("UPDATE calendar_connections SET status = 'needs_reauth', refresh_token_enc = NULL WHERE user_id = ?1")
      .bind(a.id)
      .run();
    expect(freeSlotsSchema.parse(await (await get(b)).json()).status).toBe("none");
  });

  it("開始が60日より先の枠は出さない。タイムアウトは unavailable", async () => {
    const a = await authenticated();
    await connect(a);
    const horizon = h.clock.now + 60 * 24 * HOUR;
    const from = new Date(horizon - 2 * 24 * HOUR).toISOString();
    const to = new Date(horizon + 2 * 24 * HOUR).toISOString();
    const body = freeSlotsSchema.parse(await (await get(a, `from=${from}&to=${to}`)).json());
    expect(body.items.length).toBeGreaterThan(0);
    for (const item of body.items) expect(Date.parse(item.startsAt)).toBeLessThanOrEqual(horizon);
    h.google.state.throwNext.add("POST /calendar/v3/freeBusy");
    expect(freeSlotsSchema.parse(await (await get(a)).json()).status).toBe("unavailable");
  });

  it("14日を超える範囲・壊れた範囲は400。未ログインは401", async () => {
    const a = await authenticated();
    expect((await get(a, `from=${T("00:00")}&to=${T("00:01", "24")}`)).status).toBe(400);
    expect((await get(a, `from=${T("00:00", "12")}&to=${T("00:00")}`)).status).toBe(400);
    expect((await u.call("GET", `/api/v1/calendar/free-slots?${range}`)).status).toBe(401);
  });

  it("候補の取得で埋まりを保存しない", async () => {
    const a = await authenticated();
    await connect(a);
    h.google.state.busy = [busy(T("08:00"), T("08:30"))];
    await get(a);
    expect((await connectionRow(a))?.busy_snapshot).toBeNull();
  });
});

describe("定期の確認と自動取り消し", () => {
  /** A が連携して最初の確認（記録だけ）を終える。その前に作った枠が「前回の確認より前」になるよう1分進める */
  async function synced(who: User) {
    await u.advance(MIN, who);
    await connect(who);
    expect(await syncConnection(h.ctx, who.id, "google")).toBe("recorded");
  }

  const myItems = async (who: User) => {
    const res = await u.call("GET", `/api/v1/availabilities?from=${T("00:00")}&to=2026-11-05T00:00:00.000Z`, { token: who.token });
    return ((await res.json()) as { items: { source: string; id: string; date: string | null; startsAt: string }[] }).items;
  };

  it("連携した直後の確認は記録だけで、ここ暇を取り消さない", async () => {
    const a = await authenticated();
    await u.call("POST", "/api/v1/availabilities", { token: a.token, body: { date: "2026-10-11", preset: "night" } });
    h.google.state.busy = [busy(T("11:00", "11"), T("12:00", "11"))];
    await synced(a);
    expect(await myItems(a)).toHaveLength(1);
    const row = await connectionRow(a);
    expect(JSON.parse(row?.busy_snapshot ?? "null")).toEqual([[ms("11:00", "11"), ms("12:00", "11")]]);
  });

  it("新しく入った埋まりと重なる手動の枠を削除し、くり返しはその日を例外に足す。イベントは1つにまとめる", async () => {
    const a = await authenticated();
    await u.call("POST", "/api/v1/availabilities", { token: a.token, body: { date: "2026-10-11", preset: "night" } });
    await u.call("POST", "/api/v1/availabilities", { token: a.token, body: { date: "2026-10-12", preset: "night" } });
    // 10/17（土）の夜のくり返し
    await u.call("POST", "/api/v1/recurrence-rules", { token: a.token, body: { weekday: 6, preset: "night" } });
    await synced(a);
    await tick(15 * MIN);
    h.google.state.busy = [busy(T("11:00", "11"), T("11:30", "11")), busy(T("12:00", "17"), T("13:00", "17"))];
    expect(await syncConnection(h.ctx, a.id, "google")).toBe("synced");
    const items = await myItems(a);
    expect(items.some((i) => i.source === "manual" && i.startsAt === T("10:00", "11"))).toBe(false);
    expect(items.some((i) => i.source === "manual" && i.startsAt === T("10:00", "12"))).toBe(true);
    expect(items.some((i) => i.source === "recurrence" && i.date === "2026-10-17")).toBe(false);
    expect(items.some((i) => i.source === "recurrence" && i.date === "2026-10-10")).toBe(true);
    const events = await outbox("AvailabilityCancelledByCalendar", a.id);
    expect(events).toHaveLength(1);
    expect(events[0]?.ranges).toEqual([
      { startsAt: T("10:00", "11"), endsAt: T("14:00", "11") },
      { startsAt: T("10:00", "17"), endsAt: T("14:00", "17") },
    ]);
    // 同じ埋まりの次の確認では何も起きない
    await tick(15 * MIN);
    expect(await syncConnection(h.ctx, a.id, "google")).toBe("synced");
    expect(await outbox("AvailabilityCancelledByCalendar", a.id)).toHaveLength(1);
  });

  it("前回の確認の後に作った枠・ルールは取り消さない（予定を見たうえで作った）", async () => {
    const a = await authenticated();
    await synced(a);
    await tick(5 * MIN);
    await u.call("POST", "/api/v1/availabilities", { token: a.token, body: { date: "2026-10-11", preset: "night" } });
    await u.call("POST", "/api/v1/recurrence-rules", { token: a.token, body: { weekday: 6, preset: "night" } });
    h.google.state.busy = [busy(T("11:00", "11"), T("12:00", "11")), busy(T("11:00", "17"), T("12:00", "17"))];
    await tick(10 * MIN);
    expect(await syncConnection(h.ctx, a.id, "google")).toBe("synced");
    expect((await myItems(a)).filter((i) => i.startsAt === T("10:00", "11") || i.date === "2026-10-17")).toHaveLength(2);
    expect(await outbox("AvailabilityCancelledByCalendar", a.id)).toHaveLength(0);
  });

  it("終わった枠は対象外。埋まりと接するだけの枠も対象外", async () => {
    const a = await authenticated();
    await u.call("POST", "/api/v1/availabilities", { token: a.token, body: { startsAt: T("01:00"), endsAt: T("02:00") } });
    await synced(a);
    h.clock.now = ms("01:30");
    h.google.state.busy = [busy(T("00:00"), T("01:00")), busy(T("02:00"), T("03:00"))];
    expect(await syncConnection(h.ctx, a.id, "google")).toBe("synced");
    expect(await outbox("AvailabilityCancelledByCalendar", a.id)).toHaveLength(0);
  });

  it("freeBusy がエラー付きの200・失敗なら、記録を更新せず何も取り消さず、権利を戻して投げる", async () => {
    const a = await authenticated();
    await u.call("POST", "/api/v1/availabilities", { token: a.token, body: { date: "2026-10-11", preset: "night" } });
    h.google.state.busy = [busy(T("01:00", "20"), T("02:00", "20"))];
    await synced(a);
    const before = await connectionRow(a);
    h.google.state.freeBusyOverride = () =>
      Response.json({ calendars: { primary: { errors: [{ domain: "global", reason: "backendError" }], busy: [] } } });
    await tick(15 * MIN);
    await expect(syncConnection(h.ctx, a.id, "google")).rejects.toThrow();
    const after = await connectionRow(a);
    expect(after?.busy_snapshot).toBe(before?.busy_snapshot);
    // 権利を戻したので、すぐにやり直せる
    h.google.state.freeBusyOverride = null;
    h.google.state.busy = [busy(T("01:00", "20"), T("02:00", "20")), busy(T("11:00", "11"), T("12:00", "11"))];
    expect(await syncConnection(h.ctx, a.id, "google")).toBe("synced");
    expect(await outbox("AvailabilityCancelledByCalendar", a.id)).toHaveLength(1);
  });

  it("取り消しが20を超えた1回目は保留にし、次の確認でも同じなら取り消す", async () => {
    const a = await authenticated();
    for (let d = 11; d <= 31; d++) {
      const date = `2026-10-${String(d).padStart(2, "0")}`;
      expect((await u.call("POST", "/api/v1/availabilities", { token: a.token, body: { date, preset: "night" } })).status).toBe(201);
    }
    await synced(a);
    await tick(15 * MIN);
    h.google.state.busy = [busy(T("00:00", "11"), "2026-11-01T00:00:00.000Z")];
    expect(await syncConnection(h.ctx, a.id, "google")).toBe("held");
    expect((await connectionRow(a))?.large_change_held).toBe(1);
    expect(await myItems(a)).toHaveLength(21);
    expect(await outbox("AvailabilityCancelledByCalendar", a.id)).toHaveLength(0);
    await tick(15 * MIN);
    expect(await syncConnection(h.ctx, a.id, "google")).toBe("synced");
    expect(await myItems(a)).toHaveLength(0);
    expect((await connectionRow(a))?.large_change_held).toBe(0);
  });

  it("保留の次の確認で20以下に戻れば、ふつうに処理して保留を外す", async () => {
    const a = await authenticated();
    for (let d = 11; d <= 31; d++) {
      const date = `2026-10-${String(d).padStart(2, "0")}`;
      await u.call("POST", "/api/v1/availabilities", { token: a.token, body: { date, preset: "night" } });
    }
    await synced(a);
    await tick(15 * MIN);
    h.google.state.busy = [busy(T("00:00", "11"), "2026-11-01T00:00:00.000Z")];
    expect(await syncConnection(h.ctx, a.id, "google")).toBe("held");
    h.google.state.busy = [busy(T("11:00", "11"), T("12:00", "11"))];
    await tick(15 * MIN);
    expect(await syncConnection(h.ctx, a.id, "google")).toBe("synced");
    expect(await myItems(a)).toHaveLength(20);
    expect((await connectionRow(a))?.large_change_held).toBe(0);
  });

  it("権利が取れないときは何もしない。確認の途中で解除されたら batch のどの文も書かない", async () => {
    const a = await authenticated();
    await u.call("POST", "/api/v1/availabilities", { token: a.token, body: { date: "2026-10-11", preset: "night" } });
    await synced(a);
    await env.DB.prepare("UPDATE calendar_connections SET sync_lease_until = ?2 WHERE user_id = ?1")
      .bind(a.id, h.clock.now + MIN)
      .run();
    expect(await syncConnection(h.ctx, a.id, "google")).toBe("skipped");
    await env.DB.prepare("UPDATE calendar_connections SET sync_lease_until = NULL WHERE user_id = ?1").bind(a.id).run();

    await tick(15 * MIN);
    h.google.state.busy = [busy(T("11:00", "11"), T("12:00", "11"))];
    // freeBusy の応答の間に解除される
    h.google.state.freeBusyOverride = () => {
      void env.DB.prepare("UPDATE calendar_connections SET status = 'disconnected', sync_lease_until = NULL WHERE user_id = ?1")
        .bind(a.id)
        .run();
      return Response.json({ calendars: { primary: { busy: h.google.state.busy } } });
    };
    await syncConnection(h.ctx, a.id, "google");
    expect(await myItems(a)).toHaveLength(1);
    expect(await outbox("AvailabilityCancelledByCalendar", a.id)).toHaveLength(0);
  });

  it("確認の途中で連携し直し・権利切れがあると、batch のどの文も書かない", async () => {
    for (const interrupt of ["relink", "lease"] as const) {
      const a = await authenticated();
      await u.call("POST", "/api/v1/availabilities", { token: a.token, body: { date: "2026-10-11", preset: "night" } });
      await synced(a);
      await tick(15 * MIN);
      h.google.state.busy = [busy(T("11:00", "11"), T("12:00", "11"))];
      h.google.state.freeBusyOverride = () => {
        const sql =
          interrupt === "relink"
            ? "UPDATE calendar_connections SET busy_snapshot = NULL, snapshot_from = NULL, snapshot_to = NULL, sync_lease_until = NULL WHERE user_id = ?1"
            : "UPDATE calendar_connections SET sync_lease_until = sync_lease_until + 1 WHERE user_id = ?1";
        void env.DB.prepare(sql).bind(a.id).run();
        return Response.json({ calendars: { primary: { busy: h.google.state.busy } } });
      };
      await syncConnection(h.ctx, a.id, "google");
      h.google.state.freeBusyOverride = null;
      expect(await myItems(a), interrupt).toHaveLength(1);
      expect(await outbox("AvailabilityCancelledByCalendar", a.id), interrupt).toHaveLength(0);
    }
  });

  it("保留しても last_synced_at を進めない（予定を見たうえで作ったここ暇の基準を変えない）", async () => {
    const a = await authenticated();
    for (let d = 11; d <= 31; d++) {
      const date = `2026-10-${String(d).padStart(2, "0")}`;
      await u.call("POST", "/api/v1/availabilities", { token: a.token, body: { date, preset: "night" } });
    }
    await synced(a);
    const before = await env.DB.prepare("SELECT last_synced_at FROM calendar_connections WHERE user_id = ?1")
      .bind(a.id)
      .first<{ last_synced_at: number }>();
    await tick(15 * MIN);
    h.google.state.busy = [busy(T("00:00", "11"), "2026-11-01T00:00:00.000Z")];
    expect(await syncConnection(h.ctx, a.id, "google")).toBe("held");
    const after = await env.DB.prepare("SELECT last_synced_at FROM calendar_connections WHERE user_id = ?1")
      .bind(a.id)
      .first<{ last_synced_at: number }>();
    expect(after?.last_synced_at).toBe(before?.last_synced_at);
  });

  it("友達から見える応答は、手で取り消したときと同じ（ここ暇が消えるだけ）", async () => {
    const a = await authenticated();
    const b = await authenticated("べに");
    await u.befriend(a, b);
    await u.call("POST", "/api/v1/availabilities", { token: a.token, body: { date: "2026-10-11", preset: "night" } });
    await synced(a);
    await tick(15 * MIN);
    h.google.state.busy = [busy(T("11:00", "11"), T("12:00", "11"))];
    await syncConnection(h.ctx, a.id, "google");
    const auto = await u.call("GET", `/api/v1/friends/${a.id}/availabilities?from=${T("00:00")}&to=${T("00:00", "30")}`, {
      token: b.token,
    });
    expect(await auto.json()).toEqual({ items: [], nextCursor: null });
  });

  it("Cron（15分ごと）は確認する連携を Queue に送る（10分以上前・古い順）", async () => {
    const a = await authenticated();
    await connect(a);
    await runScheduled("*/15 * * * *", h.bindings, h.deps);
    expect(h.jobs).toContainEqual({ kind: "calendar_sync", userId: a.id, provider: "google" });
    await syncConnection(h.ctx, a.id, "google");
    h.jobs.length = 0;
    await tick(5 * MIN);
    await runScheduled("*/15 * * * *", h.bindings, h.deps);
    expect(h.jobs.some((j) => j.kind === "calendar_sync" && j.userId === a.id)).toBe(false);
  });
});

describe("自動の「今回は難しい」", () => {
  async function scenario() {
    const a = await authenticated();
    const b = await authenticated("べに");
    await u.befriend(a, b);
    await u.call("POST", "/api/v1/availabilities", { token: a.token, body: { date: "2026-10-11", preset: "night" } });
    await tick(MIN);
    await connect(a);
    await syncConnection(h.ctx, a.id, "google");
    return { a, b };
  }
  const invite = async (from: User, to: User, startsAt: string, endsAt: string) => {
    const res = await u.call("POST", "/api/v1/direct-invites", { token: from.token, body: { recipientId: to.id, startsAt, endsAt } });
    expect(res.status).toBe(201);
    return ((await res.json()) as { id: string }).id;
  };
  const inviteStatus = async (who: User, id: string) =>
    ((await (await u.call("GET", `/api/v1/direct-invites/${id}`, { token: who.token })).json()) as { status: string }).status;

  it("取り消した枠と重なる pending だけが declined になり、送信者には手で断ったときと同じに見える", async () => {
    const { a, b } = await scenario();
    const c = await authenticated("ちさ");
    await u.befriend(c, a);
    await u.befriend(b, c);
    const hit = await invite(b, a, T("11:00", "11"), T("12:00", "11"));
    const away = await invite(b, a, T("02:00", "11"), T("03:00", "11"));
    const toC = await invite(b, c, T("11:00", "11"), T("12:00", "11"));
    const manual = await invite(c, a, T("12:00", "11"), T("13:00", "11"));
    await u.call("POST", `/api/v1/direct-invites/${manual}/responses`, { token: a.token, body: { response: "decline" } });
    const counter = await invite(b, a, T("12:30", "11"), T("13:30", "11"));
    await u.call("POST", `/api/v1/direct-invites/${counter}/responses`, {
      token: a.token,
      body: { response: "counter", startsAt: T("03:00", "12"), endsAt: T("04:00", "12") },
    });

    await tick(15 * MIN);
    h.google.state.busy = [busy(T("13:00", "11"), T("14:00", "11"))];
    await syncConnection(h.ctx, a.id, "google");
    await deliver("AvailabilityCancelledByCalendar", a.id);

    expect(await inviteStatus(b, hit)).toBe("declined");
    expect(await inviteStatus(b, away)).toBe("pending");
    expect(await inviteStatus(b, toC)).toBe("pending");
    expect(await inviteStatus(b, counter)).toBe("counter_proposed");
    const declined = await outbox("DirectInviteDeclined", hit);
    expect(declined).toHaveLength(1);
    expect(declined[0]).toMatchObject({ userId: b.id, inviteId: hit, actorId: a.id });
    // 送信者から見た形は手で断ったときと同じ（項目の並びと値）
    const autoView = (await (await u.call("GET", `/api/v1/direct-invites/${hit}`, { token: b.token })).json()) as Record<string, unknown>;
    const manualView = (await (await u.call("GET", `/api/v1/direct-invites/${manual}`, { token: c.token })).json()) as Record<string, unknown>;
    expect(Object.keys(autoView)).toEqual(Object.keys(manualView));
    expect(autoView.status).toBe(manualView.status);

    // 2回届いても1回だけ
    await deliver("AvailabilityCancelledByCalendar", a.id);
    expect(await outbox("DirectInviteDeclined", hit)).toHaveLength(1);
  });

  // 決定事項15：受信者のここ暇を、取り消しの時点からずっと見られた送信者の誘いだけを断る（pryusei/kokohima-app#53）
  const setSharing = (owner: User, friend: User, sharesMyAvailability: boolean) =>
    u.call("PATCH", `/api/v1/friends/${friend.id}`, { token: owner.token, body: { sharesMyAvailability } });
  const unfriend = (who: User, friend: User) => u.call("DELETE", `/api/v1/friends/${friend.id}`, { token: who.token });
  /** a のここ暇を自動で取り消す（取り消しの時刻を返す） */
  async function cancelByCalendar(a: User) {
    await tick(15 * MIN);
    h.google.state.busy = [busy(T("13:00", "11"), T("14:00", "11"))];
    await syncConnection(h.ctx, a.id, "google");
    return h.clock.now;
  }
  const declinedEvents = async (inviteId: string) => (await outbox("DirectInviteDeclined", inviteId)).length;

  it("受信者が「見せない」にしている送信者の誘いは pending のまま。見られる送信者の誘いだけが declined になる", async () => {
    const { a, b } = await scenario();
    const c = await authenticated("ちさ");
    await u.befriend(a, c);
    expect((await setSharing(a, b, false)).status).toBe(200);
    const hidden = await invite(b, a, T("11:00", "11"), T("12:00", "11"));
    const shown = await invite(c, a, T("11:00", "11"), T("12:00", "11"));
    await cancelByCalendar(a);
    await deliver("AvailabilityCancelledByCalendar", a.id);
    expect(await inviteStatus(b, hidden)).toBe("pending");
    expect(await declinedEvents(hidden)).toBe(0);
    expect(await inviteStatus(c, shown)).toBe("declined");
    expect(await declinedEvents(shown)).toBe(1);
  });

  it("判定の向き：送信者が受信者を「見せない」にしていても、受信者が見せていれば declined になる", async () => {
    const { a, b } = await scenario();
    expect((await setSharing(b, a, false)).status).toBe(200);
    const id = await invite(b, a, T("11:00", "11"), T("12:00", "11"));
    await cancelByCalendar(a);
    await deliver("AvailabilityCancelledByCalendar", a.id);
    expect(await inviteStatus(b, id)).toBe("declined");
  });

  it("誘いのあと、処理するまでに「見せない」にした送信者の誘いは pending のまま", async () => {
    const { a, b } = await scenario();
    const id = await invite(b, a, T("11:00", "11"), T("12:00", "11"));
    await cancelByCalendar(a);
    await tick(MIN);
    expect((await setSharing(a, b, false)).status).toBe(200);
    await deliver("AvailabilityCancelledByCalendar", a.id);
    expect(await inviteStatus(b, id)).toBe("pending");
    expect(await declinedEvents(id)).toBe(0);
  });

  it("取り消しの後に「見せる」に戻した送信者の誘いは pending のまま（隠していた間のここ暇を知らせない）", async () => {
    const { a, b } = await scenario();
    expect((await setSharing(a, b, false)).status).toBe(200);
    const id = await invite(b, a, T("11:00", "11"), T("12:00", "11"));
    await cancelByCalendar(a);
    await tick(MIN);
    expect((await setSharing(a, b, true)).status).toBe(200);
    await deliver("AvailabilityCancelledByCalendar", a.id);
    expect(await inviteStatus(b, id)).toBe("pending");
    expect(await declinedEvents(id)).toBe(0);
  });

  it("友達でなくなった送信者・取り消しの後に友達に戻った送信者の誘いは pending のまま", async () => {
    const { a, b } = await scenario();
    const c = await authenticated("ちさ");
    await u.befriend(a, c);
    const fromB = await invite(b, a, T("11:00", "11"), T("12:00", "11"));
    const fromC = await invite(c, a, T("11:00", "11"), T("12:00", "11"));
    expect((await unfriend(a, b)).status).toBe(204);
    expect((await unfriend(a, c)).status).toBe(204);
    await cancelByCalendar(a);
    await tick(MIN);
    await u.befriend(a, c);
    await deliver("AvailabilityCancelledByCalendar", a.id);
    for (const [who, id] of [[b, fromB], [c, fromC]] as const) {
      expect(await env.DB.prepare("SELECT status FROM direct_invites WHERE id = ?1").bind(id).first("status")).toBe("pending");
      expect(await declinedEvents(id), who.name).toBe(0);
    }
  });

  it("viewersWhoCanSee：since の前からずっと見られる人だけを返し、別の所有者の設定に影響されない", async () => {
    const a = await authenticated();
    const b = await authenticated("べに");
    const c = await authenticated("ちさ");
    const d = await authenticated("だい");
    const stranger = await authenticated("えま");
    await u.befriend(a, b);
    await u.befriend(a, c);
    await u.befriend(a, d);
    await u.befriend(d, b);
    // 別の所有者（d）が b を「見せない」にしても、a の判定には影響しない
    expect((await setSharing(d, b, false)).status).toBe(200);
    // c は since より前に一度隠して、また見せた
    expect((await setSharing(a, c, false)).status).toBe(200);
    await tick(MIN);
    expect((await setSharing(a, c, true)).status).toBe(200);
    await tick(MIN);
    const since = h.clock.now;
    await tick(MIN);
    // d は since の後に隠した
    expect((await setSharing(a, d, false)).status).toBe(200);
    const visible = await viewersWhoCanSee(env.DB, a.id, [b.id, c.id, d.id, stranger.id, b.id], since);
    expect([...visible].sort()).toEqual([b.id, c.id].sort());
    expect((await viewersWhoCanSee(env.DB, a.id, [b.id], since)).size).toBe(1);
    expect((await viewersWhoCanSee(env.DB, b.id, [a.id], since)).size).toBe(1);
    expect((await viewersWhoCanSee(env.DB, a.id, [], since)).size).toBe(0);
    // since より後に作った友達関係は数えない
    expect((await viewersWhoCanSee(env.DB, a.id, [b.id], since - 10 * MIN)).size).toBe(0);
  });

  it("viewersWhoCanSee：片方向の行だけ・since と同じ時刻の友達関係や公開設定は、見られる側に数えない", async () => {
    const a = await authenticated();
    const b = await authenticated("べに");
    await u.befriend(a, b);
    await tick(MIN);
    const since = h.clock.now;
    const rows = async () =>
      (
        await env.DB.prepare("SELECT user_id, friend_id, created_at FROM friendships WHERE (user_id = ?1 AND friend_id = ?2) OR (user_id = ?2 AND friend_id = ?1)")
          .bind(a.id, b.id)
          .all<{ user_id: string; friend_id: string; created_at: number }>()
      ).results;
    const original = await rows();
    const restore = async () => {
      await env.DB.prepare("DELETE FROM friendships WHERE (user_id = ?1 AND friend_id = ?2) OR (user_id = ?2 AND friend_id = ?1)").bind(a.id, b.id).run();
      for (const r of original) {
        await env.DB.prepare("INSERT INTO friendships (user_id, friend_id, created_at) VALUES (?1, ?2, ?3)").bind(r.user_id, r.friend_id, r.created_at).run();
      }
    };
    const sees = async () => (await viewersWhoCanSee(env.DB, a.id, [b.id], since)).has(b.id);
    expect(await sees()).toBe(true);
    // 片方向の行だけが残っている（どちらの向きでも）
    for (const [from, to] of [[b.id, a.id], [a.id, b.id]] as const) {
      await env.DB.prepare("DELETE FROM friendships WHERE user_id = ?1 AND friend_id = ?2").bind(from, to).run();
      expect(await sees()).toBe(false);
      await restore();
    }
    // 片方向ずつ、since とちょうど同じ時刻に作った
    for (const [from, to] of [[a.id, b.id], [b.id, a.id]] as const) {
      await env.DB.prepare("UPDATE friendships SET created_at = ?3 WHERE user_id = ?1 AND friend_id = ?2").bind(from, to, since).run();
      expect(await sees()).toBe(false);
      await restore();
    }
    expect(await sees()).toBe(true);
    // 公開設定を since とちょうど同じ時刻に「見せる」にした
    await env.DB.prepare("INSERT INTO sharing_policies (owner_id, target_id, visible, updated_at) VALUES (?1, ?2, 1, ?3)").bind(a.id, b.id, since).run();
    expect(await sees()).toBe(false);
    await env.DB.prepare("UPDATE sharing_policies SET updated_at = ?3 WHERE owner_id = ?1 AND target_id = ?2").bind(a.id, b.id, since - 1).run();
    expect(await sees()).toBe(true);
  });

  it("取り消しの後に同じ「見せる」を保存し直した送信者の誘いは pending のまま", async () => {
    const { a, b } = await scenario();
    const id = await invite(b, a, T("11:00", "11"), T("12:00", "11"));
    await cancelByCalendar(a);
    await tick(MIN);
    expect((await setSharing(a, b, true)).status).toBe(200);
    await deliver("AvailabilityCancelledByCalendar", a.id);
    expect(await inviteStatus(b, id)).toBe("pending");
  });

  it("取り消しの後に作られた誘い・期限切れの誘いは変わらない", async () => {
    const { a, b } = await scenario();
    const expiring = await invite(b, a, T("11:00", "11"), T("12:00", "11"));
    await env.DB.prepare("UPDATE direct_invites SET expires_at = ?2 WHERE id = ?1").bind(expiring, h.clock.now + 20 * MIN).run();
    await tick(15 * MIN);
    h.google.state.busy = [busy(T("13:00", "11"), T("14:00", "11"))];
    await syncConnection(h.ctx, a.id, "google");
    await tick(MIN);
    await u.advance(0, a, b);
    const after = await invite(b, a, T("11:30", "11"), T("12:30", "11"));
    await tick(10 * MIN);
    await u.advance(0, a, b);
    await deliver("AvailabilityCancelledByCalendar", a.id);
    expect(await inviteStatus(b, after)).toBe("pending");
    expect(await inviteStatus(b, expiring)).toBe("expired");
  });
});

describe("成立した予定は Google に自動で書かない。前に書いた予定の後始末だけ（T-59「振る舞い 4.」）", () => {
  /** a と b の成立した予定（誘いの「行く」） */
  async function meetupOf(a: User, b: User, startsAt = T("11:00", "11"), endsAt = T("13:00", "11")) {
    await u.befriend(a, b);
    const res = await u.call("POST", "/api/v1/direct-invites", {
      token: a.token,
      body: { recipientId: b.id, startsAt, endsAt, area: "渋谷", message: "ひみつのひとこと" },
    });
    const id = ((await res.json()) as { id: string }).id;
    const accepted = await u.call("POST", `/api/v1/direct-invites/${id}/responses`, { token: b.token, body: { response: "accept" } });
    return ((await accepted.json()) as { meetupId: string }).meetupId;
  }

  /** 前に「ここ暇」カレンダーを作り、予定を書いていた連携にする */
  async function legacyCalendar(who: User, meetupIds: string[]) {
    const calendarId = `cal-legacy-${who.id}`;
    h.google.seedLegacyCalendar(calendarId, meetupIds);
    await env.DB.prepare("UPDATE calendar_connections SET calendar_id = ?2 WHERE user_id = ?1").bind(who.id, calendarId).run();
    return calendarId;
  }

  const eventId = (meetupId: string) => `kh${meetupId.replace(/-/g, "")}`;
  const calendarCalls = () => h.google.state.requests.filter((r) => r.path.startsWith("/calendar/v3/calendars"));

  it("MeetupConfirmed・CalendarConnected では Google を呼ばず、カレンダーも作らない", async () => {
    const a = await authenticated();
    const b = await authenticated("べに");
    await connect(a);
    await connect(b);
    const meetupId = await meetupOf(a, b);
    h.google.state.requests.length = 0;
    await deliver("MeetupConfirmed", meetupId);
    await deliver("CalendarConnected", a.id);
    expect(h.google.state.requests).toHaveLength(0);
    expect(h.google.state.calendars.size).toBe(0);
    expect((await connectionRow(a))?.calendar_id).toBeNull();
  });

  it("キャンセル：calendar_id のある人だけ、その予定を消す。ない人には何もしない。2回届いても同じ", async () => {
    const a = await authenticated();
    const b = await authenticated("べに");
    await connect(a);
    await connect(b);
    const meetupId = await meetupOf(a, b);
    const calendarId = await legacyCalendar(a, [meetupId]);
    h.google.state.requests.length = 0;
    await u.call("POST", `/api/v1/meetups/${meetupId}/cancel`, { token: a.token });
    await deliver("MeetupCancelled", meetupId);
    await deliver("MeetupCancelled", meetupId);
    expect(h.google.liveEvents()).toHaveLength(0);
    const calls = calendarCalls();
    expect(calls).toHaveLength(2);
    for (const r of calls) {
      expect(r.method).toBe("DELETE");
      expect(r.path).toBe(`/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${eventId(meetupId)}`);
    }
  });

  it("退会した参加者（後始末の段の前）のカレンダーは触らない。退会していない人の分だけ消す（T-16）", async () => {
    const a = await authenticated();
    const b = await authenticated("べに");
    await connect(a);
    await connect(b);
    const meetupId = await meetupOf(a, b);
    const calendarOfA = await legacyCalendar(a, [meetupId]);
    await legacyCalendar(b, [meetupId]);
    await u.call("POST", `/api/v1/meetups/${meetupId}/cancel`, { token: a.token });
    // 入口を止める段の users の更新だけを再現する（連携の行と更新用トークンは残っている）
    await env.DB.prepare("UPDATE users SET withdrawn_at = ?2 WHERE id = ?1").bind(b.id, h.clock.now).run();
    h.google.state.requests.length = 0;
    await deliver("MeetupCancelled", meetupId);
    const calls = calendarCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.path).toBe(`/calendar/v3/calendars/${encodeURIComponent(calendarOfA)}/events/${eventId(meetupId)}`);
    // b の分は残る（後始末の段が「ここ暇」カレンダーごと消す）
    expect(h.google.liveEvents()).toHaveLength(1);
  });

  it("書いていない予定の削除（410）は成功で calendar_id を残す。解除した人には何もしない", async () => {
    const a = await authenticated();
    const b = await authenticated("べに");
    await connect(a);
    await connect(b);
    const meetupId = await meetupOf(a, b);
    await legacyCalendar(a, []);
    await legacyCalendar(b, [meetupId]);
    await u.call("DELETE", "/api/v1/calendar/connections/google", { token: b.token });
    await u.call("POST", `/api/v1/meetups/${meetupId}/cancel`, { token: a.token });
    await expect(deliver("MeetupCancelled", meetupId)).resolves.toBeUndefined();
    expect((await connectionRow(a))?.calendar_id).toBe(`cal-legacy-${a.id}`);
    // 解除した b の分は残る（解除後はこちらから消さない）
    expect(h.google.liveEvents()).toHaveLength(1);
  });

  it("カレンダーそのものがない（404）ときも成功で、calendar_id を残す（予定がないのかカレンダーがないのかを区別できない）", async () => {
    const a = await authenticated();
    const b = await authenticated("べに");
    await connect(a);
    const meetupId = await meetupOf(a, b);
    // 偽の Google にないカレンダーの ID を持つ連携
    await env.DB.prepare("UPDATE calendar_connections SET calendar_id = 'cal-gone' WHERE user_id = ?1").bind(a.id).run();
    await u.call("POST", `/api/v1/meetups/${meetupId}/cancel`, { token: a.token });
    h.google.state.requests.length = 0;
    await expect(deliver("MeetupCancelled", meetupId)).resolves.toBeUndefined();
    expect(h.google.state.requests.map((r) => `${r.method} ${r.path}`)).toContain(`DELETE /calendar/v3/calendars/cal-gone/events/${eventId(meetupId)}`);
    expect((await connectionRow(a))?.calendar_id).toBe("cal-gone");
  });

  it("募集の予定から抜けた人の予定だけを消し、残りの人の予定は触らない（タイトルを書き直さない）", async () => {
    const owner = await authenticated("あき");
    const f1 = await authenticated("べに");
    const f2 = await authenticated("ちさ");
    await u.befriend(owner, f1);
    await u.befriend(owner, f2);
    for (const who of [owner, f1, f2]) await connect(who);
    const created = await u.call("POST", "/api/v1/broadcasts", {
      token: owner.token,
      body: { recipientIds: [f1.id, f2.id], startsAt: T("11:00", "11"), endsAt: T("13:00", "11") },
    });
    const broadcastId = ((await created.json()) as { id: string }).id;
    await u.call("POST", `/api/v1/broadcasts/${broadcastId}/responses`, { token: f1.token });
    await u.call("POST", `/api/v1/broadcasts/${broadcastId}/responses`, { token: f2.token });
    const decided = await u.call("POST", `/api/v1/broadcasts/${broadcastId}/decide`, { token: owner.token });
    const meetupId = ((await decided.json()) as { meetupId: string }).meetupId;
    for (const who of [owner, f1, f2]) await legacyCalendar(who, [meetupId]);
    h.google.state.requests.length = 0;
    await u.call("POST", `/api/v1/meetups/${meetupId}/cancel`, { token: f2.token });
    await deliver("MeetupLeft", meetupId);
    expect(h.google.liveEvents().map((e) => e.calendarId).sort()).toEqual([`cal-legacy-${owner.id}`, `cal-legacy-${f1.id}`].sort());
    expect(calendarCalls()).toHaveLength(1);
    expect(calendarCalls()[0]?.method).toBe("DELETE");
  });

  it("上限以外の403なら calendar_id を外し、カレンダーを作り直さない。上限の403は一時的な失敗", async () => {
    const a = await authenticated();
    const b = await authenticated("べに");
    await connect(a);
    const meetupId = await meetupOf(a, b);
    const calendarId = await legacyCalendar(a, [meetupId]);
    await u.call("POST", `/api/v1/meetups/${meetupId}/cancel`, { token: a.token });
    const path = `DELETE /calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${eventId(meetupId)}`;

    const original = h.google.handle;
    const limited = vi.spyOn(h.google, "handle").mockImplementation(async (url, init) =>
      (init?.method ?? "GET") === "DELETE"
        ? Response.json({ error: { errors: [{ reason: "rateLimitExceeded" }] } }, { status: 403 })
        : original(url, init),
    );
    await expect(deliver("MeetupCancelled", meetupId)).rejects.toThrow();
    expect((await connectionRow(a))?.calendar_id).toBe(calendarId);
    limited.mockRestore();

    h.google.state.failNext.set(path, 403);
    h.google.state.requests.length = 0;
    h.jobs.length = 0;
    await deliver("MeetupCancelled", meetupId);
    expect((await connectionRow(a))?.calendar_id).toBeNull();
    expect(h.google.state.requests.some((r) => r.method === "POST" && r.path.startsWith("/calendar/v3/calendars"))).toBe(false);
    // 書き直しのメッセージ（CalendarConnected）を送らない
    expect(h.jobs.some((j) => j.kind === "outbox" && j.type === "CalendarConnected")).toBe(false);
  });
});

describe("退会した人の連携（T-16「退会した人を扱わない処理」）", () => {
  /** 入口を止める段だけを進める（後始末の UserWithdrew は流さない。連携の行と更新用トークンが残っている間） */
  async function withdraw(who: User) {
    // 直前のログイン（10分以内）を満たすよう、セッションの作成時刻を今にする
    await env.DB.prepare("UPDATE sessions SET created_at = ?2 WHERE user_id = ?1").bind(who.id, h.clock.now).run();
    const res = await u.call("POST", "/api/v1/me/withdrawal", {
      token: who.token,
      body: { confirm: "withdraw" },
      cookie: `__Host-kh_rt=${who.refreshToken}`,
    });
    expect(res.status).toBe(204);
    expect((await connectionRow(who))?.status).toBe("active");
  }

  it("退会より前に割り当てた確認が退会のあとに届いても、権利を取らず Google を呼ばない", async () => {
    const a = await authenticated();
    await u.advance(MIN, a);
    await connect(a);
    expect(await syncConnection(h.ctx, a.id, "google")).toBe("recorded");
    const before = await connectionRow(a);
    await tick(15 * MIN);
    await withdraw(a);
    const count = h.google.state.requests.length;
    await handleJob(h.ctx, { kind: "calendar_sync", userId: a.id, provider: "google" });
    expect(await syncConnection(h.ctx, a.id, "google")).toBe("skipped");
    expect(h.google.state.requests.length).toBe(count);
    const after = await env.DB.prepare("SELECT sync_lease_until, busy_snapshot FROM calendar_connections WHERE user_id = ?1")
      .bind(a.id)
      .first<{ sync_lease_until: number | null; busy_snapshot: string | null }>();
    expect(after).toEqual({ sync_lease_until: null, busy_snapshot: before?.busy_snapshot ?? null });
  });

  it("確認の途中で退会したら、記録を進めず何も取り消さない", async () => {
    const a = await authenticated();
    await u.call("POST", "/api/v1/availabilities", { token: a.token, body: { date: "2026-10-11", preset: "night" } });
    await u.advance(MIN, a);
    await connect(a);
    expect(await syncConnection(h.ctx, a.id, "google")).toBe("recorded");
    const before = await connectionRow(a);
    await tick(15 * MIN);
    h.google.state.busy = [busy(T("11:00", "11"), T("12:00", "11"))];
    // freeBusy の応答の間に退会する（入口を止める段の users の更新だけを再現する）
    h.google.state.freeBusyOverride = async () => {
      await env.DB.prepare("UPDATE users SET withdrawn_at = ?2 WHERE id = ?1").bind(a.id, h.clock.now).run();
      return Response.json({ calendars: { primary: { busy: h.google.state.busy } } });
    };
    await syncConnection(h.ctx, a.id, "google");
    expect((await connectionRow(a))?.busy_snapshot).toBe(before?.busy_snapshot);
    expect(await outbox("AvailabilityCancelledByCalendar", a.id)).toHaveLength(0);
  });

  it("カレンダーの空きは、退会のあとはアクセストークンが残っていても401で、Google を呼ばない（T-48「4.」）", async () => {
    const a = await authenticated();
    await connect(a);
    const count = h.google.state.requests.length;
    await withdraw(a);
    const res = await u.call("GET", `/api/v1/calendar/free-slots?from=${T("00:00")}&to=${T("00:00", "12")}`, { token: a.token });
    expect(res.status).toBe(401);
    expect(h.google.state.requests.length).toBe(count);
  });

  it("退会のあとに invalid_grant が返っても、needs_reauth にせず CalendarReauthRequired を書かない", async () => {
    const a = await authenticated();
    await connect(a);
    const row = await calendarRepo.findConnection(env.DB, a.id, "google");
    await withdraw(a);
    for (let n = 0; n <= h.google.state.refreshCounter; n++) h.google.state.revoked.add(`refresh-${n}`);
    // 退会の前に読んだ行で、トークンを取りに行った場合（同時に進んでいた処理）
    await expect(accessTokenFor(h.ctx, row!)).rejects.toBeInstanceOf(ReauthRequired);
    expect((await connectionRow(a))?.status).toBe("active");
    expect(await outbox("CalendarReauthRequired", a.id)).toHaveLength(0);
  });

  it("退会していない人は今までどおり（他人の退会に影響されない）", async () => {
    const a = await authenticated();
    const b = await authenticated("べに");
    await connect(a);
    await connect(b);
    await withdraw(b);
    const res = await u.call("GET", `/api/v1/calendar/free-slots?from=${T("00:00")}&to=${T("00:00", "12")}`, { token: a.token });
    expect(freeSlotsSchema.parse(await res.json()).status).toBe("ok");
    expect(await syncConnection(h.ctx, a.id, "google")).toBe("recorded");
  });
});

describe("outbox を Queue に流す", () => {
  it("処理する型だけを送り、送ってから処理済みにする。知らない型は未処理のまま", async () => {
    const a = await authenticated();
    await connect(a);
    const unknownId = crypto.randomUUID();
    await env.DB.prepare("INSERT INTO outbox (id, type, payload, created_at) VALUES (?1, 'SomethingElse', '{}', ?2)")
      .bind(unknownId, h.clock.now)
      .run();
    h.jobs.length = 0;
    // 1回に最大100件なので、この人の行が送られるまで何回か流す
    for (let n = 0; n < 30 && (await outbox("CalendarConnected", a.id))[0]?.processedAt === null; n++) {
      await dispatchOutbox(h.ctx);
    }
    expect(h.jobs.some((j) => j.kind === "outbox" && j.type === "CalendarConnected" && j.payload.includes(a.id))).toBe(true);
    expect(h.jobs.some((j) => j.kind === "outbox" && (j.type as string) === "SomethingElse")).toBe(false);
    expect((await outbox("CalendarConnected", a.id))[0]?.processedAt).toBe(h.clock.now);
    const other = await env.DB.prepare("SELECT processed_at FROM outbox WHERE id = ?1").bind(unknownId).first<{ processed_at: number | null }>();
    expect(other?.processed_at).toBeNull();
  });

  it("100件ずつ流す。処理済みにする SQL は値100個の制限に収まる（1回の実行で繰り返すのは docs/specs/T-12-data-growth.md）", async () => {
    const ids = Array.from({ length: 120 }, () => crypto.randomUUID());
    await env.DB.batch(
      ids.map((id, n) =>
        env.DB.prepare("INSERT INTO outbox (id, type, payload, created_at) VALUES (?1, 'MeetupLeft', ?2, ?3)").bind(
          id,
          JSON.stringify({ meetupId: crypto.randomUUID() }),
          -1000 + n,
        ),
      ),
    );
    h.jobs.length = 0;
    expect(await dispatchOutbox(h.ctx)).toBe(120);
    expect(h.jobs).toHaveLength(120);
    const done = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM outbox WHERE id IN (SELECT value FROM json_each(?1)) AND processed_at IS NOT NULL",
    )
      .bind(JSON.stringify(ids))
      .first<{ n: number }>();
    expect(done?.n).toBe(120);
  });

  it("送れなければ未処理のまま残り、次の実行で送り直す", async () => {
    const a = await authenticated();
    await connect(a);
    const failing = {
      ...h.bindings,
      JOBS: {
        sendBatch: async () => {
          throw new Error("queue down");
        },
      } as unknown as Queue<never>,
    };
    await expect(dispatchOutbox({ env: failing, deps: h.deps })).rejects.toThrow();
    expect((await outbox("CalendarConnected", a.id))[0]?.processedAt).toBeNull();
    // 1回に最大100件。何回か流せば、この人の行も送られる
    for (let n = 0; n < 20 && (await outbox("CalendarConnected", a.id))[0]?.processedAt === null; n++) {
      await dispatchOutbox(h.ctx);
    }
    expect((await outbox("CalendarConnected", a.id))[0]?.processedAt).not.toBeNull();
  });

  it("期限切れの state と .ics のトークンを掃除する", async () => {
    const a = await authenticated();
    await authorize(a);
    h.clock.now += 11 * MIN;
    await runScheduled("* * * * *", h.bindings, h.deps);
    const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM calendar_oauth_states WHERE user_id = ?1").bind(a.id).first<{ n: number }>();
    expect(left?.n).toBe(0);
  });

  it("知らない型は何もせずに受け取る", async () => {
    await expect(handleJob(h.ctx, { kind: "outbox", id: "x", type: "FriendshipEstablished", payload: "{}" })).resolves.toBeUndefined();
  });
});

describe(".ics", () => {
  async function meetup() {
    const a = await authenticated();
    const b = await authenticated("べに");
    await u.befriend(a, b);
    const res = await u.call("POST", "/api/v1/direct-invites", {
      token: a.token,
      body: { recipientId: b.id, startsAt: T("11:00", "11"), endsAt: T("13:00", "11"), area: "渋谷;駅,前" },
    });
    const id = ((await res.json()) as { id: string }).id;
    const accepted = await u.call("POST", `/api/v1/direct-invites/${id}/responses`, { token: b.token, body: { response: "accept" } });
    return { a, b, meetupId: ((await accepted.json()) as { meetupId: string }).meetupId };
  }
  const link = (who: User, id: string) => u.call("POST", `/api/v1/meetups/${id}/ics-links`, { token: who.token });

  it("参加者はリンクを発行して取得できる。中身とヘッダー", async () => {
    const { a, meetupId } = await meetup();
    const res = await link(a, meetupId);
    expect(res.status).toBe(200);
    const body = icsLinkSchema.parse(await res.json());
    expect(body.expiresAt).toBe(new Date(h.clock.now + 5 * MIN).toISOString());
    const path = new URL(body.url).pathname;
    expect(path).toMatch(/^\/api\/v1\/ics\/[A-Za-z0-9_-]{43}$/);
    const ics = await h.request(path);
    expect(ics.status).toBe(200);
    expect(ics.headers.get("Content-Type")).toBe("text/calendar; charset=utf-8");
    expect(ics.headers.get("Content-Disposition")).toBe(`attachment; filename="kokohima-${meetupId}.ics"`);
    expect(ics.headers.get("Cache-Control")).toBe("no-store");
    expect(ics.headers.get("Referrer-Policy")).toBe("no-referrer");
    const text = await ics.text();
    expect(text).toContain(`UID:${meetupId}@kokohima`);
    expect(text).toContain("DTSTART:20261011T110000Z");
    expect(text).toContain("SUMMARY:ここ暇：べに");
    expect(text).toContain("LOCATION:渋谷\\;駅\\,前");
    expect(text).toContain("STATUS:CONFIRMED");
    // 期限内なら2回読める
    expect((await h.request(path)).status).toBe(200);
    // トークンはハッシュだけを保存する
    const token = path.split("/").at(-1) ?? "";
    const stored = await env.DB.prepare("SELECT COUNT(*) AS n FROM ics_tokens WHERE token_hash = ?1").bind(token).first<{ n: number }>();
    expect(stored?.n).toBe(0);
  });

  it("キャンセル済みは STATUS:CANCELLED", async () => {
    const { a, meetupId } = await meetup();
    await u.call("POST", `/api/v1/meetups/${meetupId}/cancel`, { token: a.token });
    const path = new URL(icsLinkSchema.parse(await (await link(a, meetupId)).json()).url).pathname;
    const text = await (await h.request(path)).text();
    expect(text).toContain("STATUS:CANCELLED");
    expect(text).toContain("SEQUENCE:1");
  });

  it("参加者でない・存在しない・期限切れ・壊れたトークンは同じ404", async () => {
    const { a, meetupId } = await meetup();
    const stranger = await authenticated("よそ");
    const notFound = async (res: Response) => {
      expect(res.status).toBe(404);
      const json = (await res.json()) as Record<string, unknown>;
      return JSON.stringify({ ...json, requestId: null });
    };
    const bodies = [
      await notFound(await link(stranger, meetupId)),
      await notFound(await link(a, crypto.randomUUID())),
      await notFound(await link(a, "not-a-uuid")),
    ];
    const path = new URL(icsLinkSchema.parse(await (await link(a, meetupId)).json()).url).pathname;
    h.clock.now += 5 * MIN;
    bodies.push(await notFound(await h.request(path)));
    bodies.push(await notFound(await h.request("/api/v1/ics/short")));
    expect(new Set(bodies).size).toBe(1);
    expect((await u.call("POST", `/api/v1/meetups/${meetupId}/ics-links`)).status).toBe(401);
  });

  it("募集の予定から抜けた人はリンクを発行できず、発行後に抜けたら取得できない", async () => {
    const owner = await authenticated("あき");
    const f1 = await authenticated("べに");
    const f2 = await authenticated("ちさ");
    await u.befriend(owner, f1);
    await u.befriend(owner, f2);
    const created = await u.call("POST", "/api/v1/broadcasts", {
      token: owner.token,
      body: { recipientIds: [f1.id, f2.id], startsAt: T("11:00", "11"), endsAt: T("13:00", "11") },
    });
    const broadcastId = ((await created.json()) as { id: string }).id;
    await u.call("POST", `/api/v1/broadcasts/${broadcastId}/responses`, { token: f1.token });
    await u.call("POST", `/api/v1/broadcasts/${broadcastId}/responses`, { token: f2.token });
    const decided = await u.call("POST", `/api/v1/broadcasts/${broadcastId}/decide`, { token: owner.token });
    const meetupId = ((await decided.json()) as { meetupId: string }).meetupId;
    const path = new URL(icsLinkSchema.parse(await (await link(f2, meetupId)).json()).url).pathname;
    await u.call("POST", `/api/v1/meetups/${meetupId}/cancel`, { token: f2.token });
    expect((await h.request(path)).status).toBe(404);
    expect((await link(f2, meetupId)).status).toBe(404);
    expect((await link(f1, meetupId)).status).toBe(200);
  });
});

describe("ログ", () => {
  it("確認・解除・consumer の失敗のログに、トークン・payload の中身が出ない", async () => {
    const log = vi.spyOn(console, "log");
    const err = vi.spyOn(console, "error");
    // job_failed・job_dead_lettered は warn で出す（docs/specs/T-13-monitoring.md「3.」）
    const warn = vi.spyOn(console, "warn");
    const a = await authenticated();
    const b = await authenticated("べに");
    await u.befriend(a, b);
    await connect(a);
    await syncConnection(h.ctx, a.id, "google");
    h.google.state.failNext.set("POST /calendar/v3/freeBusy", 500);
    await tick(15 * MIN);
    await syncConnection(h.ctx, a.id, "google").catch(() => {});
    // consumer は outbox の行から payload を読む（T-48「5.」）。壊れた payload の行で失敗させる
    await env.DB.prepare("INSERT INTO outbox (id, type, payload, created_at) VALUES (?1, 'AvailabilityCancelledByCalendar', ?2, ?3)")
      .bind("0f8b6a4e-1c2d-4e5f-8a9b-0c1d2e3f4a5b", '{"userId":"secret-user"}', h.clock.now)
      .run();
    const message = {
      body: { kind: "outbox" as const, id: "0f8b6a4e-1c2d-4e5f-8a9b-0c1d2e3f4a5b", type: "AvailabilityCancelledByCalendar", payload: "{}" },
      attempts: 6,
      ack: vi.fn(),
      retry: vi.fn(),
    };
    const { handleBatch } = await import("../jobs/consumer");
    await handleBatch(h.ctx, { messages: [message] } as unknown as MessageBatch<never>);
    expect(message.retry).toHaveBeenCalled();
    await u.call("DELETE", "/api/v1/calendar/connections/google", { token: a.token });
    const logged = [...log.mock.calls, ...err.mock.calls, ...warn.mock.calls].flat().join("\n");
    expect(warn.mock.calls.flat().join("\n")).toContain("job_dead_lettered");
    // 許可リストで項目が落ちていない（docs/specs/T-64-log-allowlist.md「2.」）
    expect(warn.mock.calls.flat().join("\n")).not.toContain("rejectedFields");
    expect(logged).not.toMatch(/secret-user|refresh-|access-|v1\.cal-1|Bearer/);
    log.mockRestore();
    err.mockRestore();
    warn.mockRestore();
  });
});

describe("Google へのリクエスト", () => {
  it("呼ぶのは許可した経路だけ（予定の一覧・取得・作成・更新、カレンダーの一覧・作成を呼ばない。T-59）", async () => {
    const a = await authenticated();
    const b = await authenticated("べに");
    await connect(a);
    await u.befriend(a, b);
    await u.call("POST", "/api/v1/availabilities", { token: a.token, body: { date: "2026-10-11", preset: "night" } });
    await u.call("GET", `/api/v1/calendar/free-slots?from=${T("00:00")}&to=${T("00:00", "12")}`, { token: a.token });
    await syncConnection(h.ctx, a.id, "google");
    const res = await u.call("POST", "/api/v1/direct-invites", {
      token: b.token,
      body: { recipientId: a.id, startsAt: T("02:00", "12"), endsAt: T("03:00", "12") },
    });
    const id = ((await res.json()) as { id: string }).id;
    const accepted = await u.call("POST", `/api/v1/direct-invites/${id}/responses`, { token: a.token, body: { response: "accept" } });
    const meetupId = ((await accepted.json()) as { meetupId: string }).meetupId;
    // 前に作った「ここ暇」カレンダーがある人（T-59 より前の連携）
    h.google.seedLegacyCalendar("cal-legacy", [meetupId]);
    await env.DB.prepare("UPDATE calendar_connections SET calendar_id = 'cal-legacy' WHERE user_id = ?1").bind(a.id).run();
    await deliver("MeetupConfirmed", meetupId);
    await u.call("POST", `/api/v1/meetups/${meetupId}/cancel`, { token: a.token });
    await deliver("MeetupCancelled", meetupId);
    await u.call("DELETE", "/api/v1/calendar/connections/google", { token: a.token });

    const allowed = [
      /^POST oauth2\.googleapis\.com\/token$/,
      /^POST oauth2\.googleapis\.com\/revoke$/,
      /^POST www\.googleapis\.com\/calendar\/v3\/freeBusy$/,
      /^DELETE www\.googleapis\.com\/calendar\/v3\/calendars\/[^/]+$/,
      /^DELETE www\.googleapis\.com\/calendar\/v3\/calendars\/[^/]+\/events\/kh[0-9a-v]+$/,
    ];
    const seen = h.google.state.requests.map((r) => `${r.method} ${new URL(r.url).host}${r.path}`);
    expect(seen.length).toBeGreaterThan(0);
    for (const s of seen) expect(allowed.some((re) => re.test(s)), s).toBe(true);
    for (const r of h.google.state.requests.filter((r) => r.path.endsWith("/freeBusy"))) {
      expect((JSON.parse(r.body) as { items: unknown }).items).toEqual([{ id: "primary" }]);
    }
  });
});

describe("カレンダーの空きのキャッシュ（T-10）", () => {
  const range = `from=${T("00:00")}&to=${T("00:00", "12")}`;
  const get = async (who: User, q = range, bindings = h.bindings) =>
    h.app.request(`/api/v1/calendar/free-slots?${q}`, { headers: { Authorization: `Bearer ${who.token}` } }, bindings);
  const freeBusyCalls = () => h.google.state.requests.filter((r) => r.path.endsWith("/freeBusy")).length;
  const slotsOf = async (res: Response) => freeSlotsSchema.parse(await res.json()).items.map((i) => `${i.date} ${i.preset}`);

  it("5分以内に続けて開くと freeBusy は1回。ここ暇を作った直後は候補が変わる", async () => {
    const a = await authenticated();
    await connect(a);
    const before = freeBusyCalls();
    const first = await slotsOf(await get(a));
    // 範囲の端でない枠を作る（端の枠だと freeBusy の範囲が変わって別のキーになる）
    await u.call("POST", "/api/v1/availabilities", { token: a.token, body: { date: "2026-10-10", preset: "night" } });
    const second = await slotsOf(await get(a));
    expect(freeBusyCalls() - before).toBe(1);
    expect(first).toContain("2026-10-10 night");
    expect(second).not.toContain("2026-10-10 night");
    // キャッシュは時刻だけ（予定の中身は入らない）
    const { env: workerEnv } = await import("cloudflare:workers");
    const keys = await workerEnv.CACHE?.list({ prefix: `freebusy:v1:${a.id}:` });
    expect(keys?.keys.length).toBeGreaterThan(0);
    for (const k of keys?.keys ?? []) {
      const value = await workerEnv.CACHE?.get(k.name);
      expect(value).not.toMatch(/summary|title|location|attendee/i);
    }
  });

  it("プリセットを変えると（freeBusy の範囲が変わり）取り直す", async () => {
    const a = await authenticated();
    await connect(a);
    await get(a);
    const before = freeBusyCalls();
    await u.call("PUT", "/api/v1/me/presets", {
      token: a.token,
      body: { day: { start: "10:00", end: "15:00" }, evening: { start: "16:00", end: "19:00" }, night: { start: "19:00", end: "23:30" } },
    });
    await get(a);
    expect(freeBusyCalls() - before).toBe(1);
  });

  it("つなぎ直したあとは前の連携の埋まりを使わない。別の利用者に、ほかの人の埋まりが返らない", async () => {
    const a = await authenticated();
    const b = await authenticated("べに");
    await connect(a);
    await get(a);
    const before = freeBusyCalls();
    await u.call("DELETE", "/api/v1/calendar/connections/google", { token: a.token });
    await tick(MIN);
    await connect(a);
    await get(a);
    expect(freeBusyCalls() - before).toBe(1);
    await connect(b);
    const beforeB = freeBusyCalls();
    await get(b);
    expect(freeBusyCalls() - beforeB).toBe(1);
  });

  it("KV には5分（expirationTtl: 300）で書く。キーに利用者・連携の connected_at・実際の範囲が入る", async () => {
    const a = await authenticated();
    await connect(a);
    const puts: { key: string; ttl: number | undefined }[] = [];
    const { env: workerEnv } = await import("cloudflare:workers");
    const real = workerEnv.CACHE as KVNamespace;
    const spy = {
      get: (key: string, type: "json") => real.get(key, type),
      put: (key: string, value: string, opts?: KVNamespacePutOptions) => {
        puts.push({ key, ttl: opts?.expirationTtl });
        return real.put(key, value, opts);
      },
    } as unknown as KVNamespace;
    await get(a, range, { ...h.bindings, CACHE: spy });
    const connectedAt = (await connectionRow(a))?.connected_at;
    expect(puts).toHaveLength(1);
    expect(puts[0]?.ttl).toBe(300);
    expect(puts[0]?.key).toMatch(new RegExp(`^freebusy:v1:${a.id}:${connectedAt}:\\d+:\\d+$`));
  });

  it("KV が読めなくても書けなくても、候補を返す", async () => {
    const a = await authenticated();
    await connect(a);
    const broken = {
      get: async () => {
        throw new Error("kv down");
      },
      put: async () => {
        throw new Error("kv down");
      },
    } as unknown as KVNamespace;
    const res = await get(a, range, { ...h.bindings, CACHE: broken });
    expect(res.status).toBe(200);
    expect(freeSlotsSchema.parse(await res.json()).status).toBe("ok");
  });
});
