import { QueryClient } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Friend } from "@kokohima/shared";
import { keys } from "../api/keys";
import { tokenStore } from "../auth/tokenStore";
import { json, mockFetch, renderApp, tokenBody, waitForShellGone, type Route } from "../test/helpers";

// 友達タブの友達一覧は、続きのページも最後まで読む（docs/specs/T-102-friends-all.md）

const me = { id: "6f1c1f9e-6c2a-4c55-9b7e-2d1f0b0c4a11", displayName: "ゆう", avatarUrl: null };
const empty = json({ items: [], nextCursor: null });
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const friend = (n: number, sharesMyAvailability = true) => ({
  id: uuid(n),
  displayName: `友達${n}`,
  avatarUrl: null,
  sharesMyAvailability,
  friendsSince: "2026-10-07T00:00:00.000Z",
});
/** 23人。1ページ目に20人と続きのカーソル、2ページ目に3人 */
const FRIENDS = Array.from({ length: 23 }, (_, i) => friend(i + 1));
const pages: Route = ({ url }) =>
  new URL(url, "http://localhost").searchParams.get("cursor") === "c1"
    ? json({ items: FRIENDS.slice(20), nextCursor: null })()
    : json({ items: FRIENDS.slice(0, 20), nextCursor: "c1" })();

const friendsTab = (routes: Record<string, Route | Route[]> = {}) => {
  window.history.replaceState(null, "", "/friends");
  return mockFetch({
    "/api/v1/auth/refresh": json(tokenBody()),
    "/api/v1/me": json(me),
    "/api/v1/notifications/unread-count": json({ count: 0 }),
    "/api/v1/friends": pages,
    "/api/v1/invite-links": empty,
    "/api/v1/rings": empty,
    ...routes,
  });
};
const friendGets = (calls: { url: string; init: RequestInit }[]) =>
  calls.filter((c) => c.url.startsWith("/api/v1/friends?") && (c.init.method ?? "GET") === "GET");
const heading = () => screen.getByRole("heading", { name: "友達一覧" });
const asideOf = (h: HTMLElement) => h.parentElement?.textContent?.replace(h.textContent ?? "", "") ?? "";

beforeEach(() => {
  tokenStore.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("友達タブ・続きのページがあるとき", () => {
  it("続きのページも読み、23人全員と見出しの「23人」を出す。キャッシュは友達全員のキー（ほかの画面と共有）", async () => {
    const { calls } = friendsTab();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderApp(client);
    const list = await screen.findByRole("list", { name: "友達一覧" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(23);
    expect(within(list).getByText("友達21")).toBeVisible();
    expect(within(list).getByText("友達23")).toBeVisible();
    expect(asideOf(heading())).toBe("23人");
    expect(friendGets(calls).map((c) => c.url)).toEqual(["/api/v1/friends?limit=50", "/api/v1/friends?limit=50&cursor=c1"]);
    expect(client.getQueryData<Friend[]>(keys.friends.everyone())).toHaveLength(23);
  });

  it("21人目のスイッチも楽観的更新で切り替わり、その人に PATCH を送り、終わったら友達全員を読み直す", async () => {
    let resolve: (r: Response) => void = () => {};
    const { calls } = friendsTab({
      [`/api/v1/friends/${uuid(21)}`]: () =>
        new Promise<Response>((r) => {
          resolve = r;
        }),
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderApp(client);
    const toggle = await screen.findByRole("switch", { name: "友達21に自分の暇を見せる" });
    expect(toggle).toBeChecked();
    await userEvent.click(toggle);
    expect(toggle).not.toBeChecked();
    // ほかの画面（「みんな」の顔の列など）と同じキャッシュを先に書き換える
    expect(client.getQueryData<Friend[]>(keys.friends.everyone())?.find((f) => f.id === uuid(21))?.sharesMyAvailability).toBe(false);
    const patch = calls.find((c) => c.init.method === "PATCH");
    expect(patch?.url).toBe(`/api/v1/friends/${uuid(21)}`);
    expect(JSON.parse(String(patch?.init.body))).toEqual({ sharesMyAvailability: false });
    const before = friendGets(calls).length;
    resolve(new Response(JSON.stringify(friend(21, false)), { status: 200, headers: { "Content-Type": "application/json" } }));
    await waitFor(() => expect(friendGets(calls).length).toBe(before + 2));
  });

  it("21人目のスイッチの保存に失敗したら元に戻し、その行に静かな文言を出す", async () => {
    friendsTab({ [`/api/v1/friends/${uuid(21)}`]: json({}, 500) });
    renderApp();
    const toggle = await screen.findByRole("switch", { name: "友達21に自分の暇を見せる" });
    await userEvent.click(toggle);
    const row = toggle.closest("li") as HTMLElement;
    expect(await within(row).findByText(/保存できませんでした/)).toBeVisible();
    await waitFor(() => expect(toggle).toBeChecked());
  });

  it("続きのページが読めないときは、途中の20人や「20人」を出さず、読めない表示（今のまま）", async () => {
    friendsTab({
      "/api/v1/friends": ({ url, init }) =>
        new URL(url, "http://localhost").searchParams.get("cursor") === "c1"
          ? json({ type: "about:blank", title: "x", status: 500 }, 500)()
          : pages({ url, init }),
    });
    renderApp();
    expect(await screen.findByText("読み込めませんでした。もう一度お試しください")).toBeVisible();
    expect(screen.queryByRole("list", { name: "友達一覧" })).toBeNull();
    expect(asideOf(heading())).toBe("");
    expect(screen.getByRole("button", { name: "招待リンクを作る" })).toBeVisible();
  });

  it("読み込み中は読み込み中の表示だけで、人数を出さない（今のまま）", async () => {
    friendsTab({ "/api/v1/friends": () => new Promise<Response>(() => {}) });
    renderApp();
    await waitForShellGone();
    const section = screen.getByRole("region", { name: "友達一覧" });
    expect(within(section).getByRole("status", { name: "読み込み中" })).toBeVisible();
    expect(asideOf(heading())).toBe("");
    expect(screen.queryByRole("list", { name: "友達一覧" })).toBeNull();
    expect(screen.getByRole("button", { name: "招待リンクを作る" })).toBeVisible();
  });
});
