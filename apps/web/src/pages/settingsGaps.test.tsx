import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { json, mockFetch, renderApp, tokenBody, type Route } from "../test/helpers";

// 設定と困ったときの穴（docs/specs/T-113-settings-gaps.md「テスト計画」）。「2.」のオフラインの1枚は src/install/offline.test.ts

const me = { id: "6f1c1f9e-6c2a-4c55-9b7e-2d1f0b0c4a11", displayName: "ゆう", avatarUrl: null };
const prefs = { invites: true, broadcasts: true, meetups: true, friends: true, calendar: true, lockScreen: "hidden" };
const presets = { day: { start: "11:00", end: "15:00", label: "day" }, evening: { start: "16:00", end: "19:00", label: "evening" }, night: { start: "19:00", end: "23:00", label: "night" } };
const empty = json({ items: [], nextCursor: null });
const signedIn = { "/api/v1/auth/refresh": json(tokenBody()), "/api/v1/notifications/unread-count": json({ count: 0 }), "/api/v1/me": json(me) };
const failing = json({ type: "about:blank", title: "Internal Server Error", status: 500, code: "internal" }, 500);
/** 返事をしない応答（読み込み中のまま） */
const never: Route = () => new Promise<Response>(() => undefined);

/** 呼ばれるたびに、決めた順で応答する（最後のものをくり返す） */
const sequence = (...routes: Route[]): Route => {
  let n = 0;
  return (req) => (routes[Math.min(n++, routes.length - 1)] as Route)(req);
};

beforeEach(() => tokenStore.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("2. プライバシー ポリシーの「10.」", () => {
  it("Service Worker の行に、つながらないときに出す決まった1枚をブラウザのキャッシュに置くことを書く", async () => {
    window.history.replaceState(null, "", "/privacy");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    const line = await screen.findByText(/^プッシュ通知と、つながらないときに出す画面のために、ブラウザに Service Worker/);
    expect(line).toHaveTextContent(
      "つながらないときに出す画面（つながらないことを知らせる決まった1枚。あなたの情報は入りません）は、ブラウザのキャッシュに置きます。どれも追跡には使いません。",
    );
    expect(screen.queryByText(/どちらも通知を届けるためだけに使い/)).toBeNull();
  });
});

describe("3. 読み込み中・読めないとき", () => {
  it("カレンダー連携：読み込み中は骨組みを出し、空の枠もボタンも出さない", async () => {
    window.history.replaceState(null, "", "/settings/calendar");
    mockFetch({ ...signedIn, "/api/v1/calendar/connections": never });
    renderApp();
    const google = await screen.findByRole("region", { name: "Googleカレンダー" });
    expect(within(google).getByRole("status", { name: "読み込み中" })).toBeInTheDocument();
    expect(within(google).queryByRole("button")).toBeNull();
  });

  it("カレンダー連携：読めないときは「もう一度」を出し、押すと読み直して連携の状態が出る", async () => {
    window.history.replaceState(null, "", "/settings/calendar");
    const { calls } = mockFetch({
      ...signedIn,
      "/api/v1/calendar/connections": sequence(failing, json({ google: { status: "none", connectedAt: null } })),
    });
    renderApp();
    const google = await screen.findByRole("region", { name: "Googleカレンダー" });
    expect(await within(google).findByText("読み込めませんでした。もう一度お試しください")).toBeVisible();
    expect(within(google).queryByRole("button", { name: "Googleカレンダーと連携" })).toBeNull();
    await userEvent.click(within(google).getByRole("button", { name: "もう一度" }));
    expect(await within(google).findByText("連携していません")).toBeVisible();
    expect(within(google).getByRole("button", { name: "Googleカレンダーと連携" })).toBeVisible();
    expect(within(google).queryByText("読み込めませんでした。もう一度お試しください")).toBeNull();
    expect(calls.filter((c) => c.url === "/api/v1/calendar/connections")).toHaveLength(2);
  });

  it("通知の設定：読み込み中は「受け取るお知らせ」に骨組みを出し、スイッチを出さない", async () => {
    window.history.replaceState(null, "", "/settings/notifications");
    mockFetch({ ...signedIn, "/api/v1/me/notification-preferences": never });
    renderApp();
    const section = await screen.findByRole("region", { name: "受け取るお知らせ" });
    expect(within(section).getByRole("status", { name: "読み込み中" })).toBeInTheDocument();
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("通知の設定：読めないときは「もう一度」を出し、押すと読み直してスイッチが出る", async () => {
    window.history.replaceState(null, "", "/settings/notifications");
    mockFetch({ ...signedIn, "/api/v1/me/notification-preferences": sequence(failing, json(prefs)) });
    renderApp();
    const section = await screen.findByRole("region", { name: "受け取るお知らせ" });
    expect(await within(section).findByText("読み込めませんでした。もう一度お試しください")).toBeVisible();
    expect(screen.queryByRole("switch")).toBeNull();
    await userEvent.click(within(section).getByRole("button", { name: "もう一度" }));
    expect(await screen.findByRole("switch", { name: "誘い" })).toBeChecked();
    expect(within(section).queryByText("読み込めませんでした。もう一度お試しください")).toBeNull();
  });

  it("アカウント：読めないときは表示名・アイコンの空の枠を出さず「もう一度」を出す。押すと読み直して出る。ログアウトはいつでも押せる", async () => {
    window.history.replaceState(null, "", "/settings/account");
    let ok = false;
    mockFetch({ ...signedIn, "/api/v1/me": () => (ok ? json(me)() : failing()) });
    renderApp();
    expect(await screen.findByText("読み込めませんでした。もう一度お試しください")).toBeVisible();
    expect(screen.queryByRole("region", { name: "表示名" })).toBeNull();
    expect(screen.queryByRole("region", { name: "アイコン" })).toBeNull();
    expect(screen.getByRole("button", { name: "ログアウト" })).toBeEnabled();
    ok = true;
    await userEvent.click(screen.getByRole("button", { name: "もう一度" }));
    const name = await screen.findByRole("region", { name: "表示名" });
    expect(within(name).getByRole("textbox")).toHaveValue("ゆう");
    expect(screen.getByRole("region", { name: "アイコン" })).toBeVisible();
    expect(screen.queryByText("読み込めませんでした。もう一度お試しください")).toBeNull();
  });

  it("赤やエラー色を使わない（静かな帯）", async () => {
    window.history.replaceState(null, "", "/settings/calendar");
    mockFetch({ ...signedIn, "/api/v1/calendar/connections": failing });
    renderApp();
    const text = await screen.findByText("読み込めませんでした。もう一度お試しください");
    expect(text.closest("div")?.className).toContain("bg-surface-sunken");
    expect(document.body.innerHTML).not.toMatch(/\b(?:text|bg|border)-(?:red|rose|error|danger)/);
  });
});

describe("4. すべての端末からログアウトの確認", () => {
  const account = (logoutAll: Route) => {
    window.history.replaceState(null, "", "/settings/account");
    return mockFetch({ ...signedIn, "/api/v1/auth/logout-all": logoutAll, "/api/v1/push/subscriptions": () => new Response(null, { status: 204 }) });
  };
  const sent = (calls: { url: string }[]) => calls.filter((c) => c.url === "/api/v1/auth/logout-all").length;

  it("ボタンは文字のボタン（控えめな見た目）で、押すと確認のシートが開くだけで送らない。止まるものを書く", async () => {
    const { calls } = account(() => new Response(null, { status: 204 }));
    renderApp();
    const open = await screen.findByRole("button", { name: "すべての端末からログアウト" });
    // 「ログアウト」と同じ枠のボタンにしない
    expect(open.className).toContain("text-link");
    expect(open.className).toContain("underline");
    expect(open.className).not.toContain("border");
    await userEvent.click(open);
    const dialog = await screen.findByRole("dialog", { name: "すべての端末からログアウトの確認" });
    expect(within(dialog).getByRole("heading", { name: "すべての端末からログアウトしますか？" })).toBeVisible();
    expect(within(dialog).getByText("この端末も、ほかの端末も、ログアウトします。")).toBeVisible();
    expect(
      within(dialog).getByText("作った招待リンク・グループのリンクと、返事待ちの誘いのリンクも使えなくなります。友達はそのままです。"),
    ).toBeVisible();
    expect(sent(calls)).toBe(0);
  });

  it("「やめる」で閉じ、何も送らず、ログイン中のまま", async () => {
    const { calls } = account(() => new Response(null, { status: 204 }));
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "すべての端末からログアウト" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "やめる" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("heading", { name: "アカウント", level: 1 })).toBeVisible();
    expect(sent(calls)).toBe(0);
    expect(tokenStore.get()).not.toBeNull();
  });

  it("シートの「すべての端末からログアウト」で送り、ログインの画面になる", async () => {
    const { calls } = account(() => new Response(null, { status: 204 }));
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "すべての端末からログアウト" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "すべての端末からログアウト" }));
    expect(await screen.findByRole("link", { name: "Googleではじめる" })).toBeVisible();
    expect(sent(calls)).toBe(1);
    expect(tokenStore.get()).toBeNull();
  });

  it("送れなければシートの中に静かな文を出し、もう一度押せる", async () => {
    const { calls } = account(() => Promise.reject(new TypeError("Failed to fetch")));
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "すべての端末からログアウト" }));
    const dialog = await screen.findByRole("dialog");
    const confirm = within(dialog).getByRole("button", { name: "すべての端末からログアウト" });
    await userEvent.click(confirm);
    expect(await within(dialog).findByText("ログアウトできませんでした。通信状態を確認して、もう一度お試しください。")).toBeVisible();
    expect(confirm).toBeEnabled();
    expect(sent(calls)).toBe(1);
  });
});

describe("5. ここ暇を見せる相手", () => {
  it("設定のトップに「ここ暇を見せる相手」があり、押すと友達一覧（見せるスイッチ）が開く", async () => {
    window.history.replaceState(null, "", "/settings");
    mockFetch({
      ...signedIn,
      "/api/v1/calendar/connections": json({ google: { status: "none", connectedAt: null } }),
      "/api/v1/me/presets": json(presets),
      "/api/v1/friends": json({
        items: [{ id: "22222222-2222-4222-8222-222222222222", displayName: "あき", avatarUrl: null, sharesMyAvailability: true, friendsSince: "2026-10-07T00:00:00.000Z" }],
        nextCursor: null,
      }),
      "/api/v1/invite-links": empty,
      "/api/v1/rings": empty,
    });
    renderApp();
    const row = await screen.findByRole("link", { name: /^ここ暇を見せる相手/ });
    expect(row).toHaveAttribute("href", "/friends");
    // 時間帯プリセットの次、お知らせの設定の前
    const labels = screen.getAllByRole("link").map((a) => a.textContent ?? "");
    const at = (label: string) => labels.findIndex((t) => t.startsWith(label));
    expect(at("時間帯プリセット")).toBeLessThan(at("ここ暇を見せる相手"));
    expect(at("ここ暇を見せる相手")).toBeLessThan(at("お知らせの設定"));
    await userEvent.click(row);
    expect(await screen.findByRole("heading", { name: "友達", level: 1 })).toBeVisible();
    expect(window.location.pathname).toBe("/friends");
    expect(await screen.findByRole("switch", { name: "あきに自分の暇を見せる" })).toBeChecked();
  });
});
