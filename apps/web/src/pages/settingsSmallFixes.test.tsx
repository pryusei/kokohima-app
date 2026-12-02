import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { json, mockFetch, renderApp, tokenBody } from "../test/helpers";

// 設定の画面の小さな直し（docs/specs/T-81-settings-small-fixes.md「テスト計画」）

const me = { id: "6f1c1f9e-6c2a-4c55-9b7e-2d1f0b0c4a11", displayName: "ゆう", avatarUrl: null };
const prefs = { invites: true, broadcasts: true, meetups: true, friends: true, calendar: true, lockScreen: "hidden" };
const signedIn = { "/api/v1/auth/refresh": json(tokenBody()), "/api/v1/notifications/unread-count": json({ count: 0 }) };

beforeEach(() => tokenStore.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("1. 設定の一覧", () => {
  it("アカウントの画面への入口は行「アカウント」の1つだけで、添え書きがある。プロフィールの欄にリンクはない", async () => {
    window.history.replaceState(null, "", "/settings");
    mockFetch({
      ...signedIn,
      "/api/v1/me": json(me),
      "/api/v1/calendar/connections": json({ google: { status: "none", connectedAt: null } }),
    });
    renderApp();
    expect(await screen.findByText("ゆう")).toBeVisible();
    const links = screen.getAllByRole("link").filter((a) => a.getAttribute("href") === "/settings/account");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAccessibleName(/^アカウント/);
    expect(within(links[0] as HTMLElement).getByText("名前・アイコン・退会")).toBeVisible();
    expect(screen.queryByRole("link", { name: "表示名・アイコンを変える" })).toBeNull();
  });
});

describe("2. 設定の下の知らない経路", () => {
  it("/settings/help は設定のトップに置き換わり、履歴は増えない", async () => {
    window.history.replaceState(null, "", "/settings/help");
    const before = window.history.length;
    mockFetch({
      ...signedIn,
      "/api/v1/me": json(me),
      "/api/v1/calendar/connections": json({ google: { status: "none", connectedAt: null } }),
    });
    renderApp();
    expect(await screen.findByRole("heading", { name: "設定", level: 1 })).toBeVisible();
    expect(window.location.pathname).toBe("/settings");
    expect(window.history.length).toBe(before);
  });

  it("今ある設定の画面は置き換えない", async () => {
    window.history.replaceState(null, "", "/settings/calendar");
    mockFetch({ ...signedIn, "/api/v1/calendar/connections": json({ google: { status: "none", connectedAt: null } }) });
    renderApp();
    expect(await screen.findByRole("heading", { name: "カレンダー連携", level: 1 })).toBeVisible();
    expect(window.location.pathname).toBe("/settings/calendar");
  });

  it("ログインしていなければ、ログインの画面へ（戻り先は開いた経路のまま）", async () => {
    window.history.replaceState(null, "", "/settings/help");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await waitFor(() => expect(window.location.pathname).toBe("/login"));
    expect(new URLSearchParams(window.location.search).get("returnTo")).toBe("/settings/help");
  });
});

describe("3. 通知の設定", () => {
  it("すぐに保存されることを書き、保存できたら結果の帯に「保存しました」", async () => {
    window.history.replaceState(null, "", "/settings/notifications");
    mockFetch({
      ...signedIn,
      "/api/v1/me/notification-preferences": ({ init }) => json(init.method === "PATCH" ? { ...prefs, invites: false } : prefs)(),
    });
    renderApp();
    const invites = await screen.findByRole("switch", { name: "誘い" });
    expect(screen.getByText(/^切り替えると、すぐに保存されます。/)).toBeVisible();
    expect(screen.queryByText("保存しました")).toBeNull();
    await userEvent.click(invites);
    expect(await screen.findByText("保存しました")).toBeVisible();
  });

  it("続けて2回切り替えると、帯は最後の保存のあとに1回だけ", async () => {
    window.history.replaceState(null, "", "/settings/notifications");
    let server = { ...prefs };
    const pending: { body: Record<string, boolean>; resolve: () => void }[] = [];
    mockFetch({
      ...signedIn,
      "/api/v1/me/notification-preferences": ({ init }) => {
        if (init.method !== "PATCH") return json(server)();
        const body = JSON.parse(String(init.body)) as Record<string, boolean>;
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
    const invites = await screen.findByRole("switch", { name: "誘い" });
    await userEvent.click(invites);
    await userEvent.click(screen.getByRole("switch", { name: "友達" }));
    await waitFor(() => expect(pending).toHaveLength(1));
    pending[0]?.resolve();
    await waitFor(() => expect(pending).toHaveLength(2));
    // 1つめが保存できても、後ろに変更が並んでいるあいだは出さない
    expect(screen.queryByText("保存しました")).toBeNull();
    pending[1]?.resolve();
    expect(await screen.findByText("保存しました")).toBeVisible();
    expect(screen.getAllByText("保存しました")).toHaveLength(1);
  });

  it("保存に失敗したら帯は出さず、その場に失敗の文（赤を使わない）", async () => {
    window.history.replaceState(null, "", "/settings/notifications");
    mockFetch({
      ...signedIn,
      "/api/v1/me/notification-preferences": ({ init }) =>
        init.method === "PATCH" ? json({ code: "internal", message: "x" }, 500)() : json(prefs)(),
    });
    renderApp();
    await userEvent.click(await screen.findByRole("switch", { name: "誘い" }));
    const failed = await screen.findByText("変更できませんでした。もう一度お試しください");
    expect(failed.className).not.toMatch(/red|rose|error|danger/);
    expect(screen.queryByText("保存しました")).toBeNull();
  });

  it("ロック画面の見え方を変えて保存できても、帯に「保存しました」", async () => {
    window.history.replaceState(null, "", "/settings/notifications");
    mockFetch({
      ...signedIn,
      "/api/v1/me/notification-preferences": ({ init }) => json(init.method === "PATCH" ? { ...prefs, lockScreen: "detailed" } : prefs)(),
    });
    renderApp();
    const detailed = await screen.findByRole("radio", { name: "名前と日時を出す" });
    await waitFor(() => expect(screen.getByRole("radio", { name: "出さない" })).toBeChecked());
    await userEvent.click(detailed);
    expect(await screen.findByText("保存しました")).toBeVisible();
  });
});

describe("4. カレンダー連携の説明", () => {
  it("「連携すると」の4行が、連携のボタンより前にある", async () => {
    window.history.replaceState(null, "", "/settings/calendar");
    mockFetch({ ...signedIn, "/api/v1/calendar/connections": json({ google: { status: "none", connectedAt: null } }) });
    renderApp();
    const button = await screen.findByRole("button", { name: "Googleカレンダーと連携" });
    const heading = screen.getByRole("heading", { name: "連携すると" });
    // 見出しは T-47 で節（section）の中の入れ物に入ったので、節から探す（docs/specs/T-47-a11y.md「4.」）
    const list = heading.closest("section")?.querySelector("ul") as HTMLElement;
    const items = within(list).getAllByRole("listitem");
    expect(items.map((li) => li.textContent?.split("：")[0])).toEqual(["読むもの", "使うこと", "友達に見えるもの", "やめたとき"]);
    expect(list).toHaveTextContent("予定のタイトル・場所・参加者・説明は読みません");
    expect(list).toHaveTextContent("予定があることや予定の中身は、友達に見えません");
    expect(list).toHaveTextContent("理由は相手に伝えません");
    expect(heading.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
