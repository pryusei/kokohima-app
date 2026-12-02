import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { CRON_STEPS } from "../../jobs/cronSteps";
import { RATE_LIMIT_GROUPS } from "../../http/rateLimitGroups";
import { OUTBOX_TYPES } from "../outbox/types";
import { LOG_EVENTS, type LogEventName } from "./events";
import { logEvent } from "./log";
import { cappedMonitorSteps, CLEANUP_CAPPED_MONITORS, MONITORING_RUNBOOK } from "../../../test/monitoring-runbook";

// ログの許可リスト（docs/specs/T-64-log-allowlist.md「テスト計画」）

type Level = "log" | "info" | "warn" | "error";
const LEVELS: Level[] = ["log", "info", "warn", "error"];
let spies: Record<Level, MockInstance>;

beforeEach(() => {
  spies = {
    log: vi.spyOn(console, "log").mockImplementation(() => undefined),
    info: vi.spyOn(console, "info").mockImplementation(() => undefined),
    warn: vi.spyOn(console, "warn").mockImplementation(() => undefined),
    error: vi.spyOn(console, "error").mockImplementation(() => undefined),
  };
});
afterEach(() => vi.restoreAllMocks());

/** 出た行（重さと本文。呼んだ順） */
const lines = () =>
  LEVELS.flatMap((level) =>
    spies[level].mock.calls.map((c, i) => ({ order: spies[level].mock.invocationCallOrder[i] ?? 0, level, text: String(c[0]) })),
  )
    .sort((a, b) => a.order - b.order)
    .map(({ level, text }) => ({ level, text }));
const only = () => {
  const all = lines();
  expect(all).toHaveLength(1);
  return all[0]!;
};
const parsed = () => JSON.parse(only().text) as Record<string, unknown>;
/** 型チェックをすり抜けた値を渡す（as・any・広げ方の代わり） */
const loose = (event: string, fields?: unknown) => (logEvent as (e: string, f?: unknown) => void)(event, fields);

const UUID = "0f8b6a4e-1c2d-4e5f-8a9b-0c1d2e3f4a5b";

describe("ロガーの形", () => {
  it("許可リストの項目だけが、event を先頭にした1行の JSON で、許可リストの重さで出る", () => {
    logEvent("login_failed", { reason: "state_invalid", provider: "google" });
    const line = only();
    expect(line.level).toBe("warn");
    // 並びは許可リストの順（provider・reason）
    expect(line.text).toBe('{"event":"login_failed","provider":"google","reason":"state_invalid"}');
  });

  it.each([
    ["user_withdrew", "info"],
    ["avatar_url_key_invalid", "log"],
    ["wish_suggest_global_limit", "log"],
  ] as const)("%s は console.%s", (event, level) => {
    logEvent(event);
    expect(only()).toEqual({ level, text: JSON.stringify({ event }) });
  });

  it("想定外の例外（unhandled_error）は console.error、Monitors が数えるもの（health_degraded）は warn", () => {
    logEvent("unhandled_error", { requestId: UUID, name: "TypeError" });
    logEvent("health_degraded", { reason: "db" });
    expect(spies.error.mock.calls.map((c) => JSON.parse(String(c[0])))).toEqual([{ event: "unhandled_error", requestId: UUID, name: "TypeError" }]);
    expect(spies.warn.mock.calls.map((c) => JSON.parse(String(c[0])))).toEqual([{ event: "health_degraded", reason: "db" }]);
  });

  it("calendar_connect_failed は reason が unexpected なら console.error、ほかの reason なら console.log", () => {
    logEvent("calendar_connect_failed", { reason: "unexpected", name: "TypeError" });
    logEvent("calendar_connect_failed", { reason: "denied" });
    expect(spies.error.mock.calls.map((c) => String(c[0]))).toEqual(['{"event":"calendar_connect_failed","reason":"unexpected","name":"TypeError"}']);
    expect(spies.log.mock.calls.map((c) => String(c[0]))).toEqual(['{"event":"calendar_connect_failed","reason":"denied"}']);
  });

  it("reason が型に合わず落ちた calendar_connect_failed は console.log", () => {
    loose("calendar_connect_failed", { reason: "tanaka@example.com" });
    expect(only()).toEqual({ level: "log", text: '{"event":"calendar_connect_failed","rejectedFields":1}' });
  });
});

describe("落とす決まり", () => {
  it("許可リストにない項目は出ない。落とした数が rejectedFields に出て、項目の名前は出ない", () => {
    loose("health_degraded", {
      reason: "db",
      email: "tanaka@example.com",
      token: "secret-token",
      url: "https://example.com/a",
      userId: UUID,
      message: "boom",
      ip: "203.0.113.1",
      userAgent: "Mozilla/5.0",
      body: "ひとこと",
    });
    const line = only();
    expect(JSON.parse(line.text)).toEqual({ event: "health_degraded", reason: "db", rejectedFields: 8 });
    for (const word of ["email", "token", "url", "userId", "message", "ip", "userAgent", "body", "tanaka", "secret", "203.0.113.1", UUID]) {
      expect(line.text).not.toContain(word);
    }
    // rejectedFields は末尾
    expect(line.text.endsWith(',"rejectedFields":8}')).toBe(true);
  });

  it.each<[string, Record<string, unknown>, Record<string, unknown>]>([
    ["enum にない文字列", { reason: "other" }, {}],
    ["メールアドレスの形の文字列（enum）", { reason: "tanaka@example.com" }, {}],
  ])("型に合わない値（%s）は、その項目だけが落ちる", (_, fields, rest) => {
    loose("health_degraded", fields);
    expect(parsed()).toEqual({ event: "health_degraded", ...rest, rejectedFields: 1 });
  });

  it.each([
    ["UUID でない文字列", "m1"],
    ["大文字の UUID", UUID.toUpperCase()],
    ["メールアドレス", "tanaka@example.com"],
    ["数", 1],
  ])("uuid の項目に %s を渡すと落ちる", (_, id) => {
    loose("report_delivered_after_withdrawal", { id });
    expect(parsed()).toEqual({ event: "report_delivered_after_withdrawal", rejectedFields: 1 });
  });

  it.each([
    ["負の数", -1],
    ["小数", 1.5],
    ["文字列の数", "3"],
    ["NaN", Number.NaN],
    ["大きすぎる数", Number.MAX_SAFE_INTEGER + 1],
    ["オブジェクト", { n: 1 }],
    ["配列", [1]],
    ["BigInt", 1n],
  ])("count の項目に %s を渡すと落ちる。ほかの項目は残る", (_, sent) => {
    loose("outbox_dispatch_capped", { reason: "count", sent });
    expect(parsed()).toEqual({ event: "outbox_dispatch_capped", reason: "count", rejectedFields: 1 });
  });

  it.each([99, 600, 1, -1, 200.5, "200"])("httpStatus の項目に %s を渡すと落ちる", (status) => {
    loose("notification_push_rejected", { kind: "invite_received", status });
    expect(parsed()).toEqual({ event: "notification_push_rejected", kind: "invite_received", rejectedFields: 1 });
  });

  it.each([0, 100, 422, 599])("httpStatus の項目は %s を出す（0 は送る前に断ったとき）", (status) => {
    logEvent("notification_push_rejected", { kind: "invite_received", status });
    expect(parsed()).toEqual({ event: "notification_push_rejected", kind: "invite_received", status });
  });

  it.each([
    ["64文字を超える", "a".repeat(65)],
    ["空白を含む", "cal 1"],
    ["空", ""],
    ["メールアドレス", "tanaka@example.com"],
  ])("label の項目に %s 文字列を渡すと落ちる", (_, kid) => {
    loose("calendar_decrypt_failed", { kid });
    expect(parsed()).toEqual({ event: "calendar_decrypt_failed", rejectedFields: 1 });
  });

  it("label の項目は設定の短い記号を出す", () => {
    logEvent("calendar_decrypt_failed", { kid: "cal-1" });
    logEvent("calendar_revoke_skipped", { kid: "a".repeat(64) });
    expect(lines().map((l) => JSON.parse(l.text))).toEqual([
      { event: "calendar_decrypt_failed", kid: "cal-1" },
      { event: "calendar_revoke_skipped", kid: "a".repeat(64) },
    ]);
  });

  it.each([
    ["キーが決まった値でない", { notInResults: 1, email: 2 }],
    ["値が count でない", { invalid: -1 }],
    ["配列", [1, 2]],
    ["文字列", "notInResults"],
  ])("enumCounts の項目に %s ものを渡すと落ちる", (_, dropped) => {
    loose("wish_suggest_call", { ...wishCall(), dropped });
    const out = parsed();
    expect(out.dropped).toBeUndefined();
    expect(out.rejectedFields).toBe(1);
  });

  it.each(["a1b2c3", "A1B2C3D", "a1b2c3d4e5f6a", "2026112915301", "dev", "https://x", 1234567])(
    "appVersion の項目に形の違う値（%s）を渡すと落ちる",
    (appVersion) => {
      loose("client_error", { kind: "render", name: "TypeError", route: "/", appVersion });
      expect(parsed()).toEqual({ event: "client_error", kind: "render", name: "TypeError", route: "/", rejectedFields: 1 });
    },
  );

  it("client_error は warn で、kind・name・route（enum）と appVersion（git の短い SHA か YYYYMMDDHHmm）を出す", () => {
    logEvent("client_error", { kind: "chunk_load", name: "TypeError", route: "/privacy", appVersion: "0123abcd" });
    logEvent("client_error", { kind: "render", name: "other", route: "other", appVersion: "202611291530" });
    loose("client_error", { kind: "render", name: "MyError", route: "/invites/abc", appVersion: "0123abcd", message: "あき" });
    expect(lines()).toEqual([
      { level: "warn", text: JSON.stringify({ event: "client_error", kind: "chunk_load", name: "TypeError", route: "/privacy", appVersion: "0123abcd" }) },
      { level: "warn", text: JSON.stringify({ event: "client_error", kind: "render", name: "other", route: "other", appVersion: "202611291530" }) },
      { level: "warn", text: JSON.stringify({ event: "client_error", kind: "render", appVersion: "0123abcd", rejectedFields: 3 }) },
    ]);
  });

  it("wish_suggest_call の fallback は none・used だけを出す（T-76）", () => {
    logEvent("wish_suggest_call", { ...wishCall(), fallback: "used" });
    expect(parsed().fallback).toBe("used");
    loose("wish_suggest_call", { ...wishCall(), fallback: "claude-opus-4-8" });
    expect(lines().map((l) => JSON.parse(l.text))[1]).toMatchObject({ rejectedFields: 1 });
  });

  it("enumCounts の項目は、決まったキーと数を出す", () => {
    logEvent("wish_suggest_call", { ...wishCall(), dropped: { notInResults: 1, invalid: 0, duplicate: 2, overLimit: 0 } });
    expect(parsed().dropped).toEqual({ notInResults: 1, invalid: 0, duplicate: 2, overLimit: 0 });
  });

  it("オブジェクトや配列を文字列の項目に渡すと落ちる", () => {
    loose("rate_limited", { group: { toString: () => "auth_start" } });
    loose("rate_limited", { group: ["auth_start"] });
    expect(lines().map((l) => JSON.parse(l.text))).toEqual([
      { event: "rate_limited", rejectedFields: 1 },
      { event: "rate_limited", rejectedFields: 1 },
    ]);
  });

  it("requestId は UUID なら出て、X-Request-Id で送れる UUID でない文字列は落ちる", () => {
    logEvent("unhandled_error", { requestId: UUID, name: "Error" });
    logEvent("unhandled_error", { requestId: "tanaka_example_com", name: "Error" });
    logEvent("unhandled_error", { requestId: "a".repeat(255), name: "Error" });
    const out = spies.error.mock.calls.map((c) => String(c[0]));
    expect(out.map((l) => JSON.parse(l))).toEqual([
      { event: "unhandled_error", requestId: UUID, name: "Error" },
      { event: "unhandled_error", name: "Error", rejectedFields: 1 },
      { event: "unhandled_error", name: "Error", rejectedFields: 1 },
    ]);
    expect(out.join("\n")).not.toContain("tanaka");
  });

  it.each([
    ["メッセージの入った名前", "Error: tanaka@example.com"],
    ["空", ""],
    ["数字で始まる", "1Error"],
    ["長すぎる", `E${"x".repeat(64)}`],
    ["文字列でない", 42],
  ])("errorName に合わない例外の名前（%s）は unknown になる", (_, name) => {
    loose("cron_step_failed", { step: "heartbeat", name });
    expect(parsed()).toEqual({ event: "cron_step_failed", step: "heartbeat", name: "unknown" });
  });

  it("null は許した項目だけで出る。undefined の項目は出ない", () => {
    logEvent("wish_suggest_call", { ...wishCall(), reason: null, status: null, stopReason: null, dropped: null, inputTokens: null });
    const out = parsed();
    expect(out).toMatchObject({ reason: null, status: null, stopReason: null, dropped: null, inputTokens: null });
    expect(out.rejectedFields).toBeUndefined();

    vi.clearAllMocks();
    loose("health_degraded", { reason: null });
    expect(parsed()).toEqual({ event: "health_degraded", rejectedFields: 1 });

    vi.clearAllMocks();
    logEvent("link_preview_fetch", { outcome: "ok", status: undefined, name: undefined });
    expect(only().text).toBe('{"event":"link_preview_fetch","outcome":"ok"}');
  });

  it("許可リストにない event は {\"event\":\"log_event_unknown\"} だけが warn で出て、渡した名前と項目は出ない", () => {
    loose("tanaka@example.com_signed_in", { reason: "db" });
    loose("toString");
    loose("__proto__");
    expect(lines()).toEqual([
      { level: "warn", text: '{"event":"log_event_unknown"}' },
      { level: "warn", text: '{"event":"log_event_unknown"}' },
      { level: "warn", text: '{"event":"log_event_unknown"}' },
    ]);
  });

  it("検査の途中で例外が起きる値でも例外を投げず、{\"event\":\"log_failed\"} だけが warn で出る", () => {
    const throwing = {
      get reason(): string {
        throw new Error("tanaka@example.com");
      },
    };
    const keysThrow = new Proxy(
      {},
      {
        ownKeys() {
          throw new Error("boom");
        },
      },
    );
    expect(() => loose("health_degraded", throwing)).not.toThrow();
    expect(() => loose("health_degraded", keysThrow)).not.toThrow();
    expect(lines()).toEqual([
      { level: "warn", text: '{"event":"log_failed"}' },
      { level: "warn", text: '{"event":"log_failed"}' },
    ]);
  });

  it("console が例外を投げても、logEvent は投げない", () => {
    spies.warn.mockImplementation(() => {
      throw new Error("console broken");
    });
    expect(() => logEvent("health_degraded", { reason: "db" })).not.toThrow();
  });
});

describe("enum の定数（Monitors と手順書が本文で絞る値）", () => {
  it("CRON_STEPS に、手順書 1-3 の cleanup_capped_minutely・cleanup_capped_15min の行から読んだ step がすべて入っている", () => {
    // 名前は手で並べず、手順書から読む（docs/specs/T-71-cleanup-monitor-lists.md「振る舞い 4.」）
    const steps = CLEANUP_CAPPED_MONITORS.flatMap((monitor) => cappedMonitorSteps(MONITORING_RUNBOOK, monitor));
    expect(steps).toContain("cleanup_audit_events");
    expect(steps.filter((s) => !(CRON_STEPS as readonly string[]).includes(s))).toEqual([]);
  });

  it("OUTBOX_TYPES に、手順書 2. の job_dead_lettered の type（ContactMessageSubmitted）が入っている", () => {
    expect(OUTBOX_TYPES).toContain("ContactMessageSubmitted");
  });

  it("RATE_LIMIT_GROUPS に contact_messages・reports・ring_lookup（T-38）・link_invite_lookup（T-37）・client_errors（T-18）が入っている", () => {
    expect(RATE_LIMIT_GROUPS).toEqual(
      expect.arrayContaining(["contact_messages", "reports", "ring_lookup", "link_invite_lookup", "client_errors"]),
    );
  });

  it("rate_limit_skipped の limiter に、画面のエラーの受け口の2つのバインディングが入っている（T-18）", () => {
    for (const limiter of ["RL_PUBLIC", "RL_USER", "RL_CLIENT_ERRORS_IP", "RL_CLIENT_ERRORS_GLOBAL"] as const) {
      logEvent("rate_limit_skipped", { limiter, reason: "no_binding" });
    }
    expect(lines().map((l) => JSON.parse(l.text).limiter)).toEqual(["RL_PUBLIC", "RL_USER", "RL_CLIENT_ERRORS_IP", "RL_CLIENT_ERRORS_GLOBAL"]);
  });

  it("定数に重なりがない", () => {
    for (const list of [CRON_STEPS, OUTBOX_TYPES, RATE_LIMIT_GROUPS]) expect(new Set(list).size).toBe(list.length);
  });

  it.each(CRON_STEPS)("cron_step_failed・cleanup_capped の step（%s）は落ちずに出る", (step) => {
    logEvent("cron_step_failed", { step, name: "Error" });
    logEvent("cleanup_capped", { step, count: 1000 });
    expect(lines().map((l) => JSON.parse(l.text))).toEqual([
      { event: "cron_step_failed", step, name: "Error" },
      { event: "cleanup_capped", step, count: 1000 },
    ]);
  });

  it.each(OUTBOX_TYPES)("job_failed・job_dead_lettered の type（%s）は落ちずに出る", (type) => {
    logEvent("job_failed", { kind: "outbox", type, id: UUID, attempts: 1, error: "Error" });
    logEvent("job_dead_lettered", { kind: "outbox", type, id: UUID, attempts: 6, error: "Error" });
    expect(lines().map((l) => JSON.parse(l.text))).toEqual([
      { event: "job_failed", kind: "outbox", type, id: UUID, attempts: 1, error: "Error" },
      { event: "job_dead_lettered", kind: "outbox", type, id: UUID, attempts: 6, error: "Error" },
    ]);
  });

  it.each(RATE_LIMIT_GROUPS)("rate_limited の group（%s）は落ちずに出る", (group) => {
    logEvent("rate_limited", { group });
    expect(parsed()).toEqual({ event: "rate_limited", group });
  });
});

describe("許可リストとコード", () => {
  // apps/api/src のソース（テストと、許可リストを置く shared/log/ を除く）
  const sources = import.meta.glob<string>(["../../**/*.ts", "!../../**/*.test.ts", "!./**"], {
    query: "?raw",
    import: "default",
    eager: true,
  });
  const code = Object.entries(sources)
    .filter(([path]) => !path.includes("/shared/log/"))
    .map(([, src]) => src)
    .join("\n");

  it("ソースを読めている", () => {
    expect(Object.keys(sources).some((p) => p.endsWith("/jobs/dispatch.ts"))).toBe(true);
    expect(Object.keys(sources).some((p) => p.endsWith(".test.ts") || p.includes("/shared/log/"))).toBe(false);
  });

  const used = (Object.keys(LOG_EVENTS) as LogEventName[]).filter((e) => e !== "log_event_unknown" && e !== "log_failed");
  it.each(used)("%s は apps/api/src のどこかに文字列として現れる（使わなくなった event を残さない）", (event) => {
    // logEvent の第1引数の中に現れる（三項演算子で選ぶ job_* も当たる。problem の code の "rate_limited" は数えない）
    expect(code).toMatch(new RegExp(`logEvent\\([^;]*?"${event}"`));
  });

  it("job_dead_lettered・job_failed（三項演算子で選ぶ）も logEvent の第1引数として当たる", () => {
    for (const event of ["job_dead_lettered", "job_failed"]) {
      expect(code).toMatch(new RegExp(`logEvent\\([^;]*?"${event}"`));
    }
  });

  it("ソースの INSERT INTO outbox に直接書いた type が、すべて OUTBOX_TYPES に入っている", () => {
    // SQL の文字列（INSERT INTO outbox から文字列の終わりまで）の中の、'型の名前' の形の文字列
    const literals = [...code.matchAll(/INSERT INTO outbox\b[^`"]*/g)].flatMap(([sql]) =>
      [...sql.matchAll(/'([A-Z][A-Za-z]+)'/g)].map((m) => m[1]!),
    );
    expect(literals).toEqual(expect.arrayContaining(["FriendshipEstablished", "BroadcastSent", "MeetupConfirmed"]));
    for (const type of literals) expect(OUTBOX_TYPES).toContain(type);
  });

  it("ソースの INSERT INTO outbox の id を SQL の乱数（randomblob）で作らない（docs/specs/T-70-outbox-uuid.md）", () => {
    // 読み方は上の type のテストと同じ（INSERT INTO outbox から文字列の終わりまで）
    const statements = [...code.matchAll(/INSERT INTO outbox\b[^`"]*/g)].map(([sql]) => sql);
    expect(statements.some((sql) => sql.includes("'BroadcastSent'"))).toBe(true);
    for (const sql of statements) expect(sql).not.toMatch(/randomblob/i);
  });

  it("event の名前は決まりの形（小文字の英数字と _）", () => {
    for (const event of Object.keys(LOG_EVENTS)) expect(event).toMatch(/^[a-z][a-z0-9_]{2,63}$/);
  });

  it("項目の名前は小文字で始まる camelCase。rejectedFields と event は許可リストに置かない", () => {
    for (const spec of Object.values(LOG_EVENTS)) {
      for (const field of Object.keys(spec.fields)) {
        expect(field).toMatch(/^[a-z][A-Za-z0-9]*$/);
        expect(["event", "rejectedFields"]).not.toContain(field);
      }
    }
  });
});

function wishCall() {
  return {
    outcome: "found" as const,
    reason: null,
    status: null,
    stopReason: null,
    model: "claude-sonnet-5-5",
    inputTokens: 10,
    outputTokens: 20,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    searches: 1,
    candidates: 3,
    dropped: null,
    fallback: "none" as const,
    ms: 1200,
  };
}
