import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import swSource from "../../public/sw.js?raw";
import { tokenStore } from "../auth/tokenStore";
import { handlePushOpenMessage } from "../notifications/pushOpen";
import { isNotificationPath, notificationKindSchema, notificationPathOf } from "@kokohima/shared";
import { json, mockFetch, renderApp, tokenBody } from "../test/helpers";
import { unreadLabel } from "../ui/Navigation";

// お知らせ一覧・通知の設定・プッシュの購読（docs/specs/T-07-notification.md「お知らせ一覧」「プッシュの購読と Service Worker」）

const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const FRIEND = "11111111-1111-4111-8111-111111111111";
const aki = { id: FRIEND, displayName: "あき", avatarUrl: null, withdrawn: false };
const item = (n: number, kind: string, over: Record<string, unknown> = {}) => ({
  id: ID(n),
  kind,
  actor: null,
  subjectId: null,
  count: null,
  device: null,
  createdAt: "2026-10-10T00:00:00.000Z",
  readAt: null,
  ...over,
});
const page = (items: unknown[]) => json({ items, nextCursor: null });
const noContent = () => new Response(null, { status: 204 });
const prefs = { invites: true, broadcasts: true, meetups: true, friends: true, calendar: true, lockScreen: "hidden" };
const KEYS = { p256dh: "BP".padEnd(87, "A"), auth: "au".padEnd(22, "A") };

beforeEach(() => {
  tokenStore.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** プッシュが使えるブラウザのふり */
function stubPush(opts: { permission?: NotificationPermission; endpoint?: string | null } = {}) {
  const endpoint = opts.endpoint === undefined ? "https://fcm.googleapis.com/fcm/send/abc" : opts.endpoint;
  const unsubscribe = vi.fn(async () => true);
  const sub = (url: string) => ({ endpoint: url, unsubscribe, toJSON: () => ({ endpoint: url, keys: KEYS }) });
  let current = endpoint ? sub(endpoint) : null;
  const subscribe = vi.fn(async () => (current = sub("https://fcm.googleapis.com/fcm/send/new")));
  const registration = { pushManager: { getSubscription: async () => current, subscribe } };
  const requestPermission = vi.fn(async () => "granted" as NotificationPermission);
  vi.stubGlobal("PushManager", function PushManager() {});
  vi.stubGlobal("Notification", { permission: opts.permission ?? "granted", requestPermission });
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { register: vi.fn(async () => registration), getRegistration: async () => registration, ready: Promise.resolve(registration) },
  });
  return { subscribe, unsubscribe, requestPermission };
}
afterEach(() => {
  Reflect.deleteProperty(navigator, "serviceWorker");
});

describe("お知らせ一覧", () => {
  it("種類ごとの文言を出し、対象の画面へのリンクにする。断り・キャンセルも同じ静かな見た目", async () => {
    window.history.replaceState(null, "", "/notifications");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/notifications/unread-count": json({ count: 3 }),
      "/api/v1/notifications/read": noContent,
      "/api/v1/notifications": page([
        item(1, "invite_received", { actor: aki, subjectId: "i1" }),
        item(2, "invite_declined", { actor: aki, subjectId: "i2", readAt: "2026-10-10T00:00:00.000Z" }),
        item(3, "meetup_cancelled", { subjectId: "m1", readAt: "2026-10-10T00:00:00.000Z" }),
        item(4, "broadcast_received", { actor: { ...aki, displayName: null }, subjectId: "b1" }),
        item(5, "availability_cancelled", { count: 2 }),
        item(6, "calendar_reauth"),
        item(7, "new_login", { device: "Chrome / Windows" }),
        item(8, "meetup_left", { subjectId: "m2" }),
      ]),
    });
    renderApp();
    expect(await screen.findByRole("link", { name: "未読：あきさんから誘いが届きました" })).toHaveAttribute("href", "/invites/i1");
    const declined = screen.getByRole("link", { name: "あきさんは今回は難しいみたい" });
    const cancelled = screen.getByRole("link", { name: "予定がなくなりました" });
    expect(cancelled).toHaveAttribute("href", "/meetups/m1");
    for (const quiet of [declined, cancelled]) {
      expect(quiet.className).not.toMatch(/red|rose|error|danger/);
    }
    expect(screen.getByRole("link", { name: "未読：名前未設定の友達さんが募集しています" })).toHaveAttribute("href", "/broadcasts/b1");
    expect(screen.getByRole("link", { name: "未読：カレンダーの予定と重なったここ暇を2件取り消しました" })).toHaveAttribute("href", "/availability");
    expect(screen.getByRole("link", { name: "未読：カレンダーの連携が切れました" })).toHaveAttribute("href", "/settings/calendar");
    expect(screen.getByRole("link", { name: "未読：新しい端末でログインがありました（Chrome / Windows）" })).toHaveAttribute("href", "/settings/account?from=new_login");
    expect(screen.getByRole("link", { name: "未読：予定から1人抜けました" })).toBeVisible();
  });

  it("相手が退会などで読めない（actor が null）ときは、名前のない文言にする", async () => {
    window.history.replaceState(null, "", "/notifications");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/notifications/read": noContent,
      "/api/v1/notifications": page([
        item(1, "invite_received", { subjectId: "i1" }),
        item(2, "invite_declined", { subjectId: "i2" }),
        item(3, "meetup_confirmed", { subjectId: "m1" }),
        item(4, "friend_added", { subjectId: FRIEND }),
      ]),
    });
    renderApp();
    expect(await screen.findByRole("link", { name: "未読：誘いが届きました" })).toHaveAttribute("href", "/invites/i1");
    expect(screen.getByRole("link", { name: "未読：誘いに返事がありました" })).toBeVisible();
    expect(screen.getByRole("link", { name: "未読：予定が決まりました" })).toBeVisible();
    expect(screen.getByRole("link", { name: "未読：友達が増えました" })).toBeVisible();
    expect(screen.queryByText(/名前未設定の友達/)).toBeNull();
  });

  it("ヘッダーの鐘に未読の数を出す（赤を使わない）。一覧を開いたら、いちばん新しい id で既読にし、戻ると数が消える", async () => {
    window.history.replaceState(null, "", "/");
    const { calls } = mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/friend-availabilities": page([]),
      "/api/v1/notifications/unread-count": [json({ count: 2 }), json({ count: 0 })],
      "/api/v1/notifications/read": noContent,
      "/api/v1/notifications": page([item(2, "calendar_reauth"), item(1, "calendar_reauth")]),
    });
    renderApp();
    const bell = await screen.findByRole("link", { name: "お知らせ 2件の未読" });
    expect(within(bell).getByText("2").className).not.toMatch(/red|rose/);
    await userEvent.click(bell);
    expect(await screen.findByRole("heading", { name: "お知らせ" })).toBeVisible();
    await waitFor(() => expect(calls.some((c) => c.url === "/api/v1/notifications/read")).toBe(true));
    const read = calls.filter((c) => c.url === "/api/v1/notifications/read");
    expect(read).toHaveLength(1);
    expect(read[0]?.init.method).toBe("POST");
    expect(JSON.parse(String(read[0]?.init.body))).toEqual({ upTo: ID(2) });
    await userEvent.click(screen.getByRole("button", { name: "戻る" }));
    expect(await screen.findByRole("link", { name: "お知らせ" })).toBeVisible();
  });

  it.each([
    [0, null, "お知らせ"],
    [1, "1", "お知らせ 1件の未読"],
    [98, "98", "お知らせ 98件の未読"],
    [99, "99+", "お知らせ 99件以上の未読"],
  ])("未読が %i 件なら、数は %s で読み上げは「%s」（API は99で頭打ち）", (count, badge, label) => {
    expect(unreadLabel(count)).toEqual({ badge, label });
  });

  it("お知らせがなければ、既読の API を呼ばない", async () => {
    window.history.replaceState(null, "", "/notifications");
    const { calls } = mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/notifications": page([]),
    });
    renderApp();
    expect(await screen.findByText("お知らせはありません")).toBeVisible();
    expect(calls.some((c) => c.url === "/api/v1/notifications/read")).toBe(false);
  });

  it("友達追加のお知らせの「この人に見せない」：押すと見せないにして静かに知らせる", async () => {
    window.history.replaceState(null, "", "/notifications");
    const { calls } = mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/notifications/unread-count": json({ count: 1 }),
      "/api/v1/notifications/read": noContent,
      "/api/v1/notifications": page([item(1, "friend_added", { actor: aki, subjectId: FRIEND })]),
      [`/api/v1/friends/${FRIEND}`]: json({}),
    });
    renderApp();
    expect(await screen.findByRole("link", { name: "未読：あきさんと友達になりました" })).toHaveAttribute("href", `/friends/${FRIEND}`);
    await userEvent.click(screen.getByRole("button", { name: "この人に見せない" }));
    // 結果の帯に出し、本文の流れ（お知らせの行の中）には置かない（docs/specs/T-56-motion.md「M-09」）
    const band = screen.getByTestId("result-band");
    expect(await within(band).findByText("見せないにしました")).toBeVisible();
    expect(band.innerHTML).not.toMatch(/red|rose/);
    expect(within(screen.getByRole("main")).queryByText("見せないにしました")).toBeNull();
    const patch = calls.find((c) => c.url === `/api/v1/friends/${FRIEND}`);
    expect(patch?.init.method).toBe("PATCH");
    expect(JSON.parse(String(patch?.init.body))).toEqual({ sharesMyAvailability: false });
    expect(screen.queryByRole("button", { name: "この人に見せない" })).toBeNull();
  });

  it("友達でなくなっていれば（404）、ボタンを消す", async () => {
    window.history.replaceState(null, "", "/notifications");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/notifications/unread-count": json({ count: 1 }),
      "/api/v1/notifications/read": noContent,
      "/api/v1/notifications": page([item(1, "friend_added", { actor: aki, subjectId: FRIEND })]),
      [`/api/v1/friends/${FRIEND}`]: json({ type: "not_found" }, 404),
    });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "この人に見せない" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "この人に見せない" })).toBeNull());
    expect(screen.queryByText("見せないにしました")).toBeNull();
  });
});

describe("通知の設定", () => {
  it("種別ごとのスイッチが5つ。切り替えると、その種別だけを PATCH する", async () => {
    window.history.replaceState(null, "", "/settings/notifications");
    const { calls } = mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/me/notification-preferences": ({ init }) =>
        json(init.method === "PATCH" ? { ...prefs, invites: false } : calls.some((c) => c.init.method === "PATCH") ? { ...prefs, invites: false } : prefs)(),
    });
    renderApp();
    const invites = await screen.findByRole("switch", { name: "誘い" });
    expect(screen.getAllByRole("switch")).toHaveLength(5);
    expect(invites).toBeChecked();
    expect(screen.getByText("新しい端末でのログインのお知らせは止められません（メールで届きます。LINEでログインした人には、お知らせ一覧にだけ出します）")).toBeVisible();
    await userEvent.click(invites);
    await waitFor(() => expect(invites).not.toBeChecked());
    const patch = calls.find((c) => c.init.method === "PATCH");
    expect(JSON.parse(String(patch?.init.body))).toEqual({ invites: false });
    expect(screen.getByRole("switch", { name: "募集" })).toBeChecked();
  });

  it("続けて押すと、PATCH を1つずつ順に送る。前の PATCH が失敗しても、その種別だけを戻し、あとの変更は残す（#116）", async () => {
    window.history.replaceState(null, "", "/settings/notifications");
    let server = { ...prefs };
    const pending: { body: Record<string, boolean>; resolve: (r: Response) => void }[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/me/notification-preferences": ({ init }) => {
        if (init.method !== "PATCH") return json(server)();
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        return new Promise<Response>((resolve) => {
          pending.push({
            body: JSON.parse(String(init.body)) as Record<string, boolean>,
            resolve: (r) => {
              inFlight -= 1;
              resolve(r);
            },
          });
        });
      },
    });
    renderApp();
    const invites = await screen.findByRole("switch", { name: "誘い" });
    const friends = screen.getByRole("switch", { name: "友達" });
    await userEvent.click(invites);
    await userEvent.click(friends);
    // どちらもすぐ切り替わって見える。送るのは1つめだけ
    expect(invites).not.toBeChecked();
    expect(friends).not.toBeChecked();
    await waitFor(() => expect(pending).toHaveLength(1));
    expect(pending[0]?.body).toEqual({ invites: false });

    // 1つめが失敗：誘いだけ戻り、友達のオフは残る。そのあと2つめを送る
    pending[0]?.resolve(json({ code: "internal" }, 500)());
    await waitFor(() => expect(invites).toBeChecked());
    expect(friends).not.toBeChecked();
    expect(await screen.findByText("変更できませんでした。もう一度お試しください")).toBeVisible();
    await waitFor(() => expect(pending).toHaveLength(2));
    expect(pending[1]?.body).toEqual({ friends: false });

    server = { ...prefs, friends: false };
    pending[1]?.resolve(json(server)());
    await waitFor(() => expect(inFlight).toBe(0));
    await waitFor(() => expect(friends).not.toBeChecked());
    expect(invites).toBeChecked();
    expect(maxInFlight).toBe(1);
  });

  it("同じスイッチを続けて押して前の PATCH が失敗しても、あとに並んだ PATCH の値を古い値に戻さない（#116）", async () => {
    window.history.replaceState(null, "", "/settings/notifications");
    let server: Record<string, unknown> = { ...prefs };
    const pending: { body: Record<string, unknown>; resolve: (ok: boolean) => void }[] = [];
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/me/notification-preferences": ({ init }) => {
        if (init.method !== "PATCH") return json(server)();
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        return new Promise<Response>((resolve) => {
          pending.push({
            body,
            resolve: (ok) => {
              if (!ok) return resolve(json({ code: "internal" }, 500)());
              server = { ...server, ...body };
              resolve(json(server)());
            },
          });
        });
      },
    });
    renderApp();
    const invites = await screen.findByRole("switch", { name: "誘い" });
    // オフ → オン → オフ
    await userEvent.click(invites);
    await userEvent.click(invites);
    await userEvent.click(invites);
    expect(invites).not.toBeChecked();
    await waitFor(() => expect(pending).toHaveLength(1));
    expect(pending[0]?.body).toEqual({ invites: false });

    // 最初の PATCH だけ失敗：あとに並んだ「オフ」の表示を「オン」に戻さない
    pending[0]?.resolve(false);
    await waitFor(() => expect(pending).toHaveLength(2));
    expect(pending[1]?.body).toEqual({ invites: true });
    expect(invites).not.toBeChecked();

    pending[1]?.resolve(true);
    await waitFor(() => expect(pending).toHaveLength(3));
    expect(pending[2]?.body).toEqual({ invites: false });
    expect(invites).not.toBeChecked();
    pending[2]?.resolve(true);
    await waitFor(() => expect(server).toEqual({ ...prefs, invites: false }));
    expect(invites).not.toBeChecked();
  });

  it("スイッチとロック画面を続けて変えても、PATCH は1つずつ順に送り、どちらの変更も残る（#116・T-35）", async () => {
    window.history.replaceState(null, "", "/settings/notifications");
    let server: Record<string, unknown> = { ...prefs };
    const pending: { body: Record<string, unknown>; resolve: () => void }[] = [];
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/me/notification-preferences": ({ init }) => {
        if (init.method !== "PATCH") return json(server)();
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        return new Promise<Response>((resolve) => {
          pending.push({
            body,
            resolve: () => {
              server = { ...server, ...body };
              resolve(json(server)());
            },
          });
        });
      },
    });
    renderApp();
    const meetups = await screen.findByRole("switch", { name: /^予定/ });
    const group = screen.getByRole("group", { name: "ロック画面に出す中身" });
    const detailed = within(group).getByRole("radio", { name: "名前と日時を出す" });
    await waitFor(() => expect(within(group).getByRole("radio", { name: "出さない" })).toBeChecked());
    await userEvent.click(meetups);
    await userEvent.click(detailed);
    expect(meetups).not.toBeChecked();
    expect(detailed).toBeChecked();
    await waitFor(() => expect(pending).toHaveLength(1));
    expect(pending[0]?.body).toEqual({ meetups: false });
    pending[0]?.resolve();
    await waitFor(() => expect(pending).toHaveLength(2));
    expect(pending[1]?.body).toEqual({ lockScreen: "detailed" });
    // 2つめを送っている間も、取り直しで表示を戻さない
    expect(detailed).toBeChecked();
    pending[1]?.resolve();
    await waitFor(() => expect(server).toEqual({ ...prefs, meetups: false, lockScreen: "detailed" }));
    expect(meetups).not.toBeChecked();
    expect(detailed).toBeChecked();
  });

  it("ロック画面の見本を2つ並べて、いつでも変えられる。今の設定に印が付き、選ぶとその項目だけを PATCH する（T-35）", async () => {
    window.history.replaceState(null, "", "/settings/notifications");
    let saved: Record<string, unknown> = { ...prefs, lockScreen: "detailed" };
    const { calls } = mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/me/notification-preferences": ({ init }) => {
        if (init.method === "PATCH") saved = { ...saved, ...(JSON.parse(String(init.body)) as object) };
        return json(saved)();
      },
    });
    renderApp();
    const group = await screen.findByRole("group", { name: "ロック画面に出す中身" });
    const hidden = within(group).getByRole("radio", { name: "出さない" });
    await waitFor(() => expect(within(group).getByRole("radio", { name: "名前と日時を出す" })).toBeChecked());
    expect(hidden).toHaveAccessibleDescription("見本：誘いが届きました");
    expect(within(group).getByText("どちらでも、ひとこと・場所・リンクは出ません")).toBeVisible();
    expect(screen.getByText("断り・見送り・取り消しと、夜22時〜朝7時は鳴らさず、お知らせ一覧にだけ残します")).toBeVisible();
    await userEvent.click(hidden);
    await waitFor(() => expect(hidden).toBeChecked());
    const patch = calls.find((c) => c.init.method === "PATCH");
    expect(JSON.parse(String(patch?.init.body))).toEqual({ lockScreen: "hidden" });
    // 選んだ枠は lamp の輪。赤やエラーの色を使わない
    expect(hidden.closest("label")?.className).toMatch(/border-lamp-line/);
    expect(group.innerHTML).not.toMatch(/red|rose|error/);
  });

  it("ロック画面：今の設定を読み込むまでは、どちらにも印を付けず選べない（T-35）", async () => {
    window.history.replaceState(null, "", "/settings/notifications");
    let release: (r: Response) => void = () => undefined;
    const pending = new Promise<Response>((resolve) => (release = resolve));
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/me/notification-preferences": () => pending,
    });
    renderApp();
    const group = await screen.findByRole("group", { name: "ロック画面に出す中身" });
    const radios = within(group).getAllByRole("radio");
    for (const r of radios) {
      expect(r).not.toBeChecked();
      expect(r).toBeDisabled();
      expect(r.closest("label")?.className).not.toMatch(/border-lamp-line/);
    }
    release(json({ ...prefs, lockScreen: "detailed" })());
    await waitFor(() => expect(within(group).getByRole("radio", { name: "名前と日時を出す" })).toBeChecked());
    expect(within(group).getByRole("radio", { name: "出さない" })).not.toBeChecked();
  });

  it("ロック画面：今の設定を読み込めなければ、静かな文と「もう一度」を出す（T-35）", async () => {
    window.history.replaceState(null, "", "/settings/notifications");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/me/notification-preferences": json({ code: "internal", message: "x" }, 500),
    });
    renderApp();
    const group = await screen.findByRole("group", { name: "ロック画面に出す中身" });
    const message = await within(group).findByText("今の設定を読み込めませんでした。もう一度お試しください");
    expect(message.closest("div")?.className ?? "").not.toMatch(/red|rose|error/);
    expect(within(group).getByRole("button", { name: /もう一度/ })).toBeVisible();
    for (const r of within(group).getAllByRole("radio")) expect(r).not.toBeChecked();
  });

  it("ロック画面：保存できなければ元の選択に戻し、静かな色で「変更できませんでした」と出す（T-35）", async () => {
    window.history.replaceState(null, "", "/settings/notifications");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/me/notification-preferences": ({ init }) =>
        init.method === "PATCH" ? json({ code: "internal", message: "x" }, 500)() : json(prefs)(),
    });
    renderApp();
    const group = await screen.findByRole("group", { name: "ロック画面に出す中身" });
    const hidden = within(group).getByRole("radio", { name: "出さない" });
    const detailed = within(group).getByRole("radio", { name: "名前と日時を出す" });
    await waitFor(() => expect(hidden).toBeChecked());
    await userEvent.click(detailed);
    const message = await within(group).findByText("変更できませんでした。もう一度お試しください");
    expect(message).toHaveClass("text-ink-muted");
    expect(message.className).not.toMatch(/red|rose|error|danger/);
    await waitFor(() => expect(hidden).toBeChecked());
    expect(detailed).not.toBeChecked();
  });

  it("ロック画面：オフラインの間は選べない（T-35）", async () => {
    window.history.replaceState(null, "", "/settings/notifications");
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const { calls } = mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/me/notification-preferences": json(prefs),
    });
    renderApp();
    const group = await screen.findByRole("group", { name: "ロック画面に出す中身" });
    await waitFor(() => expect(within(group).getByRole("radio", { name: "出さない" })).toBeChecked());
    for (const r of within(group).getAllByRole("radio")) expect(r).toBeDisabled();
    await userEvent.click(within(group).getByText("名前と日時を出す"));
    expect(calls.some((c) => c.init.method === "PATCH")).toBe(false);
    onLine.mockRestore();
  });

  it("プッシュが使えない端末では、ホーム画面への追加とメールの案内を出す", async () => {
    window.history.replaceState(null, "", "/settings/notifications");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/me/notification-preferences": json(prefs),
    });
    renderApp();
    expect(await screen.findByText("ホーム画面に追加すると通知を受け取れます。追加しない場合はメールで届きます（LINEでログインした人はメールアドレスがないので、お知らせ一覧にだけ残ります）")).toBeVisible();
    expect(screen.queryByRole("button", { name: "この端末でプッシュ通知を受け取る" })).toBeNull();
    expect(screen.getByRole("link", { name: "追加の方法" })).toHaveAttribute("href", "/settings/install");
  });

  it("「この端末でプッシュ通知を受け取る」：許可を取り、公開鍵で購読し、endpoint と暗号化の鍵を送る。やめると endpoint だけで DELETE する", async () => {
    window.history.replaceState(null, "", "/settings/notifications");
    const push = stubPush({ permission: "default", endpoint: null });
    const { calls } = mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/me/notification-preferences": json(prefs),
      "/api/v1/push/vapid-key": json({ publicKey: "BONDPuYKWDQXZ6vrw0gaiA" }),
      "/api/v1/push/subscriptions": noContent,
    });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "この端末でプッシュ通知を受け取る" }));
    await screen.findByRole("button", { name: "この端末でのプッシュ通知をやめる" });
    expect(push.requestPermission).toHaveBeenCalled();
    expect(push.subscribe).toHaveBeenCalledWith(expect.objectContaining({ userVisibleOnly: true }));
    const post = calls.find((c) => c.url === "/api/v1/push/subscriptions" && c.init.method === "POST");
    expect(JSON.parse(String(post?.init.body))).toEqual({ endpoint: "https://fcm.googleapis.com/fcm/send/new", keys: KEYS });

    vi.stubGlobal("Notification", { permission: "granted", requestPermission: push.requestPermission });
    await userEvent.click(screen.getByRole("button", { name: "この端末でのプッシュ通知をやめる" }));
    await screen.findByRole("button", { name: "この端末でプッシュ通知を受け取る" });
    const del = calls.find((c) => c.url === "/api/v1/push/subscriptions" && c.init.method === "DELETE");
    expect(JSON.parse(String(del?.init.body))).toEqual({ endpoint: "https://fcm.googleapis.com/fcm/send/new" });
    expect(push.unsubscribe).toHaveBeenCalled();
  });
});

describe("購読の送り直しとログアウト", () => {
  const home = {
    "/api/v1/auth/refresh": json(tokenBody()),
    "/api/v1/notifications/unread-count": json({ count: 0 }),
    "/api/v1/me": json({ id: FRIEND, displayName: "じぶん", avatarUrl: null, timezone: "Asia/Tokyo" }),
    "/api/v1/friends": page([]),
    "/api/v1/invite-links": page([]),
    "/api/v1/push/subscriptions": noContent,
  };

  it("アプリを開くと（ログイン中・許可済み）、いまの endpoint と鍵を送り直す", async () => {
    window.history.replaceState(null, "", "/friends");
    stubPush();
    const { calls } = mockFetch(home);
    renderApp();
    await waitFor(() => expect(calls.some((c) => c.url === "/api/v1/push/subscriptions")).toBe(true));
    const post = calls.find((c) => c.url === "/api/v1/push/subscriptions");
    expect(post?.init.method).toBe("POST");
    expect(JSON.parse(String(post?.init.body))).toEqual({ endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: KEYS });
  });

  it("通知を許可していなければ、送り直さない", async () => {
    window.history.replaceState(null, "", "/settings/account");
    stubPush({ permission: "default" });
    const { calls } = mockFetch(home);
    renderApp();
    await screen.findByRole("button", { name: "ログアウト" });
    expect(calls.some((c) => c.url === "/api/v1/push/subscriptions")).toBe(false);
  });

  it("ログアウトの前に、この端末の購読を消す", async () => {
    window.history.replaceState(null, "", "/settings/account");
    stubPush();
    const { calls } = mockFetch({ ...home, "/api/v1/auth/logout": noContent });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "ログアウト" }));
    await waitFor(() => expect(calls.some((c) => c.url === "/api/v1/auth/logout")).toBe(true));
    const order = calls.filter((c) => c.init.method === "DELETE" || c.url === "/api/v1/auth/logout").map((c) => `${c.init.method} ${c.url}`);
    expect(order).toEqual(["DELETE /api/v1/push/subscriptions", "POST /api/v1/auth/logout"]);
  });
});

describe("Service Worker", () => {
  type FakeWindow = { url: string; focused: boolean; focus: ReturnType<typeof vi.fn>; postMessage: ReturnType<typeof vi.fn> };
  /** 開いている窓のふり。app が false の窓（紹介のページ・ガチャ・古い画面）は ping に答えない */
  const win = (url: string, opts: { focused?: boolean; focusFails?: boolean; app?: boolean } = {}): FakeWindow => {
    const w: FakeWindow = {
      url,
      focused: opts.focused ?? false,
      focus: vi.fn(),
      postMessage: vi.fn(),
    };
    w.postMessage.mockImplementation((data: unknown, ports?: MessagePort[]) => {
      // アプリの画面の pushOpen.ts と同じく、聞かれたら渡された口に答える
      if (opts.app !== false && (data as { type?: string } | null)?.type === "kokohima:ping") handlePushOpenMessage(data, ports ?? []);
    });
    w.focus.mockImplementation(async () => {
      if (opts.focusFails) throw new DOMException("not allowed", "InvalidAccessError");
      return w;
    });
    return w;
  };

  function load(windows: FakeWindow[] = []) {
    const listeners = new Map<string, (event: unknown) => void>();
    const self = {
      addEventListener: (type: string, fn: (event: unknown) => void) => listeners.set(type, fn),
      location: new URL("https://kokohima.app/sw.js"),
      registration: { showNotification: vi.fn(async () => undefined) },
      clients: { openWindow: vi.fn(async () => null), matchAll: vi.fn(async () => windows) },
      fetch: vi.fn(),
    };
    new Function("self", swSource)(self);
    return { listeners, self };
  }

  const pushWith = (data: unknown) => {
    const { listeners, self } = load();
    const waitUntil = vi.fn();
    listeners.get("push")?.({ waitUntil, data });
    expect(waitUntil).toHaveBeenCalledWith(expect.any(Promise));
    return self.registration.showNotification;
  };

  /** 通知を押す。data は showNotification に渡した data（古い通知は undefined） */
  async function click(data: unknown, windows: FakeWindow[] = []) {
    const { listeners, self } = load(windows);
    const close = vi.fn();
    let done: Promise<unknown> | undefined;
    listeners.get("notificationclick")?.({ waitUntil: (p: Promise<unknown>) => (done = p), notification: { close, data } });
    expect(close).toHaveBeenCalled();
    await done;
    return self.clients;
  }

  it("push：中身の本文（種類に応じた文）を waitUntil で出す。同じお知らせは同じ tag（T-35）。行き先を data に持つ（T-104）", () => {
    const show = pushWith({ json: () => ({ v: 1, id: ID(1), body: "誘いが届きました", path: `/invites/${ID(9)}` }) });
    expect(show).toHaveBeenCalledWith("ここ暇", { body: "誘いが届きました", tag: `kokohima-${ID(1)}`, data: { path: `/invites/${ID(9)}` } });
  });

  it("push：行き先がない・決めた形でないときは、お知らせ一覧を行き先にする", () => {
    for (const path of [undefined, null, 1, "https://evil.example/invites/x", "//evil.example/x", "/rings/x", "/invites/a/b"]) {
      const show = pushWith({ json: () => ({ v: 1, id: ID(1), body: "誘いが届きました", path }) });
      expect(show).toHaveBeenCalledWith("ここ暇", { body: "誘いが届きました", tag: `kokohima-${ID(1)}`, data: { path: "/notifications" } });
    }
  });

  it("push：中身がない・読めない・形が違うときは、決まった文言を出す", () => {
    for (const data of [
      null,
      { json: () => { throw new SyntaxError("bad"); } },
      { json: () => ({ v: 2, body: "未来の形", path: "/invites" }) },
      { json: () => ({ v: 1, body: "" }) },
      { json: () => ({ v: 1, body: 1 }) },
    ]) {
      expect(pushWith(data)).toHaveBeenCalledWith("ここ暇", {
        body: "新しいお知らせがあります",
        tag: "kokohima",
        data: { path: "/notifications" },
      });
    }
  });

  it("push：長すぎる本文は200字で切る", () => {
    const show = pushWith({ json: () => ({ v: 1, id: ID(2), body: "あ".repeat(500) }) });
    expect(show).toHaveBeenCalledWith("ここ暇", { body: "あ".repeat(200), tag: `kokohima-${ID(2)}`, data: { path: "/notifications" } });
  });

  it("notificationclick：開いている窓がなければ、行き先を新しい窓で開く。API を呼ばず、キャッシュもしない", async () => {
    const clients = await click({ path: `/invites/${ID(3)}` });
    expect(clients.matchAll).toHaveBeenCalledWith({ type: "window", includeUncontrolled: true });
    expect(clients.openWindow).toHaveBeenCalledWith(`/invites/${ID(3)}`);
    const { listeners } = load();
    expect([...listeners.keys()].sort()).toEqual(["activate", "fetch", "install", "notificationclick", "push"]);
    expect(swSource).not.toMatch(/importScripts|pushsubscriptionchange/);
  });

  it("notificationclick：同じ origin の開いている窓があれば、前に出してその窓で行き先へ移ってもらう（新しく開かない）", async () => {
    const other = win("https://kokohima.app/friends");
    const focused = win("https://kokohima.app/availability", { focused: true });
    const clients = await click({ path: `/meetups/${ID(4)}` }, [other, focused]);
    expect(focused.focus).toHaveBeenCalled();
    expect(focused.postMessage).toHaveBeenCalledWith({ type: "kokohima:open", path: `/meetups/${ID(4)}` });
    expect(other.focus).not.toHaveBeenCalled();
    expect(other.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: "kokohima:open" }));
    expect(clients.openWindow).not.toHaveBeenCalled();

    // 前に出ている窓がなければ、最初の窓（いちばん最近使った窓）
    const first = win("https://kokohima.app/");
    const second = win("https://kokohima.app/invites");
    await click({ path: "/friends" }, [first, second]);
    expect(first.postMessage).toHaveBeenCalledWith({ type: "kokohima:open", path: "/friends" });
    expect(second.focus).not.toHaveBeenCalled();
  });

  it("notificationclick：ほかの origin の窓には移らず、前に出せないときは新しい窓で開く", async () => {
    const foreign = win("https://evil.example/", { focused: true });
    let clients = await click({ path: "/availability" }, [foreign]);
    expect(foreign.focus).not.toHaveBeenCalled();
    expect(foreign.postMessage).not.toHaveBeenCalled();
    expect(clients.openWindow).toHaveBeenCalledWith("/availability");

    const stuck = win("https://kokohima.app/", { focusFails: true });
    clients = await click({ path: "/availability" }, [stuck]);
    expect(stuck.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: "kokohima:open" }));
    expect(clients.openWindow).toHaveBeenCalledWith("/availability");
  });

  it("notificationclick：答えない窓（紹介のページ・ガチャ・古い画面）は前に出さず、答えたアプリの窓で開く。どれも答えなければ新しい窓で開く", async () => {
    const landing = win("https://kokohima.app/landing", { focused: true, app: false });
    const app = win("https://kokohima.app/availability");
    let clients = await click({ path: `/invites/${ID(6)}` }, [landing, app]);
    expect(landing.focus).not.toHaveBeenCalled();
    expect(landing.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: "kokohima:open" }));
    expect(app.focus).toHaveBeenCalled();
    expect(app.postMessage).toHaveBeenCalledWith({ type: "kokohima:open", path: `/invites/${ID(6)}` });
    expect(clients.openWindow).not.toHaveBeenCalled();

    const gacha = win("https://kokohima.app/gacha", { focused: true, app: false });
    clients = await click({ path: `/invites/${ID(6)}` }, [gacha]);
    expect(gacha.focus).not.toHaveBeenCalled();
    expect(gacha.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: "kokohima:open" }));
    expect(clients.openWindow).toHaveBeenCalledWith(`/invites/${ID(6)}`);
  });

  it("notificationclick：行き先がない（古い通知）・決めた形でないときは、お知らせ一覧", async () => {
    for (const data of [undefined, null, "x", {}, { path: "https://evil.example/" }, { path: "//evil.example" }, { path: "/settings" }]) {
      const clients = await click(data);
      expect(clients.openWindow).toHaveBeenCalledWith("/notifications");
    }
    const open = win("https://kokohima.app/");
    await click({ path: "javascript:alert(1)" }, [open]);
    expect(open.postMessage).toHaveBeenCalledWith({ type: "kokohima:open", path: "/notifications" });
  });

  it("行き先の形は、packages/shared の isNotificationPath と同じ答え（お知らせ一覧の行のどの行き先も開ける）", async () => {
    const samples = [
      ...notificationKindSchema.options.flatMap((kind) => [ID(5), null].map((subjectId) => notificationPathOf({ kind, subjectId }))),
      "/notifications",
      "/settings",
      "/settings/account",
      "/rings/abc",
      "/invites/a/b",
      `/invites/${"a".repeat(65)}`,
      "/invites/a%2F",
      "https://kokohima.app/invites",
      "//evil.example/invites/x",
    ];
    for (const path of samples) {
      const clients = await click({ path });
      expect(clients.openWindow).toHaveBeenCalledWith(isNotificationPath(path) ? path : "/notifications");
    }
  });
});
