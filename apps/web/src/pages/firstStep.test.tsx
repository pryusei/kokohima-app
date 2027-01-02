import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { json, mockFetch, renderApp, tokenBody, type Route } from "../test/helpers";

// 名前を決めた直後の最初の一歩（docs/specs/T-93-first-step.md）

const ME_ID = "6f1c1f9e-6c2a-4c55-9b7e-2d1f0b0c4a11";
const me = (displayName: string | null) => ({ id: ME_ID, displayName, avatarUrl: null });
const empty = json({ items: [], nextCursor: null });
const presets = json({
  day: { start: "11:00", end: "15:00", label: "day" },
  evening: { start: "16:00", end: "19:00", label: "evening" },
  night: { start: "19:00", end: "23:00", label: "night" },
});
const INVITE_URL = "http://localhost:5173/invite#t=abc";
const inviteLinks: Route = (req) =>
  req.init.method === "POST"
    ? json(
        {
          id: "88888888-8888-4888-8888-888888888888",
          url: INVITE_URL,
          expiresAt: "2026-10-13T00:00:00.000Z",
          maxUses: 5,
          uses: 0,
          createdAt: "2026-10-10T00:00:00.000Z",
        },
        201,
      )()
    : empty();
const created = json(
  {
    id: "44444444-4444-4444-8444-444444444444",
    startsAt: "2026-10-10T10:00:00.000Z",
    endsAt: "2026-10-10T14:00:00.000Z",
    label: "night",
    source: "manual",
    date: null,
  },
  201,
);

/** 「みんな」（友達0人）を出すのに要る経路 */
const everyoneRoutes = {
  "/api/v1/notifications/unread-count": json({ count: 0 }),
  "/api/v1/friends": empty,
  "/api/v1/friend-availabilities": empty,
  "/api/v1/friend-wishes": empty,
  "/api/v1/rings": empty,
};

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
});

describe("名前の画面から最初の一歩へ", () => {
  it("「みんな」を開こうとしていた人は、名前を保存すると /start に移り、見出しに名前が出る（履歴は置き換える）", async () => {
    window.history.replaceState(null, "", "/");
    const before = window.history.length;
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/me": [json(me(null)), json(me("ゆう"))],
      "/api/v1/me/presets": presets,
      "/api/v1/availabilities": empty,
      ...everyoneRoutes,
    });
    renderApp();
    await userEvent.type(await screen.findByLabelText("表示名"), "ゆう");
    await userEvent.click(screen.getByRole("button", { name: "これで始める" }));
    expect(await screen.findByRole("heading", { name: "ゆうさん、ようこそ", level: 1 })).toBeVisible();
    expect(window.location.pathname).toBe("/start");
    expect(window.history.length).toBe(before);
    // 名前の画面の後ろの「みんな」は出さない
    expect(screen.queryByText("まずは1人だけ、暇を共有してみよう")).toBeNull();
  });
});

describe("最初の一歩の画面（/start）", () => {
  const start = (routes: Parameters<typeof mockFetch>[0] = {}) => {
    window.history.replaceState(null, "", "/start");
    return mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/me": json(me("ゆう")),
      "/api/v1/me/presets": presets,
      "/api/v1/invite-links": inviteLinks,
      "/api/v1/availabilities": empty,
      ...everyoneRoutes,
      ...routes,
    });
  };

  it("「ここ暇を1つ出す」と「よく遊ぶ友達に送る」の2つだけ。お知らせの許可は聞かず、下のタブも出さない", async () => {
    start();
    renderApp();
    expect(await screen.findByRole("heading", { name: "ゆうさん、ようこそ", level: 1 })).toBeVisible();
    // 招待送信を最優先の次の一歩にする文言（docs/specs/T-123-invite-zero-friend.md 決めたこと3・docs/specs/T-129-start-invite-sheet.md 決めたこと2）
    expect(screen.getByText("まず1人だけ。ここ暇を1つ選ぶと、その時間入りの文で友達に送れます。どちらも、あとでできます。")).toBeVisible();
    expect(screen.queryByText("まず1人だけ。ここ暇を1つ出して、その時間入りの文で友達に送ろう。どちらも、あとでできます。")).toBeNull();
    expect(screen.queryByText("まず2つだけ。どちらも、あとでできます。")).toBeNull();
    expect(await screen.findByRole("heading", { name: "今日のここ暇を1つ出す" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "よく遊ぶ友達に送る" })).toBeVisible();
    expect(
      screen.getByText("出したここ暇の時間が、送る文に自動で入ります。友達がリンクから入ると、おたがいのここ暇が「みんな」に並びます。"),
    ).toBeVisible();
    expect(screen.queryByRole("heading", { name: "お知らせを受け取る" })).toBeNull();
    expect(screen.queryByRole("button", { name: "お知らせを受け取る" })).toBeNull();
    expect(screen.queryByRole("navigation", { name: "タブ" })).toBeNull();
  });

  it("チップで今日のここ暇を1つ作れる（Idempotency-Key つき）", async () => {
    const { calls } = start({ "/api/v1/availabilities": created });
    renderApp();
    const section = (await screen.findByRole("heading", { name: "今日のここ暇を1つ出す" })).closest("section") as HTMLElement;
    await waitFor(() => expect(within(section).getByRole("button", { name: /^夜/ })).toBeEnabled());
    await userEvent.click(within(section).getByRole("button", { name: /^夜/ }));
    expect(await screen.findByText("出しました")).toBeVisible();
    const post = calls.find((c) => c.url === "/api/v1/availabilities" && c.init.method === "POST");
    expect(JSON.parse(String(post?.init.body))).toEqual({ date: "2026-10-10", preset: "night" });
    expect(new Headers(post?.init.headers).get("Idempotency-Key")).toBeTruthy();
  });

  it("「友達にリンクを送る（LINEなど）」で招待リンクの発行のシートが開き、1本だけ作る。閉じても /start に留まる", async () => {
    const { calls } = start();
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "友達にリンクを送る（LINEなど）" }));
    const sheet = await screen.findByRole("dialog", { name: "招待リンクを作る" });
    expect(await within(sheet).findByLabelText("招待リンクのURL")).toHaveValue(INVITE_URL);
    expect(within(sheet).getByRole("link", { name: "LINEで送る" })).toBeVisible();
    expect(calls.filter((c) => c.url === "/api/v1/invite-links" && c.init.method === "POST")).toHaveLength(1);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "招待リンクを作る" })).toBeNull());
    expect(window.location.pathname).toBe("/start");
  });

  // ここ暇を出せたら、その時間入りの送るシートを1回だけ自動で開く（docs/specs/T-129-start-invite-sheet.md 決めたこと1）
  const availabilities: Route = (req) =>
    req.init.method === "POST"
      ? created()
      : json({
          items: [
            {
              id: "44444444-4444-4444-8444-444444444444",
              startsAt: "2026-10-10T10:00:00.000Z",
              endsAt: "2026-10-10T14:00:00.000Z",
              label: "night",
              source: "manual",
              date: null,
            },
          ],
          nextCursor: null,
        })();

  it("チップでここ暇を出せたら、招待リンクのシートが開き、送る文に出した時間が入る", async () => {
    const { calls } = start({ "/api/v1/availabilities": availabilities });
    renderApp();
    const section = (await screen.findByRole("heading", { name: "今日のここ暇を1つ出す" })).closest("section") as HTMLElement;
    await waitFor(() => expect(within(section).getByRole("button", { name: /^夜/ })).toBeEnabled());
    expect(screen.queryByRole("dialog", { name: "招待リンクを作る" })).toBeNull();
    await userEvent.click(within(section).getByRole("button", { name: /^夜/ }));
    const sheet = await screen.findByRole("dialog", { name: "招待リンクを作る" });
    expect(await within(sheet).findByText(/今日19:00〜23:00、ひま。/)).toBeVisible();
    expect(calls.filter((c) => c.url === "/api/v1/invite-links" && c.init.method === "POST")).toHaveLength(1);
  });

  it("ここ暇の作成に失敗したときは、シートを開かない", async () => {
    start({ "/api/v1/availabilities": (req) => (req.init.method === "POST" ? json({ type: "about:blank", title: "x", status: 500 }, 500)() : empty()) });
    renderApp();
    const section = (await screen.findByRole("heading", { name: "今日のここ暇を1つ出す" })).closest("section") as HTMLElement;
    await waitFor(() => expect(within(section).getByRole("button", { name: /^夜/ })).toBeEnabled());
    await userEvent.click(within(section).getByRole("button", { name: /^夜/ }));
    await waitFor(() => expect(within(section).getByRole("button", { name: /^夜/ })).toBeEnabled());
    expect(screen.queryByRole("dialog", { name: "招待リンクを作る" })).toBeNull();
  });

  it("自動で開いたシートを閉じたら開き直さない。「友達にリンクを送る（LINEなど）」で開き直せる", async () => {
    start({ "/api/v1/availabilities": availabilities });
    renderApp();
    const section = (await screen.findByRole("heading", { name: "今日のここ暇を1つ出す" })).closest("section") as HTMLElement;
    await waitFor(() => expect(within(section).getByRole("button", { name: /^夜/ })).toBeEnabled());
    await userEvent.click(within(section).getByRole("button", { name: /^夜/ }));
    await screen.findByRole("dialog", { name: "招待リンクを作る" });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "招待リンクを作る" })).toBeNull());
    expect(screen.getByText("出しました")).toBeVisible();
    expect(window.location.pathname).toBe("/start");
    await userEvent.click(screen.getByRole("button", { name: "友達にリンクを送る（LINEなど）" }));
    expect(await screen.findByRole("dialog", { name: "招待リンクを作る" })).toBeVisible();
  });

  it("何もしないで「「みんな」へ」を押すと、友達0人の「みんな」に移る（履歴は置き換える）", async () => {
    const { calls } = start();
    renderApp();
    const before = window.history.length;
    await userEvent.click(await screen.findByRole("button", { name: "「みんな」へ" }));
    expect(await screen.findByText("まずは1人だけ、暇を共有してみよう")).toBeVisible();
    expect(window.location.pathname).toBe("/");
    expect(window.history.length).toBe(before);
    expect(calls.some((c) => c.init.method === "POST" && !c.url.startsWith("/api/v1/auth/"))).toBe(false);
  });
});
