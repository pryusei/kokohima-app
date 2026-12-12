import { QueryClient } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { json, mockFetch, renderApp, tokenBody, waitForShellGone } from "../test/helpers";

// 名前の画面と、友達になった直後の1画面（docs/specs/T-31-display-name-first-step.md）

const ME_ID = "6f1c1f9e-6c2a-4c55-9b7e-2d1f0b0c4a11";
const me = (displayName: string | null) => ({ id: ME_ID, displayName, avatarUrl: null });
const empty = json({ items: [], nextCursor: null });
const presets = json({
  day: { start: "11:00", end: "15:00", label: "day" },
  evening: { start: "16:00", end: "19:00", label: "evening" },
  night: { start: "19:00", end: "23:00", label: "night" },
});
const problem = (status: number, code: string) => json({ type: "about:blank", title: "x", status, code, requestId: "r" }, status);
const created = (date: string) =>
  json(
    {
      id: "44444444-4444-4444-8444-444444444444",
      startsAt: `${date}T10:00:00.000Z`,
      endsAt: `${date}T14:00:00.000Z`,
      label: "night",
      source: "manual",
      date: null,
    },
    201,
  );

/** 説明の文（ui/feedback の Note）の数。操作の結果（role="status"）は数えない */
const PREFS = { invites: true, broadcasts: true, meetups: true, friends: true, calendar: true, lockScreen: "hidden" };
const notes = () => screen.getAllByText((_, el) => el?.tagName === "P" && el.className === "text-s text-ink-muted" && !el.getAttribute("role"));

beforeEach(() => {
  tokenStore.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  // 2026-10-10 09:00（日本時間）
  vi.setSystemTime(new Date("2026-10-10T00:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

const KEYS = { p256dh: "BP".padEnd(87, "A"), auth: "au".padEnd(22, "A") };
/** プッシュが使えるブラウザのふり（notifications.test.tsx と同じ形） */
function stubPush(opts: { permission?: NotificationPermission; endpoint?: string | null; grant?: NotificationPermission } = {}) {
  const endpoint = opts.endpoint === undefined ? "https://fcm.googleapis.com/fcm/send/abc" : opts.endpoint;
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

describe("名前の画面（招待を経由しないとき）", () => {
  const availabilityTab = {
    "/api/v1/auth/refresh": json(tokenBody()),
    "/api/v1/notifications/unread-count": json({ count: 0 }),
    "/api/v1/availabilities": empty,
    "/api/v1/recurrence-rules": empty,
    "/api/v1/me/presets": presets,
    "/api/v1/calendar/connections": json({ google: { status: "none", connectedAt: null } }),
    "/api/v1/wishes": empty,
  };

  it("名前がなければ、開こうとした画面の代わりに名前の画面を出し、保存するとその画面が出る（URL は変わらない）", async () => {
    window.history.replaceState(null, "", "/availability");
    const { calls } = mockFetch({ ...availabilityTab, "/api/v1/me": [json(me(null)), json(me("ゆう"))] });
    renderApp();
    expect(await screen.findByRole("heading", { name: "表示名を決めてください" })).toBeVisible();
    expect(screen.queryByRole("navigation", { name: "タブ" })).toBeNull();
    // 説明の文は1行だけ
    expect(notes()).toHaveLength(1);
    const button = screen.getByRole("button", { name: "これで始める" });
    expect(button).toBeDisabled();
    await userEvent.type(screen.getByLabelText("表示名"), "ゆう");
    await userEvent.click(button);
    expect(await screen.findByRole("heading", { name: "ここ暇", level: 1 })).toBeVisible();
    expect(window.location.pathname).toBe("/availability");
    const patch = calls.find((c) => c.url === "/api/v1/me" && c.init.method === "PATCH");
    expect(JSON.parse(String(patch?.init.body))).toEqual({ displayName: "ゆう" });
  });

  it("保存できなければ、静かな文言を出して名前の画面に留まる", async () => {
    window.history.replaceState(null, "", "/");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/me": [json(me(null)), problem(400, "validation_failed")],
    });
    renderApp();
    await userEvent.type(await screen.findByLabelText("表示名"), "ゆう");
    await userEvent.click(screen.getByRole("button", { name: "これで始める" }));
    const text = await screen.findByText("保存できませんでした。1〜20文字で入力してください。");
    expect(text.className).not.toMatch(/red|rose|error/);
    expect(screen.getByRole("heading", { name: "表示名を決めてください" })).toBeVisible();
  });

  it("名前の画面からログアウトできる", async () => {
    window.history.replaceState(null, "", "/");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/me": json(me(null)),
      "/api/v1/auth/logout": () => new Response(null, { status: 204 }),
    });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "ログアウト" }));
    expect(await screen.findByRole("link", { name: "Googleでログイン" })).toBeVisible();
  });

  it("GET /me が読めなければ、名前の画面で止めずにいつもの画面を出す", async () => {
    window.history.replaceState(null, "", "/availability");
    mockFetch({ ...availabilityTab, "/api/v1/me": problem(500, "internal") });
    renderApp();
    await waitForShellGone();
    expect(await screen.findByRole("heading", { name: "ここ暇", level: 1 })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "表示名を決めてください" })).toBeNull();
  });

  it("読み直しの設定が既定のままの QueryClient でも、GET /me が読めなければ1回だけ読み直して、いつもの画面を出す", async () => {
    window.history.replaceState(null, "", "/availability");
    const { calls } = mockFetch({ ...availabilityTab, "/api/v1/me": () => Promise.reject(new TypeError("Failed to fetch")) });
    renderApp(new QueryClient());
    await waitForShellGone();
    expect(await screen.findByRole("heading", { name: "ここ暇", level: 1 })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "表示名を決めてください" })).toBeNull();
    expect(calls.filter((c) => c.url === "/api/v1/me").length).toBeLessThanOrEqual(2);
  });

  it("GET /me を読み込むあいだは、読み込み中の表示を出す", async () => {
    window.history.replaceState(null, "", "/availability");
    const { calls } = mockFetch({ ...availabilityTab, "/api/v1/me": () => new Promise<Response>(() => {}) });
    renderApp();
    // ログインの確かめが済んで GET /me を読み始めたあと
    await waitFor(() => expect(calls.some((c) => c.url === "/api/v1/me")).toBe(true));
    expect(screen.getByRole("status", { name: "読み込み中" })).toBeVisible();
    // 読み込み中は、ログインの確認中と同じ殻（押せない下のタブ）。いつもの画面（週の帯）はまだ出さない（docs/specs/T-56-motion.md「M-05」）
    expect(screen.getByRole("navigation", { name: "タブ" })).toHaveAttribute("inert");
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("heading", { name: "表示名を決めてください" })).toBeNull();
  });

  it("名前があれば名前の画面を出さない", async () => {
    window.history.replaceState(null, "", "/availability");
    mockFetch({ ...availabilityTab, "/api/v1/me": json(me("ゆう")) });
    renderApp();
    await waitForShellGone();
    expect(await screen.findByRole("heading", { name: "ここ暇", level: 1 })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "表示名を決めてください" })).toBeNull();
  });
});

describe("友達になった直後の1画面（/welcome）", () => {
  const welcome = (routes: Parameters<typeof mockFetch>[0] = {}) => {
    window.history.replaceState(null, "", "/welcome");
    return mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/me": json(me("ゆう")),
      "/api/v1/me/presets": presets,
      "/api/v1/me/notification-preferences": json(PREFS),
      ...routes,
    });
  };

  it("説明の文は1行だけ。カレンダー連携の案内は出さない", async () => {
    welcome();
    renderApp();
    expect(await screen.findByRole("heading", { name: "友達になりました" })).toBeVisible();
    await screen.findByRole("heading", { name: "今日のここ暇を1つ出す" });
    expect(notes()).toHaveLength(1);
    expect(screen.queryByText(/カレンダー/)).toBeNull();
  });

  // 「どちらも」が何かを読んだあとに出す（docs/specs/T-67-first-time-copy.md「7.」）
  it("「どちらも、あとで設定からできます。」は2つの節のあと、画面の一番下（T-67「7.」）", async () => {
    welcome();
    renderApp();
    const first = (await screen.findByRole("heading", { name: "今日のここ暇を1つ出す" })).closest("section") as HTMLElement;
    const second = screen.getByRole("heading", { name: "お知らせを受け取る" }).closest("section") as HTMLElement;
    const note = screen.getByText("どちらも、あとで設定からできます。");
    expect(first.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(second.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(note.parentElement?.lastElementChild).toBe(note);
  });

  it("チップを押すと、今日のそのプリセットでここ暇を1つ作り（Idempotency-Key つき）、「出しました」と出して押せなくする", async () => {
    const { calls } = welcome({ "/api/v1/availabilities": created("2026-10-10") });
    renderApp();
    const section = (await screen.findByRole("heading", { name: "今日のここ暇を1つ出す" })).closest("section") as HTMLElement;
    await userEvent.click(within(section).getByRole("button", { name: /^夜/ }));
    expect(await screen.findByText("出しました")).toBeVisible();
    const post = calls.find((c) => c.url === "/api/v1/availabilities");
    expect(JSON.parse(String(post?.init.body))).toEqual({ date: "2026-10-10", preset: "night" });
    expect(new Headers(post?.init.headers).get("Idempotency-Key")).toBeTruthy();
    // 出せた「夜」だけが灯りの色。disabled でなく aria-disabled で押せない（docs/specs/T-65-review-small-fixes.md「5.」決めたこと8）
    const night = within(section).getByRole("button", { name: /^夜/ });
    expect(night.className).toContain("bg-lamp");
    expect(night).toHaveAttribute("aria-disabled", "true");
    expect(night).not.toBeDisabled();
    expect(night.className).not.toContain("opacity-");
    expect(night.textContent).toContain("✓");
    // 押したボタンは出せたボタンに替わる。フォーカスは出せたボタンへ（body に落とさない。docs/specs/T-47-a11y.md「5.」の表）
    await waitFor(() => expect(night).toHaveFocus());
    expect(within(section).getByRole("button", { name: /^昼/ })).toBeDisabled();
    expect(within(section).getByRole("button", { name: /^夕方/ })).toBeDisabled();
    // もう一度押しても・Enter を押しても送らない
    await userEvent.click(night);
    night.focus();
    await userEvent.keyboard("{Enter}");
    expect(calls.filter((c) => c.url === "/api/v1/availabilities" && c.init.method === "POST")).toHaveLength(1);
  });

  it("押す前の3つは枠のボタン（灯りの色の塗りでない）。送っている間は押したボタンだけが送信中", async () => {
    let release: () => void = () => {};
    const { calls } = welcome({
      "/api/v1/availabilities": () =>
        new Promise<Response>((r) => {
          release = () => r(created("2026-10-10")());
        }),
    });
    renderApp();
    const section = (await screen.findByRole("heading", { name: "今日のここ暇を1つ出す" })).closest("section") as HTMLElement;
    const buttons = within(section).getAllByRole("button");
    expect(buttons).toHaveLength(3);
    for (const b of buttons) {
      expect(b.className).not.toContain("bg-lamp");
      expect(b.className).toContain("border-line-strong");
    }
    await userEvent.click(within(section).getByRole("button", { name: /^夕方/ }));
    expect(within(section).getByRole("button", { name: /^夕方/ })).toHaveAttribute("data-pending", "true");
    expect(within(section).getByRole("button", { name: /^昼/ })).not.toHaveAttribute("data-pending");
    expect(within(section).getByRole("button", { name: /^夜/ })).not.toHaveAttribute("data-pending");
    // 送っている間にほかを押しても送らない
    await userEvent.click(within(section).getByRole("button", { name: /^夜/ }));
    expect(calls.filter((c) => c.url === "/api/v1/availabilities")).toHaveLength(1);
    release();
    expect(await screen.findByText("出しました")).toBeVisible();
    expect(within(section).getByRole("button", { name: /^夕方/ }).className).toContain("bg-lamp");
  });

  it("今日のうち終わったプリセットは押せない", async () => {
    // 16:00（日本時間）：昼（〜15:00）は終わっている
    vi.setSystemTime(new Date("2026-10-10T07:00:00Z"));
    welcome();
    renderApp();
    await screen.findByRole("heading", { name: "今日のここ暇を1つ出す" });
    expect(screen.getByRole("button", { name: /^昼/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^夕方/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: /^夜/ })).toBeEnabled();
  });

  it("今日のプリセットがすべて終わっていたら、明日の日付で出す", async () => {
    // 23:30（日本時間）
    vi.setSystemTime(new Date("2026-10-10T14:30:00Z"));
    const { calls } = welcome({ "/api/v1/availabilities": created("2026-10-11") });
    renderApp();
    await screen.findByRole("heading", { name: "明日のここ暇を1つ出す" });
    await userEvent.click(screen.getByRole("button", { name: /^昼/ }));
    await screen.findByText("出しました");
    const post = calls.find((c) => c.url === "/api/v1/availabilities");
    expect(JSON.parse(String(post?.init.body))).toEqual({ date: "2026-10-11", preset: "day" });
  });

  it("作れなければ（重なりの409）、静かな文言でここ暇タブへ促す", async () => {
    welcome({ "/api/v1/availabilities": problem(409, "invalid_state") });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: /^夜/ }));
    const text = await screen.findByText("出せませんでした。ここ暇タブから出してください。");
    expect(text.className).not.toMatch(/red|rose|error/);
    // 3つとも枠のボタンに戻る
    for (const name of [/^昼/, /^夕方/, /^夜/]) {
      const b = screen.getByRole("button", { name });
      expect(b.className).not.toContain("bg-lamp");
      expect(b).not.toHaveAttribute("aria-disabled");
    }
  });

  it("受け取れるブラウザなら「お知らせを受け取る」で許可を求めて購読し、endpoint を送る", async () => {
    const push = stubPush({ permission: "default", endpoint: null });
    const { calls } = welcome({
      "/api/v1/push/vapid-key": json({ publicKey: "BONDPuYKWDQXZ6vrw0gaiA" }),
      "/api/v1/push/subscriptions": () => new Response(null, { status: 204 }),
    });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "お知らせを受け取る" }));
    expect(await screen.findByText("この端末で受け取ります")).toBeVisible();
    expect(push.requestPermission).toHaveBeenCalled();
    const post = calls.find((c) => c.url === "/api/v1/push/subscriptions" && c.init.method === "POST");
    expect(JSON.parse(String(post?.init.body))).toEqual({ endpoint: "https://fcm.googleapis.com/fcm/send/new", keys: KEYS });
  });

  it("許可を取る前に、ロック画面の見本を2つ並べて選べる。初期値は「出さない」で、選ぶとすぐ保存する（T-35）", async () => {
    stubPush({ permission: "default", endpoint: null });
    let saved: Record<string, unknown> = PREFS;
    const { calls } = welcome({
      "/api/v1/me/notification-preferences": ({ init }) => {
        if (init.method === "PATCH") saved = { ...saved, ...(JSON.parse(String(init.body)) as object) };
        return json(saved)();
      },
    });
    renderApp();
    const group = await screen.findByRole("group", { name: "ロック画面に出す中身" });
    const hidden = within(group).getByRole("radio", { name: "出さない" });
    const detailed = within(group).getByRole("radio", { name: "名前と日時を出す" });
    await waitFor(() => expect(hidden).toBeChecked());
    expect(detailed).toHaveAccessibleDescription("見本：ゆいさんから誘いが届きました 11月28日(土) 19:00〜");
    await userEvent.click(detailed);
    await waitFor(() => expect(detailed).toBeChecked());
    const patch = calls.find((c) => c.url === "/api/v1/me/notification-preferences" && c.init.method === "PATCH");
    expect(JSON.parse(String(patch?.init.body))).toEqual({ lockScreen: "detailed" });
    // 選んでも、許可はボタンを押すまで求めない
    expect(screen.getByRole("button", { name: "お知らせを受け取る" })).toBeVisible();
    expect(notes()).toHaveLength(1);
    // 保存できても結果の帯は出さない（帯は通知の設定の画面だけ。docs/specs/T-81-settings-small-fixes.md「3.」）
    await waitFor(() => expect(calls.filter((c) => c.init.method === "PATCH")).toHaveLength(1));
    expect(screen.queryByText("保存しました")).toBeNull();
  });

  it("許可されなければ、静かな文言を出す", async () => {
    stubPush({ permission: "default", endpoint: null, grant: "denied" });
    welcome();
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "お知らせを受け取る" }));
    expect(await screen.findByText("通知が許可されていません。端末の設定で許可すると受け取れます")).toBeVisible();
  });

  it("登録できなければ、静かな文言で設定の通知へ促す", async () => {
    stubPush({ permission: "default", endpoint: null });
    welcome({
      "/api/v1/push/vapid-key": json({ publicKey: "BONDPuYKWDQXZ6vrw0gaiA" }),
      "/api/v1/push/subscriptions": problem(500, "internal"),
    });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "お知らせを受け取る" }));
    const text = await screen.findByText("受け取れるようにできませんでした。設定の通知からお試しください。");
    expect(text.className).not.toMatch(/red|rose|error/);
  });

  it("すでに受け取る状態なら、ボタンの代わりに「この端末で受け取ります」", async () => {
    stubPush({ permission: "granted" });
    welcome({ "/api/v1/push/subscriptions": () => new Response(null, { status: 204 }) });
    renderApp();
    expect(await screen.findByText("この端末で受け取ります")).toBeVisible();
    expect(screen.queryByRole("button", { name: "お知らせを受け取る" })).toBeNull();
  });

  it("受け取れないブラウザなら、ホーム画面に追加する案内へのリンクを出す", async () => {
    welcome();
    renderApp();
    expect(await screen.findByRole("link", { name: "ホーム画面に追加して、お知らせを受け取る" })).toHaveAttribute(
      "href",
      "/settings/install",
    );
    expect(screen.queryByRole("button", { name: "お知らせを受け取る" })).toBeNull();
  });

  it("プリセットを読み込めなければ、「もう一度」で読み直せる", async () => {
    welcome({ "/api/v1/me/presets": [problem(500, "internal"), presets] });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "もう一度" }));
    expect(await screen.findByRole("heading", { name: "今日のここ暇を1つ出す" })).toBeVisible();
    expect(screen.getByRole("button", { name: /^夜/ })).toBeEnabled();
  });

  it("「友達の一覧へ」で、何もせずに友達タブへ移れる", async () => {
    const { calls } = welcome({
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/friends": empty,
      "/api/v1/invite-links": empty,
    });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "友達の一覧へ" }));
    await waitFor(() => expect(window.location.pathname).toBe("/friends"));
    expect(calls.some((c) => c.url === "/api/v1/availabilities")).toBe(false);
  });
});

// 学生の時間帯（docs/specs/T-41-student-presets.md「振る舞い 4.」）
describe("直後の1画面の時間帯の名前と「学生の時間帯にする ›」（T-41）", () => {
  const student = json({
    day: { start: "12:00", end: "13:00", label: "lunch_break" },
    evening: { start: "16:15", end: "19:00", label: "after_4th_period" },
    night: { start: "19:00", end: "23:00", label: "night" },
  });

  it("3つのボタンの文字は今の各行の名前", async () => {
    window.history.replaceState(null, "", "/welcome");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/me": json(me("ゆう")),
      "/api/v1/me/presets": student,
      "/api/v1/me/notification-preferences": json(PREFS),
    });
    renderApp();
    const section = (await screen.findByRole("heading", { name: "今日のここ暇を1つ出す" })).closest("section") as HTMLElement;
    expect(within(section).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "昼休み12:00〜13:00",
      "4限のあと16:15〜19:00",
      "夜19:00〜23:00",
    ]);
  });

  it("「ここ暇を1つ出す」の下のリンクで時間帯プリセットを開き、履歴は置き換えず、戻るで直後の1画面に戻る", async () => {
    window.history.replaceState(null, "", "/welcome");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/me": json(me("ゆう")),
      "/api/v1/me/presets": presets,
      "/api/v1/me/notification-preferences": json(PREFS),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
    });
    renderApp();
    const section = (await screen.findByRole("heading", { name: "今日のここ暇を1つ出す" })).closest("section") as HTMLElement;
    const link = within(section).getByRole("link", { name: "学生の時間帯にする ›" });
    expect(link).toHaveAttribute("href", "/settings/presets");
    // 押せる大きさ（44px。docs/specs/T-47-a11y.md「1.」）
    expect(link.className).toMatch(/\bmin-h-11\b/);
    const depth = window.history.length;
    await userEvent.click(link);
    expect(await screen.findByRole("heading", { name: "時間帯プリセット", level: 1 })).toBeVisible();
    expect(window.location.pathname).toBe("/settings/presets");
    expect(window.history.length).toBe(depth + 1);
    // 学年などは聞かない
    expect(screen.queryByText(/学年|年齢/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "戻る" }));
    expect(await screen.findByRole("heading", { name: "友達になりました" })).toBeVisible();
    expect(window.location.pathname).toBe("/welcome");
  });
});
