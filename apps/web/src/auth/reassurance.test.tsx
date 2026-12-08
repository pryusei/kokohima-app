import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "./tokenStore";
import { json, mockFetch, renderApp } from "../test/helpers";

// ログインの前に出す安心の3つ（docs/specs/T-95-login-reassurance.md、docs/specs/T-117-login-wording.md 決めたこと4）

const THREE = ["料金はかかりません", "勝手に投稿されません", "カレンダーの連携は任意です（ログインでは求めません）"];
const ERROR_COLOR = /\b(?:bg|text|border)-(?:red|rose|pink|orange|amber|yellow)-|\b(?:error|danger|warn)/;
const reassurance = () => screen.queryByRole("list", { name: "ここ暇について" });

beforeEach(() => {
  tokenStore.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("安心の3つ", () => {
  it("ログインの画面：ログインのボタンの下に、チェック付きの文で3つが並ぶ。ピルの札にせず、エラー色を使わない", async () => {
    window.history.replaceState(null, "", "/login");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("link", { name: "LINEではじめる" });
    const list = reassurance();
    expect(list).not.toBeNull();
    const items = within(list as HTMLElement).getAllByRole("listitem");
    // チェックの印は読み上げない
    expect(items.map((li) => li.textContent?.replace(/^✓/, ""))).toEqual(THREE);
    // どのログインのボタンよりも後
    for (const name of ["LINEではじめる", "Googleではじめる"]) {
      const button = screen.getByRole("link", { name });
      expect(button.compareDocumentPosition(list as HTMLElement) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    }
    expect(list?.className).not.toMatch(ERROR_COLOR);
    for (const li of items) {
      expect(li.className).not.toContain("rounded-full");
      expect(li.className).not.toContain("bg-lamp-soft");
      expect(li.className).not.toMatch(ERROR_COLOR);
      expect(li.querySelector('[aria-hidden="true"]')).toHaveTextContent("✓");
    }
    // 「予定の中身は見ません」は、カレンダーを知らない人に不安を作るので出さない
    expect(screen.queryByText(/予定の中身は見ません/)).toBeNull();
  });

  it("招待のゲストページ：「友達になる」の下に3つ。押したあとはログインのボタンの下の1つだけ（2つ並べない）", async () => {
    window.history.replaceState(null, "", "/invite#t=secret-invite-token");
    mockFetch({
      "/api/v1/auth/refresh": json({}, 401),
      "/api/v1/invite-links/lookup": json({
        linkId: "11111111-1111-4111-8111-111111111111",
        inviter: { displayName: "あき", avatarUrl: null },
      }),
    });
    renderApp();
    const button = await screen.findByRole("button", { name: "友達になる" });
    expect(screen.getAllByRole("list", { name: "ここ暇について" })).toHaveLength(1);
    expect((button.compareDocumentPosition(reassurance() as HTMLElement) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
    await userEvent.click(button);
    const line = await screen.findByRole("link", { name: "LINEではじめる" });
    const lists = screen.getAllByRole("list", { name: "ここ暇について" });
    expect(lists).toHaveLength(1);
    expect((line.compareDocumentPosition(lists[0] as HTMLElement) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
  });
});
