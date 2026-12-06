import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { json, mockFetch, renderApp, tokenBody, type Route } from "../test/helpers";

// 友達が0人の友達タブ（docs/specs/T-96-friends-zero.md）

const me = { id: "6f1c1f9e-6c2a-4c55-9b7e-2d1f0b0c4a11", displayName: "ゆう", avatarUrl: null };
const empty = json({ items: [], nextCursor: null });
const friend = {
  id: "22222222-2222-4222-8222-222222222222",
  displayName: "あき",
  avatarUrl: null,
  sharesMyAvailability: true,
  friendsSince: "2026-10-07T00:00:00.000Z",
};
const INVITE_URL = "http://localhost:5173/invite#t=abc";
const inviteLinks: Route = (req) =>
  req.init.method === "POST"
    ? json(
        { id: "88888888-8888-4888-8888-888888888888", url: INVITE_URL, expiresAt: "2026-10-13T00:00:00.000Z", maxUses: 5, uses: 0, createdAt: "2026-10-10T00:00:00.000Z" },
        201,
      )()
    : empty();

const friendsTab = (friends: Route | Route[]) => {
  window.history.replaceState(null, "", "/friends");
  return mockFetch({
    "/api/v1/auth/refresh": json(tokenBody()),
    "/api/v1/me": json(me),
    "/api/v1/notifications/unread-count": json({ count: 0 }),
    "/api/v1/friends": friends,
    "/api/v1/invite-links": inviteLinks,
    "/api/v1/rings": empty,
  });
};

beforeEach(() => {
  tokenStore.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("友達タブ・友達が0人", () => {
  it("主のボタンは「友達にリンクを送る（LINEなど）」の1つ。グループは文字のボタン。説明は「みんな」の0人の画面とそろえる", async () => {
    friendsTab(empty);
    renderApp();
    expect(await screen.findByText("まだ友達はいません")).toBeVisible();
    expect(screen.getByText("よく遊ぶ友達にリンクを送っておくと、暇が重なった時だけ静かにわかります。")).toBeVisible();
    const main = screen.getByRole("main");
    const primary = within(main).getByRole("button", { name: "友達にリンクを送る（LINEなど）" });
    expect(primary.className).toContain("bg-action");
    expect(within(main).queryByRole("button", { name: "招待リンクを作る" })).toBeNull();
    const group = within(main).getByRole("button", { name: "グループのリンクを作る" });
    expect(group.className).toMatch(/\btext-link underline\b/);
    expect(group.className).not.toContain("w-full");
  });

  it("主のボタンで招待リンクの発行のシートが開き、1本作る。文字のボタンでグループのリンクのシートが開く", async () => {
    const { calls } = friendsTab(empty);
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "友達にリンクを送る（LINEなど）" }));
    const sheet = await screen.findByRole("dialog", { name: "招待リンクを作る" });
    expect(await within(sheet).findByLabelText("招待リンクのURL")).toHaveValue(INVITE_URL);
    expect(calls.filter((c) => c.url === "/api/v1/invite-links" && c.init.method === "POST")).toHaveLength(1);
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "グループのリンクを作る" }));
    expect(await screen.findByRole("dialog", { name: "グループのリンクを作る" })).toBeVisible();
  });
});

describe("友達タブ・0人でないとき", () => {
  it("友達が1人以上なら今のまま（「招待リンクを作る」と、ボタンの形の「グループのリンクを作る」）", async () => {
    friendsTab(json({ items: [friend], nextCursor: null }));
    renderApp();
    expect(await screen.findByRole("list", { name: "友達一覧" })).toBeVisible();
    expect(screen.getByRole("button", { name: "招待リンクを作る" })).toBeVisible();
    expect(screen.getByRole("button", { name: "グループのリンクを作る" }).className).toContain("w-full");
    expect(screen.queryByRole("button", { name: "友達にリンクを送る（LINEなど）" })).toBeNull();
  });

  it("友達の一覧を読めないときは0人として扱わない（今のまま）", async () => {
    friendsTab(json({ type: "about:blank", title: "x", status: 500 }, 500));
    renderApp();
    expect(await screen.findByText("読み込めませんでした。もう一度お試しください")).toBeVisible();
    expect(screen.getByRole("button", { name: "招待リンクを作る" })).toBeVisible();
    expect(screen.queryByText("まだ友達はいません")).toBeNull();
  });
});
