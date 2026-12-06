import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "./tokenStore";
import { json, mockFetch, renderApp } from "../test/helpers";

// ログインの前に出す安心の3つ（docs/specs/T-95-login-reassurance.md）

const THREE = ["無料", "勝手に投稿されません", "予定の中身は見ません"];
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
  it("ログインの画面：ログインのボタンの上に3つが並ぶ。トークンの色だけを使う", async () => {
    window.history.replaceState(null, "", "/login");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    const line = await screen.findByRole("link", { name: "LINEでログイン" });
    const list = reassurance();
    expect(list).not.toBeNull();
    const items = within(list as HTMLElement).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual(THREE);
    // ボタンより前
    expect((list?.compareDocumentPosition(line) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    for (const li of items) {
      expect(li.className).toContain("bg-lamp-soft");
      expect(li.className).not.toMatch(ERROR_COLOR);
    }
  });

  it("招待のゲストページ：「友達になる」の下に3つ。押したあとはログインのボタンの上の1つだけ（2つ並べない）", async () => {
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
    const line = await screen.findByRole("link", { name: "LINEでログイン" });
    const lists = screen.getAllByRole("list", { name: "ここ暇について" });
    expect(lists).toHaveLength(1);
    expect(((lists[0] as HTMLElement).compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
  });
});
