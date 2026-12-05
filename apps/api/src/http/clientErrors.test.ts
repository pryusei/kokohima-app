import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHarness, ORIGIN } from "../../test/identity-harness";
import { makeUsers } from "../../test/users";
import { CLIENT_ERROR_DROPPED_INTERVAL_MS, resetClientErrorsState } from "./clientErrors";

// 画面のエラーの受け口（docs/specs/T-18-client-errors.md「API」「振る舞い 1.」「テスト計画」）。時計は 2026-10-10T00:00:00Z

let h: Awaited<ReturnType<typeof createHarness>>;
let lines: { level: string; line: string }[];

beforeEach(async () => {
  h = await createHarness();
  // 本物のバインディング（Miniflare）はテストの間で数が残るので、既定では判定を差し替える。本物を使うテストは null にする
  h.limiter.allow = () => true;
  resetClientErrorsState();
  lines = [];
  for (const level of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((line: unknown) => void lines.push({ level, line: String(line) }));
  }
});

afterEach(() => {
  vi.restoreAllMocks();
});

const PATH = "/api/v1/client-errors";
/** テストごとに別の IP（本物のバインディングの数がテストの間で混ざらないように） */
let IP = "203.0.113.7";
beforeEach(() => {
  IP = `198.51.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}`;
});
const REPORT = { kind: "render", name: "TypeError", route: "/invites/:id", appVersion: "a1b2c3d" };

const send = (body: BodyInit | null, headers: Record<string, string> = {}) =>
  h.request(PATH, {
    method: "POST",
    headers: { Origin: ORIGIN, "CF-Connecting-IP": IP, "Content-Type": "application/json", ...headers },
    body,
  });
const post = (report: unknown = REPORT, headers: Record<string, string> = {}) => send(JSON.stringify(report), headers);

const events = (name: string) =>
  lines.filter((l) => l.line.includes(`"event":"${name}"`)).map((l) => ({ level: l.level, ...(JSON.parse(l.line) as object) }));
const allLogs = () => lines.map((l) => l.line).join("\n");

describe("正常系", () => {
  it("正しい本文で204。warn で client_error と許可した4項目だけが出る（requestId・IP・User-Agent は出ない）", async () => {
    const res = await post(REPORT, { "User-Agent": "Mozilla/5.0 (iPhone) test-agent" });
    expect(res.status).toBe(204);
    expect(await res.text()).toBe("");
    expect(lines).toEqual([
      { level: "warn", line: JSON.stringify({ event: "client_error", kind: "render", name: "TypeError", route: "/invites/:id", appVersion: "a1b2c3d" }) },
    ]);
    expect(allLogs()).not.toMatch(/requestId|test-agent/);
    expect(allLogs()).not.toContain(IP);
  });

  it("IP ごと（RL_CLIENT_ERRORS_IP）と全体（RL_CLIENT_ERRORS_GLOBAL・固定の鍵）を数える", async () => {
    h.limiter.allow = () => true;
    expect((await post()).status).toBe(204);
    expect(h.limiter.calls).toEqual([
      { limiter: "RL_CLIENT_ERRORS_IP", key: `client_errors:ip4:${IP}` },
      { limiter: "RL_CLIENT_ERRORS_GLOBAL", key: "client_errors:global" },
    ]);
  });

  it("ログインしていなくても204。利用者 A のトークンを付けても、応答とログに A の ID もデータも出ない（不正なトークンでも204）", async () => {
    const u = makeUsers(h);
    const a = await u.user("あきらの表示名");
    lines.length = 0;
    const withToken = await post(REPORT, { Authorization: `Bearer ${a.token}` });
    expect(withToken.status).toBe(204);
    expect(await withToken.text()).toBe("");
    expect((await post(REPORT, { Authorization: "Bearer not-a-token" })).status).toBe(204);
    expect(events("client_error")).toHaveLength(2);
    expect(allLogs()).not.toContain(a.id);
    expect(allLogs()).not.toContain("あきらの表示名");
    expect(allLogs()).not.toContain(a.token);
  });

  it("Idempotency-Key を付けても受け付けず、同じ報告はそのたびにログが1行になる", async () => {
    const key = crypto.randomUUID();
    expect((await post(REPORT, { "Idempotency-Key": key })).status).toBe(204);
    expect((await post(REPORT, { "Idempotency-Key": key })).status).toBe(204);
    expect(events("client_error")).toHaveLength(2);
  });
});

describe("入力検証（400 validation_failed。ログを出さない）", () => {
  const expect400 = async (res: Response) => {
    expect(res.status).toBe(400);
    expect(((await res.json()) as { code: string }).code).toBe("validation_failed");
  };

  it("知らない項目、一覧にない kind・name・route、形の違う appVersion", async () => {
    await expect400(await post({ ...REPORT, message: "あきらさんの誘い" }));
    await expect400(await post({ ...REPORT, stack: "at x" }));
    await expect400(await post({ ...REPORT, kind: "fatal" }));
    await expect400(await post({ ...REPORT, name: "MyError" }));
    await expect400(await post({ ...REPORT, route: "/invites/6f1c1f9e-6c2a-4c55-9b7e-2d1f0b0c4a11" }));
    await expect400(await post({ ...REPORT, appVersion: "dev" }));
    expect(lines).toEqual([]);
  });

  it("JSON でない本文と、Content-Type の違い", async () => {
    await expect400(await send("{not json"));
    await expect400(await send(JSON.stringify(REPORT), { "Content-Type": "text/plain" }));
    await expect400(await send(JSON.stringify(REPORT), { "Content-Type": "application/x-www-form-urlencoded" }));
    expect(lines).toEqual([]);
  });

  it("Content-Type に ; charset=utf-8 が付いても通る", async () => {
    expect((await post(REPORT, { "Content-Type": "application/json; charset=utf-8" })).status).toBe(204);
  });

  describe("本文の上限（1024バイト）", () => {
    /** 空白で埋めた、ちょうど n バイトの正しい JSON */
    const jsonOf = (n: number) => {
      const body = JSON.stringify(REPORT);
      return `${body.slice(0, -1)}${" ".repeat(n - body.length)}}`;
    };

    it("ちょうど1024バイトは204、1025バイトは400", async () => {
      expect(new TextEncoder().encode(jsonOf(1024)).length).toBe(1024);
      expect((await send(jsonOf(1024))).status).toBe(204);
      await expect400(await send(jsonOf(1025)));
      expect(events("client_error")).toHaveLength(1);
    });

    it("Content-Length がない・偽りの本文でも、読み込んだ長さで400", async () => {
      const bytes = new TextEncoder().encode(jsonOf(1025));
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes.slice(0, 500));
          controller.enqueue(bytes.slice(500));
          controller.close();
        },
      });
      await expect400(await send(stream));
      await expect400(await send(jsonOf(100), { "Content-Length": "2000" }));
      expect(lines).toEqual([]);
    });
  });
});

describe("同じオリジン", () => {
  it("Origin が違う・ないと401 unauthenticated で、回数の上限を使わない", async () => {
    h.limiter.allow = () => true;
    const other = await post(REPORT, { Origin: "https://evil.example" });
    expect(other.status).toBe(401);
    expect(((await other.json()) as { code: string }).code).toBe("unauthenticated");
    const none = await h.request(PATH, {
      method: "POST",
      headers: { "CF-Connecting-IP": IP, "Content-Type": "application/json" },
      body: JSON.stringify(REPORT),
    });
    expect(none.status).toBe(401);
    expect(h.limiter.calls).toEqual([]);
    expect(lines).toEqual([]);
  });
});

describe("回数の上限", () => {
  it("IP ごとで超えたら429（Retry-After）。rate_limited も client_error も出ず、全体の枠を使わない", async () => {
    h.limiter.allow = (limiter) => limiter !== "RL_CLIENT_ERRORS_IP";
    const res = await post();
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("60");
    expect(((await res.json()) as { code: string }).code).toBe("rate_limited");
    expect(h.limiter.calls.map((c) => c.limiter)).toEqual(["RL_CLIENT_ERRORS_IP"]);
    expect(lines).toEqual([]);
  });

  it("検証に落ちた要求は全体の枠を使わない", async () => {
    h.limiter.allow = () => true;
    expect((await post({ ...REPORT, kind: "fatal" })).status).toBe(400);
    expect((await send(JSON.stringify(REPORT), { "Content-Type": "text/plain" })).status).toBe(400);
    expect(h.limiter.calls.map((c) => c.limiter)).toEqual(["RL_CLIENT_ERRORS_IP", "RL_CLIENT_ERRORS_IP"]);
  });

  it("全体で超えたら429。rate_limited・client_error は出ず、client_error_dropped が warn で60秒に1行まで", async () => {
    h.limiter.allow = (limiter) => limiter !== "RL_CLIENT_ERRORS_GLOBAL";
    for (let n = 0; n < 3; n++) {
      const res = await post();
      expect(res.status).toBe(429);
      expect(res.headers.get("Retry-After")).toBe("60");
    }
    expect(lines).toEqual([{ level: "warn", line: JSON.stringify({ event: "client_error_dropped" }) }]);
    h.clock.now += CLIENT_ERROR_DROPPED_INTERVAL_MS - 1;
    expect((await post()).status).toBe(429);
    expect(events("client_error_dropped")).toHaveLength(1);
    h.clock.now += 1;
    expect((await post()).status).toBe(429);
    expect(events("client_error_dropped")).toHaveLength(2);
    expect(events("rate_limited")).toEqual([]);
    expect(events("client_error")).toEqual([]);
  });

  it("本物のバインディング（Miniflare）でも、IP ごとに数えて通す", async () => {
    h.limiter.allow = null;
    expect((await post()).status).toBe(204);
    expect(events("client_error")).toHaveLength(1);
  });
});

describe("上限を判定できないとき（204で捨て、client_error は出さず、rate_limit_skipped は出す）", () => {
  beforeEach(() => {
    h.limiter.allow = null;
  });

  it("バインディングがない", async () => {
    for (const limiter of ["RL_CLIENT_ERRORS_IP", "RL_CLIENT_ERRORS_GLOBAL"] as const) {
      lines.length = 0;
      const saved = h.bindings[limiter];
      h.bindings[limiter] = undefined;
      const res = await post();
      h.bindings[limiter] = saved;
      expect(res.status, limiter).toBe(204);
      expect(events("client_error")).toEqual([]);
      expect(events("rate_limit_skipped")).toEqual([{ level: "log", event: "rate_limit_skipped", limiter, reason: "no_binding" }]);
    }
  });

  it("limit() が例外を投げる", async () => {
    const saved = h.bindings.RL_CLIENT_ERRORS_GLOBAL;
    h.bindings.RL_CLIENT_ERRORS_GLOBAL = {
      limit: async () => {
        throw new TypeError("down");
      },
    } as unknown as RateLimit;
    const res = await post();
    h.bindings.RL_CLIENT_ERRORS_GLOBAL = saved;
    expect(res.status).toBe(204);
    expect(events("client_error")).toEqual([]);
    expect(events("rate_limit_skipped")).toEqual([
      { level: "log", event: "rate_limit_skipped", limiter: "RL_CLIENT_ERRORS_GLOBAL", reason: "error", name: "TypeError" },
    ]);
  });

  it("CF-Connecting-IP が読めない", async () => {
    for (const headers of [{ "CF-Connecting-IP": "unknown" }, {}] as Record<string, string>[]) {
      lines.length = 0;
      const res = await h.request(PATH, {
        method: "POST",
        headers: { Origin: ORIGIN, "Content-Type": "application/json", ...headers },
        body: JSON.stringify(REPORT),
      });
      expect(res.status).toBe(204);
      expect(events("client_error")).toEqual([]);
      expect(events("rate_limit_skipped")).toEqual([
        { level: "log", event: "rate_limit_skipped", group: "client_errors", reason: "no_client_ip" },
      ]);
    }
  });
});
