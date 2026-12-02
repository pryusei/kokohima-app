import { env } from "cloudflare:workers";
import { RETENTION } from "@kokohima/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cookieValue, createHarness, ORIGIN } from "../../test/identity-harness";
import { makeUsers, type User } from "../../test/users";
import { setSharing } from "../availability/application/sharing";
import { createSession } from "../identity/application/auth";
import { completeWithdrawal } from "../identity/application/withdrawal";
import { db as identityDb, findOrCreateUser, revokeAllSessions } from "../identity/infra/repository";
import { cleanupExpired, CLEANUP_BATCH } from "../jobs/dispatch";
import { AUDIT_EVENTS_RETENTION_MS, auditStatement } from "./audit";

// 監査ログ（docs/specs/T-63-audit-log.md）。時計は 2026-10-10T00:00:00Z。
// テストの間で DB は共有されるので、関係する利用者の ID で絞って読む。
// トリガーはデータベースの時計（strftime('now')）で判定するので、トリガーと掃除のテストの行は Date.now() を基準に作る

let h: Awaited<ReturnType<typeof createHarness>>;
let u: ReturnType<typeof makeUsers>;

beforeEach(async () => {
  h = await createHarness();
  u = makeUsers(h);
});

afterEach(() => {
  vi.restoreAllMocks();
});

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const uniq = () => `sub-${crypto.randomUUID()}`;

type AuditRow = {
  action: string;
  actor_id: string;
  session_id: string | null;
  subject_id: string | null;
  provider: string | null;
  reason: string | null;
  visible: number | null;
  occurred_at: number;
};

const rowsOf = async (actorId: string) =>
  (
    await env.DB.prepare(
      `SELECT action, actor_id, session_id, subject_id, provider, reason, visible, occurred_at
       FROM audit_events WHERE actor_id = ? ORDER BY occurred_at, rowid`,
    )
      .bind(actorId)
      .all<AuditRow>()
  ).results;

const actionsOf = async (actorId: string) => (await rowsOf(actorId)).map((r) => r.action);

const sessionsOf = async (userId: string) =>
  (await env.DB.prepare("SELECT id FROM sessions WHERE user_id = ? ORDER BY created_at, rowid").bind(userId).all<{ id: string }>())
    .results.map((r) => r.id);

const meId = async (accessToken: string) =>
  ((await (await u.call("GET", "/api/v1/me", { token: accessToken })).json()) as { id: string }).id;

const logout = (refreshToken: string) =>
  h.request("/api/v1/auth/logout", { method: "POST", headers: { Origin: ORIGIN, Cookie: `__Host-kh_rt=${refreshToken}` } });

const logoutAll = (accessToken: string) =>
  h.request("/api/v1/auth/logout-all", { method: "POST", headers: { Origin: ORIGIN, Authorization: `Bearer ${accessToken}` } });

const withdraw = (who: User) =>
  u.call("POST", "/api/v1/me/withdrawal", { token: who.token, body: { confirm: "withdraw" }, cookie: `__Host-kh_rt=${who.refreshToken}` });

const share = (who: User, friend: User, sharesMyAvailability: boolean) =>
  u.call("PATCH", `/api/v1/friends/${friend.id}`, { token: who.token, body: { sharesMyAvailability } });

async function authorizeCalendar(who: User) {
  const res = await u.call("POST", "/api/v1/calendar/google/authorizations", { token: who.token });
  expect(res.status).toBe(200);
  const url = new URL(((await res.json()) as { authorizeUrl: string }).authorizeUrl);
  return { state: url.searchParams.get("state") ?? "", binding: cookieValue(res, "__Host-kh_cal") ?? "" };
}

const calendarCallback = (a: { state: string; binding: string }) =>
  h.request(`/api/v1/calendar/google/callback?${new URLSearchParams({ code: "auth-code", state: a.state })}`, {
    headers: { Cookie: `__Host-kh_cal=${a.binding}` },
  });

async function connectCalendar(who: User) {
  const res = await calendarCallback(await authorizeCalendar(who));
  expect(res.headers.get("Location")).toBe("https://app.test/settings/calendar?calendar=connected");
}

const disconnectCalendar = (who: User) => u.call("DELETE", "/api/v1/calendar/connections/google", { token: who.token });

/** 直接足す行（トリガー・掃除のテスト用。アプリのコードではない） */
async function insertRow(occurredAt: number, actorId = `actor-${crypto.randomUUID()}`) {
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO audit_events (id, occurred_at, action, actor_id) VALUES (?1, ?2, 'account_withdrawn', ?3)")
    .bind(id, occurredAt, actorId)
    .run();
  return { id, actorId };
}

const exists = async (id: string) =>
  (await env.DB.prepare("SELECT 1 AS x FROM audit_events WHERE id = ?").bind(id).first()) !== null;

describe("ログイン（session_started）", () => {
  it.each(["google", "apple", "line"] as const)("%s でログインすると、作ったセッションとログインの方法で1行", async (provider) => {
    const r = await h.login(provider, uniq());
    const id = await meId(r.accessToken);
    const [sessionId] = await sessionsOf(id);
    expect(await rowsOf(id)).toEqual([
      {
        action: "session_started",
        actor_id: id,
        session_id: sessionId,
        subject_id: null,
        provider,
        reason: null,
        visible: null,
        occurred_at: h.clock.now,
      },
    ]);
  });

  it("E2E 用のログイン（createSession の e2e）でも1行", async () => {
    const { userId } = await findOrCreateUser(identityDb(env.DB), "e2e", `e2e-${crypto.randomUUID()}`, null, h.clock.now, "other");
    expect(await createSession(h.ctx, userId, "e2e", "Mozilla/5.0")).not.toBeNull();
    const [sessionId] = await sessionsOf(userId);
    expect(await rowsOf(userId)).toMatchObject([{ action: "session_started", session_id: sessionId, provider: "e2e" }]);
  });

  it("更新用トークンの交換は記録しない", async () => {
    const r = await h.login("google", uniq());
    const id = await meId(r.accessToken);
    expect((await h.refresh(r.refreshToken)).status).toBe(200);
    expect(await actionsOf(id)).toEqual(["session_started"]);
  });
});

describe("ログアウト・全端末ログアウト・再利用の失効（sessions_revoked）", () => {
  it("ログアウトで、失効させたセッションと reason=logout の1行。失効済みのセッションのログアウトでは書かない", async () => {
    const r = await h.login("google", uniq());
    const id = await meId(r.accessToken);
    const [sessionId] = await sessionsOf(id);
    h.clock.now += MIN;
    expect((await logout(r.refreshToken)).status).toBe(204);
    expect((await logout(r.refreshToken)).status).toBe(204);
    const rows = await rowsOf(id);
    expect(rows.map((r) => [r.action, r.session_id, r.reason, r.provider])).toEqual([
      ["session_started", sessionId, null, "google"],
      ["sessions_revoked", sessionId, "logout", null],
    ]);
    expect(rows[1]?.occurred_at).toBe(h.clock.now);
  });

  it("全端末ログアウトで、要求したセッションと reason=logout_all の1行だけ（セッションごとには書かない）", async () => {
    const sub = uniq();
    const first = await h.login("google", sub);
    const second = await h.login("google", sub);
    const id = await meId(second.accessToken);
    const [, secondSession] = await sessionsOf(id);
    expect((await logoutAll(second.accessToken)).status).toBe(204);
    expect(await actionsOf(id)).toEqual(["session_started", "session_started", "sessions_revoked"]);
    expect((await rowsOf(id))[2]).toMatchObject({ session_id: secondSession, reason: "logout_all" });
    // 失効させる行がないときは書かない（API は有効なセッションを求めるので、repository を直接呼ぶ）
    expect((await logoutAll(first.accessToken)).status).toBe(401);
    await revokeAllSessions(identityDb(env.DB), { userId: id, sessionId: secondSession ?? "" }, h.clock.now);
    expect(await actionsOf(id)).toHaveLength(3);
  });

  it("再利用の検知で、その系列のセッションと reason=reuse の1行", async () => {
    const r = await h.login("google", uniq());
    const id = await meId(r.accessToken);
    const [sessionId] = await sessionsOf(id);
    const next = await h.refresh(r.refreshToken);
    const latest = cookieValue(await h.refresh(cookieValue(next, "__Host-kh_rt")), "__Host-kh_rt");
    // 2世代前のトークン（次のトークンも使用済み）が使われた
    expect((await h.refresh(r.refreshToken)).status).toBe(401);
    expect((await h.refresh(latest)).status).toBe(401);
    expect((await rowsOf(id)).map((r) => [r.action, r.session_id, r.reason])).toEqual([
      ["session_started", sessionId, null],
      ["sessions_revoked", sessionId, "reuse"],
    ]);
  });
});

describe("カレンダーの連携・解除（calendar_connected・calendar_disconnected）", () => {
  it("連携・連携し直し・解除で1行ずつ。連携は受け口にセッションがないので session_id は NULL、解除は要求したセッション", async () => {
    const a = await u.user("あき");
    const [sessionId] = await sessionsOf(a.id);
    await connectCalendar(a);
    await connectCalendar(a);
    expect((await disconnectCalendar(a)).status).toBe(204);
    const rows = (await rowsOf(a.id)).slice(1);
    expect(rows.map((r) => [r.action, r.session_id, r.provider])).toEqual([
      ["calendar_connected", null, "google"],
      ["calendar_connected", null, "google"],
      ["calendar_disconnected", sessionId, "google"],
    ]);
  });

  it("連携していないときの解除は404で、書かない", async () => {
    const a = await u.user("あき");
    expect((await disconnectCalendar(a)).status).toBe(404);
    await connectCalendar(a);
    expect((await disconnectCalendar(a)).status).toBe(204);
    expect((await disconnectCalendar(a)).status).toBe(404);
    expect(await actionsOf(a.id)).toEqual(["session_started", "calendar_connected", "calendar_disconnected"]);
  });

  it("退会と同時に進んでいた連携の callback では書かない", async () => {
    const a = await u.user("あき");
    const tx = await authorizeCalendar(a);
    expect((await withdraw(a)).status).toBe(204);
    await calendarCallback(tx);
    expect(await actionsOf(a.id)).toEqual(["session_started", "account_withdrawn"]);
  });
});

describe("公開設定（sharing_changed）", () => {
  it("見せない・見せるの変更で、相手と変えたあとの値の1行ずつ。値が同じでも要求ごとに1行", async () => {
    const a = await u.user("あき");
    const b = await u.user("べに");
    await u.befriend(a, b);
    const [sessionId] = await sessionsOf(a.id);
    expect((await share(a, b, false)).status).toBe(200);
    expect((await share(a, b, false)).status).toBe(200);
    expect((await share(a, b, true)).status).toBe(200);
    const rows = (await rowsOf(a.id)).filter((r) => r.action === "sharing_changed");
    expect(rows.map((r) => [r.session_id, r.subject_id, r.visible])).toEqual([
      [sessionId, b.id, 0],
      [sessionId, b.id, 0],
      [sessionId, b.id, 1],
    ]);
    // 相手の側には記録が増えない（actor_id は操作した本人）
    expect(await actionsOf(b.id)).toEqual(["session_started"]);
  });

  it("友達でない相手には書けず、記録も残らない（他人の ID では書けない）", async () => {
    const a = await u.user("あき");
    const stranger = await u.user("しら");
    expect((await share(a, stranger, false)).status).toBe(404);
    expect(await actionsOf(a.id)).toEqual(["session_started"]);
  });

  it("どちらかが退会していたら、公開設定も記録も書かない", async () => {
    const a = await u.user("あき");
    const b = await u.user("べに");
    await u.befriend(a, b);
    const [sessionId = ""] = await sessionsOf(a.id);
    expect((await withdraw(b)).status).toBe(204);
    await setSharing(env.DB, { userId: a.id, sessionId }, b.id, false, h.clock.now);
    expect(await actionsOf(a.id)).toEqual(["session_started"]);
    expect(await env.DB.prepare("SELECT 1 FROM sharing_policies WHERE owner_id = ?").bind(a.id).first()).toBeNull();
  });
});

describe("同じ batch", () => {
  it("変更の文が失敗したら、記録も残らない", async () => {
    const a = await u.user("あき");
    const b = await u.user("べに");
    await u.befriend(a, b);
    vi.spyOn(console, "error").mockImplementation(() => {});
    await env.DB.prepare(
      "CREATE TRIGGER test_fail_sharing BEFORE INSERT ON sharing_policies BEGIN SELECT RAISE(ABORT, 'test'); END",
    ).run();
    try {
      expect((await share(a, b, false)).status).toBe(500);
    } finally {
      await env.DB.prepare("DROP TRIGGER test_fail_sharing").run();
    }
    expect(await actionsOf(a.id)).toEqual(["session_started"]);
  });

  it("記録の文が失敗したら、変更も残らない", async () => {
    const a = await u.user("あき");
    const r = await h.login("google", uniq());
    vi.spyOn(console, "error").mockImplementation(() => {});
    await env.DB.prepare("CREATE TRIGGER test_fail_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'test'); END").run();
    try {
      expect((await logoutAll(a.token)).status).toBe(500);
      expect((await logout(r.refreshToken)).status).toBe(500);
    } finally {
      await env.DB.prepare("DROP TRIGGER test_fail_audit").run();
    }
    // セッションはどれも失効していない
    expect((await u.call("GET", "/api/v1/me", { token: a.token })).status).toBe(200);
    expect((await h.refresh(a.refreshToken)).status).toBe(200);
    expect((await h.refresh(r.refreshToken)).status).toBe(200);
  });
});

describe("中身", () => {
  it("列は ID と決まった値だけ（メールアドレス・名前・IP アドレス・ブラウザの情報・トークンの列はない）", async () => {
    const { results } = await env.DB.prepare("SELECT name FROM pragma_table_info('audit_events') ORDER BY cid").all<{ name: string }>();
    expect(results.map((r) => r.name)).toEqual([
      "id",
      "occurred_at",
      "action",
      "actor_id",
      "session_id",
      "subject_id",
      "provider",
      "reason",
      "visible",
    ]);
  });

  it("メールアドレス・名前・トークンのハッシュ・ブラウザの要約が、どの行にも入らない", async () => {
    const r = await h.login("google", uniq(), { email: "audit@example.com", email_verified: true });
    const a: User = { id: await meId(r.accessToken), token: r.accessToken, refreshToken: r.refreshToken, name: "監査の名前" };
    expect((await u.call("PATCH", "/api/v1/me", { token: a.token, body: { displayName: a.name } })).status).toBe(200);
    const b = await u.user("べに");
    await u.befriend(a, b);
    expect((await share(a, b, false)).status).toBe(200);
    await connectCalendar(a);
    const tokenHashes = (
      await env.DB.prepare("SELECT t.token_hash FROM refresh_tokens t JOIN sessions s ON s.id = t.session_id WHERE s.user_id = ?")
        .bind(a.id)
        .all<{ token_hash: string }>()
    ).results.map((t) => t.token_hash);
    expect((await logoutAll(a.token)).status).toBe(204);
    const text = JSON.stringify(await rowsOf(a.id));
    for (const secret of ["audit@example.com", a.name, a.refreshToken, "Mozilla", ...tokenHashes]) {
      expect(text).not.toContain(secret);
    }
  });

  it.each([
    ["action", "INSERT INTO audit_events (id, occurred_at, action, actor_id) VALUES (?1, 1, 'deleted_everything', 'x')"],
    ["provider", "INSERT INTO audit_events (id, occurred_at, action, actor_id, provider) VALUES (?1, 1, 'session_started', 'x', 'evil')"],
    ["reason", "INSERT INTO audit_events (id, occurred_at, action, actor_id, reason) VALUES (?1, 1, 'sessions_revoked', 'x', 'because')"],
    ["visible", "INSERT INTO audit_events (id, occurred_at, action, actor_id, visible) VALUES (?1, 1, 'sharing_changed', 'x', 2)"],
  ])("CHECK に外れる値（%s）は INSERT できない", async (_, sql) => {
    await expect(env.DB.prepare(sql).bind(crypto.randomUUID()).run()).rejects.toThrow(/CHECK constraint failed/);
  });

  it("条件の bind は名前のない ? と params の数をそろえる（合わなければ文を作らない）", () => {
    const event = { action: "account_withdrawn", actorId: "x", sessionId: "s", occurredAt: 1 } as const;
    expect(() => auditStatement(env.DB, event, { sql: "EXISTS (SELECT 1 FROM users WHERE id = ?1)", params: ["x"] })).toThrow();
    expect(() => auditStatement(env.DB, event, { sql: "EXISTS (SELECT 1 FROM users WHERE id = ?)", params: [] })).toThrow();
    expect(() => auditStatement(env.DB, event, { sql: "EXISTS (SELECT 1 FROM users WHERE id = ?)", params: ["x"] })).not.toThrow();
  });
});

describe("退会（account_withdrawn）", () => {
  it("退会で1行。両方の段のあとも、本人の記録は同じ ID のまま残る", async () => {
    const a = await u.user("あき");
    const b = await u.user("べに");
    await u.befriend(a, b);
    expect((await share(a, b, false)).status).toBe(200);
    await connectCalendar(a);
    const [sessionId] = await sessionsOf(a.id);
    expect((await withdraw(a)).status).toBe(204);
    await completeWithdrawal(h.ctx, a.id);
    expect(
      await env.DB.prepare("SELECT 1 FROM users WHERE id = ? AND withdrawal_completed_at IS NOT NULL").bind(a.id).first(),
    ).not.toBeNull();
    const rows = await rowsOf(a.id);
    expect(rows.map((r) => r.action)).toEqual(["session_started", "sharing_changed", "calendar_connected", "account_withdrawn"]);
    expect(rows.every((r) => r.actor_id === a.id)).toBe(true);
    expect(rows[3]).toMatchObject({ session_id: sessionId, provider: null, reason: null, visible: null, subject_id: null });
  });

  it("退会した人にはセッションを作らないので、ログインの記録も残らない", async () => {
    const a = await u.user("あき");
    expect((await withdraw(a)).status).toBe(204);
    expect(await createSession(h.ctx, a.id, "google", undefined)).toBeNull();
    expect(await actionsOf(a.id)).toEqual(["session_started", "account_withdrawn"]);
  });
});

describe("追記専用（トリガー）", () => {
  it("マイグレーションのあと、sqlite_master に2つのトリガーがある", async () => {
    const { results } = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'audit_events' ORDER BY name",
    ).all<{ name: string }>();
    expect(results.map((r) => r.name)).toEqual(["audit_events_no_early_delete", "audit_events_no_update"]);
  });

  it("UPDATE は、古い行でも止まる", async () => {
    const recent = await insertRow(Date.now());
    const old = await insertRow(Date.now() - 40 * DAY);
    for (const row of [recent, old]) {
      await expect(
        env.DB.prepare("UPDATE audit_events SET actor_id = 'someone-else' WHERE id = ?").bind(row.id).run(),
      ).rejects.toThrow(/append-only/);
    }
    expect(await env.DB.prepare("SELECT actor_id FROM audit_events WHERE id = ?").bind(old.id).first("actor_id")).toBe(old.actorId);
  });

  it("データベースの時計で29日より新しい行の DELETE は止まり、29日を過ぎた行は消せる", async () => {
    const recent = await insertRow(Date.now() - 28 * DAY);
    const edge = await insertRow(Date.now() - 29 * DAY + MIN);
    const past = await insertRow(Date.now() - 29 * DAY - MIN);
    for (const row of [recent, edge]) {
      await expect(env.DB.prepare("DELETE FROM audit_events WHERE id = ?").bind(row.id).run()).rejects.toThrow(/append-only/);
      expect(await exists(row.id)).toBe(true);
    }
    await env.DB.prepare("DELETE FROM audit_events WHERE id = ?").bind(past.id).run();
    expect(await exists(past.id)).toBe(false);
  });
});

describe("30日の掃除（cleanup_audit_events）", () => {
  let logs: string[];
  beforeEach(() => {
    logs = [];
    vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
    // トリガーの時計（データベース）と合わせる
    h.clock.now = Date.now();
  });
  const capped = () =>
    logs.flatMap((l) => {
      const o = JSON.parse(l) as { event?: string; step?: string };
      return o.event === "cleanup_capped" && o.step === "cleanup_audit_events" ? [o] : [];
    });

  it("ちょうど30日の行は残り、30日を過ぎた行は消える。退会した人の記録も同じ（ID で残し、30日で消える）", async () => {
    const actor = `actor-${crypto.randomUUID()}`;
    const kept = await insertRow(h.clock.now - AUDIT_EVENTS_RETENTION_MS, actor);
    const gone = await insertRow(h.clock.now - AUDIT_EVENTS_RETENTION_MS - 1, actor);
    await cleanupExpired(h.ctx);
    expect(await exists(kept.id)).toBe(true);
    expect(await exists(gone.id)).toBe(false);
    expect(capped()).toEqual([]);
  });

  it("1回に1000行まで消し、上限に届いたら cleanup_capped を出す", async () => {
    const actor = `cap-${crypto.randomUUID()}`;
    // ほかのテストの行より古い時刻にして、先に消える順にする
    await env.DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?2)
       INSERT INTO audit_events (id, occurred_at, action, actor_id) SELECT ?1 || '-' || i, i, 'account_withdrawn', ?1 FROM n`,
    )
      .bind(actor, CLEANUP_BATCH + 1)
      .run();
    await cleanupExpired(h.ctx);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE actor_id = ?").bind(actor).first("n")).toBe(1);
    expect(capped()).toEqual([{ event: "cleanup_capped", step: "cleanup_audit_events", count: CLEANUP_BATCH }]);
  });

  it("期間は RETENTION.auditEventsDays（30日）", () => {
    expect(RETENTION.auditEventsDays).toBe(30);
    expect(AUDIT_EVENTS_RETENTION_MS).toBe(30 * DAY);
  });
});

describe("追記専用（ソースを読む）", () => {
  // apps/api/src のテスト以外のすべての .ts（Workers のランタイムでも Vite の import.meta.glob の ?raw で読める）
  const sources = import.meta.glob<string>(["../**/*.ts", "!../**/*.test.ts"], { query: "?raw", import: "default", eager: true });

  it("ソースを読めている", () => {
    const paths = Object.keys(sources);
    expect(paths).toContain("./audit.ts");
    expect(paths.some((p) => p.endsWith("/jobs/dispatch.ts"))).toBe(true);
    expect(paths.some((p) => p.endsWith(".test.ts"))).toBe(false);
  });

  it("audit_events という表の名前は shared/audit.ts にだけ現れる（ほかのファイルからは触らない。Drizzle の表の定義もない）", () => {
    // 掃除の step の名前 cleanup_audit_events は数えない
    const files = Object.entries(sources)
      .filter(([, src]) => /\baudit_events\b/.test(src))
      .map(([p]) => p);
    expect(files).toEqual(["./audit.ts"]);
  });

  it("shared/audit.ts の SQL は INSERT 1つと掃除の DELETE 1つだけ（UPDATE・SELECT・REPLACE・ON CONFLICT・ほかの DELETE がない）", () => {
    const src = sources["./audit.ts"] ?? "";
    const statements = [...src.matchAll(/`([^`]*)`/g)].map((m) => (m[1] ?? "").replace(/\s+/g, " ").trim());
    const touching = statements.filter((s) => /audit_events/.test(s));
    expect(touching).toEqual([
      "INSERT INTO audit_events (id, occurred_at, action, actor_id, session_id, subject_id, provider, reason, visible) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${condition.sql}",
      "DELETE FROM audit_events WHERE id IN ( SELECT id FROM audit_events WHERE occurred_at < ?1 ORDER BY occurred_at LIMIT ?2 )",
    ]);
    // コメント以外の文字列で、ほかの形の書き方をしていない
    const code = src.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(code).not.toMatch(/\bUPDATE\b|\bREPLACE\b|ON CONFLICT|sqliteTable/i);
    expect(code.match(/\bINSERT\b/gi)).toHaveLength(1);
    expect(code.match(/\bDELETE\b/gi)).toHaveLength(1);
  });
});
