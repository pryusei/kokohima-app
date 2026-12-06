import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { json, mockFetch, renderApp, tokenBody, type Route } from "../test/helpers";
import { NOTIFY_ON } from "./NotifyFriendJoin";

// 招待リンクを送った直後に、友達が来たらお知らせを受け取るかを聞く（docs/specs/T-97-notify-inviter.md）

const me = { id: "6f1c1f9e-6c2a-4c55-9b7e-2d1f0b0c4a11", displayName: "ゆう", avatarUrl: null };
const empty = json({ items: [], nextCursor: null });
const INVITE_URL = "http://localhost:5173/invite#t=abc";
const inviteLinks: Route = (req) =>
  req.init.method === "POST"
    ? json(
        { id: "88888888-8888-4888-8888-888888888888", url: INVITE_URL, expiresAt: "2026-10-13T00:00:00.000Z", maxUses: 5, uses: 0, createdAt: "2026-10-10T00:00:00.000Z" },
        201,
      )()
    : empty();
const ERROR_COLOR = /\b(?:bg|text|border)-(?:red|rose|pink|orange|amber|yellow)-|\b(?:error|danger|warn)/;

const KEYS = { p256dh: "BP".padEnd(87, "A"), auth: "au".padEnd(22, "A") };
/** プッシュが使えるブラウザのふり（welcome.test.tsx と同じ形） */
function stubPush(opts: { endpoint?: string | null; grant?: NotificationPermission } = {}) {
  const endpoint = opts.endpoint === undefined ? null : opts.endpoint;
  const sub = (url: string) => ({ endpoint: url, unsubscribe: vi.fn(async () => true), toJSON: () => ({ endpoint: url, keys: KEYS }) });
  let current = endpoint ? sub(endpoint) : null;
  const subscribe = vi.fn(async () => (current = sub("https://fcm.googleapis.com/fcm/send/new")));
  const registration = { pushManager: { getSubscription: async () => current, subscribe } };
  const requestPermission = vi.fn(async () => opts.grant ?? ("granted" as NotificationPermission));
  vi.stubGlobal("PushManager", function PushManager() {});
  vi.stubGlobal("Notification", { permission: endpoint ? "granted" : "default", requestPermission });
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { register: vi.fn(async () => registration), getRegistration: async () => registration, ready: Promise.resolve(registration) },
  });
  return { subscribe, requestPermission };
}

const openSheet = async (extra: Record<string, Route> = {}) => {
  window.history.replaceState(null, "", "/friends");
  const mocked = mockFetch({
    "/api/v1/auth/refresh": json(tokenBody()),
    "/api/v1/me": json(me),
    "/api/v1/notifications/unread-count": json({ count: 0 }),
    "/api/v1/friends": empty,
    "/api/v1/invite-links": inviteLinks,
    "/api/v1/rings": empty,
    "/api/v1/push/vapid-key": json({ publicKey: "BP".padEnd(87, "A") }),
    "/api/v1/push/subscriptions": () => new Response(null, { status: 204 }),
    ...extra,
  });
  renderApp();
  await userEvent.click(await screen.findByRole("button", { name: /^(?:招待リンクを作る|友達にリンクを送る（LINEなど）)$/ }));
  const sheet = await screen.findByRole("dialog", { name: "招待リンクを作る" });
  await within(sheet).findByLabelText("招待リンクのURL");
  return { sheet, ...mocked };
};

beforeEach(() => {
  tokenStore.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

describe("送ったあとにお知らせを受け取るかを聞く", () => {
  it("送る前は聞かない。「共有する」を押すと「友達が来たらお知らせする」と「今はしない」が出る", async () => {
    stubPush();
    const { sheet } = await openSheet();
    expect(within(sheet).queryByRole("button", { name: "友達が来たらお知らせする" })).toBeNull();
    await userEvent.click(within(sheet).getByRole("button", { name: "共有する" }));
    expect(await within(sheet).findByRole("button", { name: "友達が来たらお知らせする" })).toBeVisible();
    expect(within(sheet).getByRole("button", { name: "今はしない" })).toBeVisible();
  });

  it("「LINEで送る」を押したあとも聞く", async () => {
    stubPush();
    const { sheet } = await openSheet();
    const line = within(sheet).getByRole("link", { name: "LINEで送る" });
    line.addEventListener("click", (e) => e.preventDefault());
    await userEvent.click(line);
    expect(await within(sheet).findByRole("button", { name: "友達が来たらお知らせする" })).toBeVisible();
  });

  it("押すと、その操作の中で許可を求めて購読し、「" + NOTIFY_ON + "」と出す", async () => {
    const { subscribe, requestPermission } = stubPush();
    const { sheet, calls } = await openSheet();
    await userEvent.click(within(sheet).getByRole("button", { name: "共有する" }));
    await userEvent.click(await within(sheet).findByRole("button", { name: "友達が来たらお知らせする" }));
    const line = await within(sheet).findByText(NOTIFY_ON);
    expect(line).toBeVisible();
    // 押したボタンが消えたら、出てきた1行へフォーカスを移す（T-47「5.」の表）
    await waitFor(() => expect(line).toHaveFocus());
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(calls.some((c) => c.url === "/api/v1/push/subscriptions" && c.init.method === "POST")).toBe(true);
  });

  it("許可されなかったら静かな文言。「今はしない」で消え、何も送らない", async () => {
    stubPush({ grant: "denied" });
    const { sheet, calls } = await openSheet();
    await userEvent.click(within(sheet).getByRole("button", { name: "共有する" }));
    await userEvent.click(await within(sheet).findByRole("button", { name: "友達が来たらお知らせする" }));
    const text = await within(sheet).findByText("通知が許可されていません。端末の設定で許可すると受け取れます");
    expect(text.className).not.toMatch(ERROR_COLOR);
    await userEvent.click(within(sheet).getByRole("button", { name: "今はしない" }));
    await waitFor(() => expect(within(sheet).queryByRole("button", { name: "友達が来たらお知らせする" })).toBeNull());
    // 「今はしない」が消えたら、シートの見出しへフォーカスを移す（T-47「5.」の表）
    await waitFor(() => expect(within(sheet).getByRole("heading", { name: "招待リンクを作る" })).toHaveFocus());
    expect(calls.some((c) => c.url === "/api/v1/push/subscriptions")).toBe(false);
  });

  it("すでにこの端末で受け取っているなら、ボタンを出さずに1行だけ", async () => {
    stubPush({ endpoint: "https://fcm.googleapis.com/fcm/send/abc" });
    const { sheet } = await openSheet();
    await userEvent.click(within(sheet).getByRole("button", { name: "共有する" }));
    expect(await within(sheet).findByText(NOTIFY_ON)).toBeVisible();
    expect(within(sheet).queryByRole("button", { name: "友達が来たらお知らせする" })).toBeNull();
  });

  it("プッシュを受け取れないブラウザでは、お知らせ一覧に出ることだけ伝える", async () => {
    const { sheet } = await openSheet();
    await userEvent.click(within(sheet).getByRole("button", { name: "共有する" }));
    expect(await within(sheet).findByText("友達が来ると、次にここ暇を開いたときに「お知らせ」に出ます。")).toBeVisible();
    expect(within(sheet).queryByRole("button", { name: "友達が来たらお知らせする" })).toBeNull();
  });
});
