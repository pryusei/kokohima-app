import { CLIENT_ERROR_ROUTES, clientErrorReportSchema } from "@kokohima/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { MAX_REPORTS_PER_PAGE, nameOf, reportClientError, resetClientErrorReporting, routeOf, startErrorReporting } from "./report";

// 画面のエラーの収集（docs/specs/T-18-client-errors.md「2.」〜「4.」「テスト計画」）

let fetchMock: ReturnType<typeof vi.fn>;
let onLine: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  resetClientErrorReporting();
  fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
  vi.stubGlobal("fetch", fetchMock);
  onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** 送った本文 */
const sent = () => fetchMock.mock.calls.map((c) => JSON.parse(String((c[1] as RequestInit).body)) as Record<string, unknown>);

describe("route の当てはめ", () => {
  it("下のタブと URL を持つシート。ID は形によらず :id、/invites/new・/broadcasts/new は :id にしない", () => {
    for (const tab of ["/", "/availability", "/invites", "/friends"]) expect(routeOf(tab)).toBe(tab);
    expect(routeOf("/invites/new")).toBe("/invites/new");
    expect(routeOf("/broadcasts/new")).toBe("/broadcasts/new");
    expect(routeOf("/invites/6f1c1f9e-6c2a-4c55-9b7e-2d1f0b0c4a11")).toBe("/invites/:id");
    expect(routeOf("/broadcasts/abc")).toBe("/broadcasts/:id");
    expect(routeOf("/meetups/%E3%81%82")).toBe("/meetups/:id");
    expect(routeOf("/friends/12345")).toBe("/friends/:id");
  });

  it("表の値ごとに、当たるパスの例を1つずつ当てはめる", () => {
    const examples: Record<string, string> = {
      "/invites/:id": "/invites/x1",
      "/broadcasts/:id": "/broadcasts/x2",
      "/meetups/:id": "/meetups/x3",
      "/friends/:id": "/friends/x4",
      other: "/somewhere",
    };
    for (const route of CLIENT_ERROR_ROUTES) expect(routeOf(examples[route] ?? route), route).toBe(route);
    for (const path of ["/welcome", "/settings/install", "/settings/blocks", "/privacy", "/terms", "/invite"]) {
      expect(routeOf(path)).toBe(path);
    }
  });

  it("知らないパスは other（/install・/settings/・/invites/a/b など）", () => {
    for (const path of ["/install", "/settings/", "/invites/a/b", "/meetups/", "/admin", "/invite/abc"]) expect(routeOf(path), path).toBe("other");
  });

  it("query とフラグメントを使わない（location.pathname だけ）", () => {
    window.history.replaceState(null, "", "/invite?t=secret-token#t=fragment-token");
    reportClientError("error", new TypeError("x"));
    expect(sent()).toEqual([expect.objectContaining({ route: "/invite" })]);
    expect(String(fetchMock.mock.calls[0]?.[1]?.body)).not.toMatch(/secret-token|fragment-token/);
  });
});

describe("name の当てはめ", () => {
  it("一覧にある名前はその値、一覧にない名前は other、Error でない値は other", () => {
    expect(nameOf(new TypeError("x"))).toBe("TypeError");
    expect(nameOf(new DOMException("x", "AbortError"))).toBe("AbortError");
    expect(nameOf(new DOMException("x", "QuotaExceededError"))).toBe("QuotaExceededError");
    expect(nameOf(new Error("x"))).toBe("Error");
    class MyError extends Error {
      override name = "MyError";
    }
    expect(nameOf(new MyError("x"))).toBe("other");
    for (const v of ["TypeError", { name: "TypeError" }, 1, null, undefined]) expect(nameOf(v)).toBe("other");
  });

  it("例外のメッセージ・スタックを送らない（表示名やトークンのような文字列を入れた例外でも）", () => {
    const error = new TypeError("あきらさんの誘い eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig");
    reportClientError("unhandled_rejection", error);
    const body = String(fetchMock.mock.calls[0]?.[1]?.body);
    expect(body).not.toMatch(/あきら|eyJ|at /);
    expect(Object.keys(JSON.parse(body) as object).sort()).toEqual(["appVersion", "kind", "name", "route"]);
  });
});

describe("送り方", () => {
  it("credentials: omit・keepalive: true で、Authorization を付けずに受け口へ送る。本文は API のスキーマに通る", () => {
    reportClientError("error", new TypeError("x"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/client-errors");
    expect(init).toMatchObject({ method: "POST", keepalive: true, credentials: "omit", headers: { "Content-Type": "application/json" } });
    expect(Object.keys(init.headers as object)).toEqual(["Content-Type"]);
    expect(init.mode).toBeUndefined();
    expect(clientErrorReportSchema.safeParse(JSON.parse(String(init.body))).success).toBe(true);
    expect(sent()[0]).toEqual({ kind: "error", name: "TypeError", route: "/", appVersion: __APP_VERSION__ });
    expect(__APP_VERSION__).toMatch(/^([0-9a-f]{7,12}|\d{12})$/);
  });

  it("送信の失敗（通信できない・例外）で例外を出さず、もう一度送らない", async () => {
    fetchMock.mockImplementation(() => Promise.reject(new TypeError("Failed to fetch")));
    expect(() => reportClientError("error", new TypeError("x"))).not.toThrow();
    await Promise.resolve();
    fetchMock.mockImplementation(() => {
      throw new Error("sync");
    });
    expect(() => reportClientError("error", new RangeError("y"))).not.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("同じ kind＋name＋route は1回、1ページで10件目まで送り、11件目は送らない", () => {
    reportClientError("error", new TypeError("a"));
    reportClientError("error", new TypeError("b"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const paths = ["/availability", "/invites", "/friends", "/welcome", "/settings", "/login", "/invite", "/privacy", "/terms", "/notifications"];
    for (const path of paths) {
      window.history.replaceState(null, "", path);
      reportClientError("error", new TypeError("c"));
    }
    expect(fetchMock).toHaveBeenCalledTimes(MAX_REPORTS_PER_PAGE);
    expect(sent().at(-1)?.route).toBe("/terms");
  });

  it("オフラインの間は送らず、枠も使わない（オンラインに戻ったあとのエラーは送る）", () => {
    onLine.mockReturnValue(false);
    for (let n = 0; n < 12; n++) reportClientError("error", new TypeError(String(n)));
    expect(fetchMock).not.toHaveBeenCalled();
    onLine.mockReturnValue(true);
    reportClientError("error", new TypeError("back"));
    expect(sent()).toEqual([expect.objectContaining({ kind: "error", name: "TypeError" })]);
  });

  it("オフラインの間に起きた例外は、同じ例外がオンラインに戻ってからもう一度起きれば送る", () => {
    const error = new TypeError("same");
    onLine.mockReturnValue(false);
    reportClientError("error", error);
    expect(fetchMock).not.toHaveBeenCalled();
    onLine.mockReturnValue(true);
    reportClientError("error", error);
    expect(sent()).toEqual([expect.objectContaining({ kind: "error", name: "TypeError" })]);
  });

  it("ApiError（ApiError(0) を含む）は送らない", () => {
    reportClientError("unhandled_rejection", new ApiError(0));
    reportClientError("unhandled_rejection", new ApiError(500, "internal_error"));
    reportClientError("push_subscribe", new ApiError(401));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("window のリスナー", () => {
  const target = () => {
    const t = new EventTarget() as unknown as Window;
    startErrorReporting(t);
    return t;
  };

  it("error を kind: error で送る（次のタスクで）", () => {
    vi.useFakeTimers();
    const t = target();
    t.dispatchEvent(new ErrorEvent("error", { error: new ReferenceError("x is not defined"), message: "x is not defined" }));
    expect(fetchMock).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(sent()).toEqual([expect.objectContaining({ kind: "error", name: "ReferenceError" })]);
  });

  it("error の値がない（別オリジンの Script error.）ときは name: other", () => {
    vi.useFakeTimers();
    target().dispatchEvent(new ErrorEvent("error", { message: "Script error." }));
    vi.runAllTimers();
    expect(sent()).toEqual([expect.objectContaining({ kind: "error", name: "other" })]);
  });

  it("unhandledrejection を kind: unhandled_rejection で送る。ApiError による拒否は送らない", () => {
    const t = target();
    const rejection = (reason: unknown) => {
      const e = new Event("unhandledrejection") as PromiseRejectionEvent;
      Object.defineProperty(e, "reason", { value: reason });
      t.dispatchEvent(e);
    };
    rejection(new ApiError(0));
    rejection(new ApiError(503));
    expect(fetchMock).not.toHaveBeenCalled();
    rejection("文字列の理由");
    expect(sent()).toEqual([expect.objectContaining({ kind: "unhandled_rejection", name: "other" })]);
  });

  it("描画の例外として送った例外は、error で重ねて送らない", () => {
    vi.useFakeTimers();
    const t = target();
    const error = new TypeError("render");
    reportClientError("render", error);
    t.dispatchEvent(new ErrorEvent("error", { error }));
    vi.runAllTimers();
    expect(sent()).toEqual([expect.objectContaining({ kind: "render", name: "TypeError" })]);
  });
});
