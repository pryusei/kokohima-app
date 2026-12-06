import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import {
  clearReachNoticeDismissed,
  isReachNoticeSnoozed,
  markReachNoticeDismissed,
  REACH_NOTICE_DISMISSED_KEY,
  REACH_NOTICE_SNOOZE_MS,
} from "../notifications/reachNoticeDismissed";
import { json, mockFetch, renderApp, tokenBody, waitForShellGone, type Route } from "../test/helpers";

// 知らせが届かない端末の1行（docs/specs/T-103-notify-reach-notice.md）
// 時計は 2026-10-10T00:00:00Z（東京は土曜 09:00）

const NOW = Date.parse("2026-10-10T00:00:00Z");
const ME_ID = "6f1c1f9e-6c2a-4c55-9b7e-2d1f0b0c4a11";
const TEXT = "この端末には、誘いの知らせが届きません";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const empty = json({ items: [], nextCursor: null });
const friend = {
  id: "00000000-0000-4000-8000-000000000001",
  displayName: "あき",
  avatarUrl: null,
  sharesMyAvailability: true,
  friendsSince: "2026-10-07T00:00:00.000Z",
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  tokenStore.clear();
  window.localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "serviceWorker");
  window.localStorage.clear();
});

const KEYS = { p256dh: "BP".padEnd(87, "A"), auth: "au".padEnd(22, "A") };
/** プッシュが使えるブラウザのふり（welcome.test.tsx と同じ形）。endpoint が null なら購読なし */
function stubPush(opts: { permission?: NotificationPermission; endpoint?: string | null; grant?: NotificationPermission } = {}) {
  const endpoint = opts.endpoint === undefined ? null : opts.endpoint;
  const sub = (url: string) => ({ endpoint: url, unsubscribe: vi.fn(async () => true), toJSON: () => ({ endpoint: url, keys: KEYS }) });
  let current = endpoint ? sub(endpoint) : null;
  const subscribe = vi.fn(async () => (current = sub("https://fcm.googleapis.com/fcm/send/new")));
  const registration = { pushManager: { getSubscription: async () => current, subscribe } };
  const requestPermission = vi.fn(async () => opts.grant ?? ("granted" as NotificationPermission));
  vi.stubGlobal("PushManager", function PushManager() {});
  vi.stubGlobal("Notification", { permission: opts.permission ?? "default", requestPermission });
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { register: vi.fn(async () => registration), getRegistration: async () => registration, ready: Promise.resolve(registration) },
  });
  return { subscribe, requestPermission };
}

/** 「みんな」を開く。receivesEmail は /me の値（undefined なら項目のない古い応答） */
function everyoneTab(receivesEmail: boolean | undefined, over: Record<string, Route | Route[]> = {}) {
  window.history.replaceState(null, "", "/");
  return mockFetch({
    "/api/v1/auth/refresh": json(tokenBody()),
    "/api/v1/me": json({ id: ME_ID, displayName: "ゆう", avatarUrl: null, ...(receivesEmail === undefined ? {} : { receivesEmail }) }),
    "/api/v1/notifications/unread-count": json({ count: 0 }),
    "/api/v1/friends": json({ items: [friend], nextCursor: null }),
    "/api/v1/friend-availabilities": empty,
    "/api/v1/friend-wishes": empty,
    "/api/v1/availabilities": empty,
    "/api/v1/rings": empty,
    "/api/v1/push/vapid-key": json({ publicKey: "BP".padEnd(87, "A") }),
    "/api/v1/push/subscriptions": () => new Response(null, { status: 204 }),
    ...over,
  });
}

/** 「みんな」が描き終わるまで待つ（顔の列が出たら、/me と購読の確かめも終わっている） */
async function openEveryone() {
  renderApp();
  await waitForShellGone();
  await screen.findByRole("region", { name: "誰を誘う？" });
}

const notice = () => screen.queryByRole("region", { name: "知らせの届き方" });

describe("出る条件", () => {
  it("購読なし×メールなし：「みんな」の上に1行と「受け取る」「閉じる」を出す。赤やエラー色は使わない", async () => {
    stubPush();
    everyoneTab(false);
    await openEveryone();
    const row = await screen.findByRole("region", { name: "知らせの届き方" });
    expect(within(row).getByText(TEXT)).toBeVisible();
    expect(within(row).getByRole("button", { name: "受け取る" })).toBeVisible();
    expect(within(row).getByRole("button", { name: "この案内を閉じる" })).toBeVisible();
    expect(row.className).toContain("bg-surface-sunken");
    expect(row.outerHTML).not.toMatch(/red|rose|error|danger/);
    // 見出しのすぐ下（「誰を誘う？」より上）
    const who = screen.getByRole("region", { name: "誰を誘う？" });
    expect(row.compareDocumentPosition(who) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("友達が0人の「みんな」でも出す", async () => {
    stubPush();
    everyoneTab(false, { "/api/v1/friends": empty });
    renderApp();
    await screen.findByText("まずは1人だけ、暇を共有してみよう");
    expect(await screen.findByRole("region", { name: "知らせの届き方" })).toBeVisible();
  });

  it("メールが届く人には出さない", async () => {
    stubPush();
    everyoneTab(true);
    await openEveryone();
    await waitFor(() => expect(screen.getByRole("heading", { name: "みんな", level: 1 })).toBeVisible());
    expect(notice()).toBeNull();
  });

  it("項目のない /me（古い版の API）は、メールが届くとして出さない", async () => {
    stubPush();
    everyoneTab(undefined);
    await openEveryone();
    expect(notice()).toBeNull();
  });

  it("この端末に購読がある人には出さない", async () => {
    stubPush({ permission: "granted", endpoint: "https://fcm.googleapis.com/fcm/send/abc" });
    everyoneTab(false);
    await openEveryone();
    // 購読の確かめが終わるまで待つ（開いたときの送り直しが届いたら、確かめも済んでいる）
    await waitFor(() => expect(screen.getByRole("region", { name: "誰を誘う？" })).toBeVisible());
    await new Promise((r) => setTimeout(r, 0));
    expect(notice()).toBeNull();
  });

  it("/me が読めないときは出さない", async () => {
    stubPush();
    everyoneTab(false, {
      "/api/v1/me": json({ type: "about:blank", title: "x", status: 500, code: "internal_error", requestId: "r" }, 500),
    });
    renderApp();
    await screen.findByRole("heading", { name: "みんな", level: 1 });
    await new Promise((r) => setTimeout(r, 0));
    expect(notice()).toBeNull();
  });
});

describe("閉じる（30日出さない）", () => {
  it("閉じると消え、閉じた時刻だけを端末に置く。フォーカスは画面の見出しへ", async () => {
    stubPush();
    everyoneTab(false);
    await openEveryone();
    const row = await screen.findByRole("region", { name: "知らせの届き方" });
    await userEvent.click(within(row).getByRole("button", { name: "この案内を閉じる" }));
    await waitFor(() => expect(notice()).toBeNull());
    expect(window.localStorage.getItem(REACH_NOTICE_DISMISSED_KEY)).toBe(String(NOW));
    expect(screen.getByRole("heading", { name: "みんな", level: 1 })).toHaveFocus();
  });

  it("閉じて30日たっていなければ出さない", async () => {
    window.localStorage.setItem(REACH_NOTICE_DISMISSED_KEY, String(NOW - REACH_NOTICE_SNOOZE_MS + 60_000));
    stubPush();
    everyoneTab(false);
    await openEveryone();
    expect(notice()).toBeNull();
  });

  it("閉じて30日たてば、また出す", async () => {
    window.localStorage.setItem(REACH_NOTICE_DISMISSED_KEY, String(NOW - REACH_NOTICE_SNOOZE_MS));
    stubPush();
    everyoneTab(false);
    await openEveryone();
    expect(await screen.findByRole("region", { name: "知らせの届き方" })).toBeVisible();
  });

  it("端末のストレージが使えなくても、画面は壊れない（出して、閉じられる）", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    stubPush();
    everyoneTab(false);
    await openEveryone();
    const row = await screen.findByRole("region", { name: "知らせの届き方" });
    await userEvent.click(within(row).getByRole("button", { name: "この案内を閉じる" }));
    await waitFor(() => expect(notice()).toBeNull());
    expect(screen.getByRole("region", { name: "誰を誘う？" })).toBeVisible();
  });
});

describe("受け取る", () => {
  it("押すと許可を求め、許可されたら購読を登録して1行を消す", async () => {
    const push = stubPush();
    const { calls } = everyoneTab(false);
    await openEveryone();
    const row = await screen.findByRole("region", { name: "知らせの届き方" });
    expect(push.requestPermission).not.toHaveBeenCalled();
    await userEvent.click(within(row).getByRole("button", { name: "受け取る" }));
    expect(push.requestPermission).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(notice()).toBeNull());
    expect(push.subscribe).toHaveBeenCalledTimes(1);
    const post = calls.find((c) => c.url === "/api/v1/push/subscriptions" && c.init.method === "POST");
    expect(JSON.parse(String(post?.init.body))).toEqual({ endpoint: "https://fcm.googleapis.com/fcm/send/new", keys: KEYS });
    expect(await screen.findByText("この端末で受け取ります")).toBeVisible();
    // 閉じたことにはしない（購読をやめたら、また出す）
    expect(window.localStorage.getItem(REACH_NOTICE_DISMISSED_KEY)).toBeNull();
  });

  it("許可されなければ、1行を残して静かな文を出す", async () => {
    const push = stubPush({ grant: "denied" });
    everyoneTab(false);
    await openEveryone();
    const row = await screen.findByRole("region", { name: "知らせの届き方" });
    await userEvent.click(within(row).getByRole("button", { name: "受け取る" }));
    const status = await within(row).findByRole("status");
    expect(status).toHaveTextContent("通知が許可されていません。端末の設定で許可すると受け取れます");
    expect(status.className).not.toMatch(/red|rose|error/);
    expect(push.subscribe).not.toHaveBeenCalled();
    expect(notice()).not.toBeNull();
  });

  it("iPhone の Safari でホーム画面に追加していない（通知の仕組みがない）：押すとホーム画面に追加する手順へ。許可は求めない", async () => {
    // jsdom には Service Worker・PushManager・Notification がない（ホーム画面に追加していない iPhone の Safari と同じ）
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(IPHONE);
    expect("Notification" in window).toBe(false);
    everyoneTab(false);
    await openEveryone();
    const row = await screen.findByRole("region", { name: "知らせの届き方" });
    expect(within(row).queryByRole("button", { name: "受け取る" })).toBeNull();
    const link = within(row).getByRole("link", { name: "受け取る" });
    expect(link).toHaveAttribute("href", "/settings/install");
    await userEvent.click(link);
    expect(await screen.findByRole("heading", { name: "アプリとして使う", level: 1 })).toBeVisible();
    expect(screen.getByText("「ホーム画面に追加」を選ぶ")).toBeVisible();
  });
});

describe("閉じた時刻の記録（端末のストレージ）", () => {
  it("30日ちょうどで切れる。時刻でない値・今より後の時刻は、閉じていないとして扱う", () => {
    expect(isReachNoticeSnoozed(NOW)).toBe(false);
    markReachNoticeDismissed(NOW);
    expect(isReachNoticeSnoozed(NOW)).toBe(true);
    expect(isReachNoticeSnoozed(NOW + REACH_NOTICE_SNOOZE_MS - 1)).toBe(true);
    expect(isReachNoticeSnoozed(NOW + REACH_NOTICE_SNOOZE_MS)).toBe(false);
    window.localStorage.setItem(REACH_NOTICE_DISMISSED_KEY, "not-a-time");
    expect(isReachNoticeSnoozed(NOW)).toBe(false);
    window.localStorage.setItem(REACH_NOTICE_DISMISSED_KEY, String(NOW + 60_000));
    expect(isReachNoticeSnoozed(NOW)).toBe(false);
    clearReachNoticeDismissed();
    expect(window.localStorage.getItem(REACH_NOTICE_DISMISSED_KEY)).toBeNull();
  });

  it("ストレージが使えなくても投げない", () => {
    for (const method of ["getItem", "setItem", "removeItem"] as const) {
      vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new Error("denied");
      });
    }
    expect(isReachNoticeSnoozed(NOW)).toBe(false);
    expect(() => markReachNoticeDismissed(NOW)).not.toThrow();
    expect(() => clearReachNoticeDismissed()).not.toThrow();
  });

  it("ログアウトで消す", async () => {
    markReachNoticeDismissed(NOW);
    window.history.replaceState(null, "", "/settings/account");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/me": json({ id: ME_ID, displayName: "ゆう", avatarUrl: null, receivesEmail: false }),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/auth/logout": () => new Response(null, { status: 204 }),
    });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "ログアウト" }));
    await waitFor(() => expect(window.localStorage.getItem(REACH_NOTICE_DISMISSED_KEY)).toBeNull());
  });

  it("アプリを閉じている間にログインが切れていたら、起動したときに消す", async () => {
    markReachNoticeDismissed(NOW);
    window.history.replaceState(null, "", "/");
    mockFetch({ "/api/v1/auth/refresh": () => new Response(null, { status: 401 }) });
    renderApp();
    await waitFor(() => expect(window.localStorage.getItem(REACH_NOTICE_DISMISSED_KEY)).toBeNull());
  });

  it("プライバシー ポリシーの 10. に、閉じた日時をブラウザのストレージに置くことを書く", async () => {
    window.history.replaceState(null, "", "/privacy");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    expect(
      await screen.findByText(
        "この端末に誘いの知らせが届かないときの案内を閉じたら、30日のあいだ出さないために、閉じた日時を、ブラウザのストレージに置きます。運営には送りません。ログアウトと退会で消します。",
      ),
    ).toBeVisible();
  });
});
