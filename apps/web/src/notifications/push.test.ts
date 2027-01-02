import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { resetClientErrorReporting } from "../errors/report";
import { enablePush, registerServiceWorker, resendSubscription } from "./push";

// プッシュの購読と Service Worker の登録の失敗を送る（docs/specs/T-18-client-errors.md「2.」「テスト計画」）

const KEYS = { p256dh: "BP".padEnd(87, "A"), auth: "au".padEnd(22, "A") };
const VAPID = "BONDPuYKWDQXZ6vrw0gaiA-b30Q6wEDWVpf6J-hGEzo2032WubWUHqsKw8gjrcX0W0m75bqWERbzM42aNnbFKWM";

let calls: { url: string; init: RequestInit }[];
/** API の応答（パスごと）。ないパスは通信できない */
let api: Record<string, () => Response>;

beforeEach(() => {
  resetClientErrorReporting();
  calls = [];
  api = {
    "/api/v1/push/vapid-key": () => Response.json({ publicKey: VAPID }),
    "/api/v1/push/subscriptions": () => new Response(null, { status: 204 }),
    "/api/v1/client-errors": () => new Response(null, { status: 204 }),
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = typeof input === "string" ? input : input.toString();
      calls.push({ url, init });
      const route = api[url];
      if (!route) throw new TypeError("Failed to fetch");
      return route();
    }),
  );
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  tokenStore.set("access-1", new Date(Date.now() + 10 * 60 * 1000).toISOString());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  tokenStore.clear();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

/** プッシュが使えるブラウザのふり */
function stubPush(opts: { permission?: NotificationPermission; subscribe?: () => Promise<unknown>; register?: () => Promise<unknown> } = {}) {
  const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", toJSON: () => ({ keys: KEYS }) };
  const registration = {
    pushManager: { getSubscription: async () => sub, subscribe: vi.fn(opts.subscribe ?? (async () => sub)) },
  };
  vi.stubGlobal("PushManager", function PushManager() {});
  vi.stubGlobal("Notification", { permission: opts.permission ?? "granted", requestPermission: async () => opts.permission ?? "granted" });
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      register: vi.fn(opts.register ?? (async () => registration)),
      getRegistration: async () => registration,
      ready: Promise.resolve(registration),
    },
  });
}

const reports = () =>
  calls.filter((c) => c.url === "/api/v1/client-errors").map((c) => JSON.parse(String(c.init.body)) as Record<string, unknown>);
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("プッシュの購読の失敗", () => {
  it("enablePush の購読（pushManager.subscribe）が例外になったら push_subscribe を送り、例外はそのまま投げる", async () => {
    stubPush({ subscribe: () => Promise.reject(new DOMException("push service error", "AbortError")) });
    await expect(enablePush()).rejects.toThrow("push service error");
    expect(reports()).toEqual([expect.objectContaining({ kind: "push_subscribe", name: "AbortError" })]);
    // 受け口への送信にはアクセストークンを付けない
    const sent = calls.find((c) => c.url === "/api/v1/client-errors");
    expect(new Headers(sent?.init.headers).get("Authorization")).toBeNull();
    expect(sent?.init.credentials).toBe("omit");
  });

  it("enablePush の中の ApiError（鍵の取得・登録の失敗、通信できない）は送らない", async () => {
    stubPush();
    api["/api/v1/push/subscriptions"] = () => Response.json({ code: "internal_error" }, { status: 500 });
    await expect(enablePush()).rejects.toThrow();
    delete api["/api/v1/push/vapid-key"];
    await expect(enablePush()).rejects.toThrow();
    expect(reports()).toEqual([]);
  });

  it("通知の拒否（permission が denied、許可のない NotAllowedError）では送らない", async () => {
    stubPush({ permission: "denied" });
    expect(await enablePush()).toBe(false);
    stubPush({ permission: "default", subscribe: () => Promise.reject(new DOMException("denied", "NotAllowedError")) });
    vi.stubGlobal("Notification", { permission: "default", requestPermission: async () => "granted" });
    await expect(enablePush()).rejects.toThrow();
    expect(reports()).toEqual([]);
  });

  it("resendSubscription の失敗は push_subscribe を送る。ApiError は送らない", async () => {
    stubPush();
    api["/api/v1/push/subscriptions"] = () => Response.json({ code: "internal_error" }, { status: 500 });
    await resendSubscription();
    expect(reports()).toEqual([]);
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { getRegistration: () => Promise.reject(new TypeError("broken")) },
    });
    await resendSubscription();
    expect(reports()).toEqual([expect.objectContaining({ kind: "push_subscribe", name: "TypeError" })]);
  });
});

describe("Service Worker の登録の失敗", () => {
  it("registerServiceWorker の失敗を sw_register で送る", async () => {
    stubPush({ register: () => Promise.reject(new DOMException("insecure", "SecurityError")) });
    registerServiceWorker();
    await flush();
    expect(reports()).toEqual([expect.objectContaining({ kind: "sw_register", name: "SecurityError" })]);
  });

  it("オフラインの間は送らない", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    stubPush({ register: () => Promise.reject(new TypeError("Failed to fetch")) });
    registerServiceWorker();
    await flush();
    expect(reports()).toEqual([]);
  });
});
