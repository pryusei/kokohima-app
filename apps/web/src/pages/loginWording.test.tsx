import { screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { json, mockFetch, renderApp } from "../test/helpers";

// ログインの画面の文言と並び（docs/specs/T-117-login-wording.md）

const following = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

beforeEach(() => {
  tokenStore.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

async function openLogin() {
  window.history.replaceState(null, "", "/login");
  mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
  renderApp();
  return screen.findByRole("link", { name: "LINEではじめる" });
}

describe("ログインの画面（T-117）", () => {
  it("ボタンの上に「無料ではじめる」の見出しと、初めての人も作れる一文・登録済みの人も同じボタンの一文を出す", async () => {
    const line = await openLogin();
    const heading = screen.getByRole("heading", { level: 2, name: "無料ではじめる" });
    const lead = screen.getByText("初めての方も、LINEかGoogleでアカウントを作れます。");
    const returning = screen.getByText("登録済みの方も、同じボタンでログインできます。");
    expect(following(heading, lead)).toBe(true);
    expect(following(lead, line)).toBe(true);
    expect(following(returning, line)).toBe(true);
    // 見出しの区切りの中にボタンがある
    expect(within(screen.getByRole("region", { name: "無料ではじめる" })).getByRole("link", { name: "LINEではじめる" })).toBe(line);
  });

  it("ボタンは「LINEではじめる」「Googleではじめる」の順。「〜でログイン」のボタンはない", async () => {
    await openLogin();
    const logins = screen.getAllByRole("link", { name: /ではじめる$/ });
    expect(logins.map((a) => a.textContent)).toEqual(["LINEではじめる", "Googleではじめる"]);
    expect(screen.queryByRole("link", { name: /でログイン$/ })).toBeNull();
  });

  it("各ボタンのすぐ下に、受け取るものを実際の scope どおりに書く（LINE は ID だけ・友だち追加なし、Google は ID とメールアドレスだけ・カレンダーの権限は求めない）", async () => {
    const line = await openLogin();
    const google = screen.getByRole("link", { name: "Googleではじめる" });
    const lineNote = screen.getByText(
      "LINEから受け取るのは、ログイン用のIDだけ。友だちリスト・名前・アイコンは受け取らず、公式アカウントの友だち追加もありません。",
    );
    const googleNote = screen.getByText("Googleから受け取るのは、ログイン用のIDとメールアドレスだけ。カレンダーの権限はここでは求めません。");
    expect(line.nextElementSibling).toBe(lineNote);
    expect(google.nextElementSibling).toBe(googleNote);
    // 「表示名とアイコンを受け取る」とは書かない（LINE の scope は openid だけ。T-32 決めたこと2）
    expect(screen.queryByText(/表示名とアイコンだけ/)).toBeNull();
  });

  it("誰に見えるかを書く：ここ暇は、ここ暇でつながった友達にだけ見える", async () => {
    const line = await openLogin();
    const note = screen.getByText("あなたのここ暇（暇な時間）は、ここ暇でつながった友達にだけ見えます。");
    expect(following(line, note)).toBe(true);
  });

  it("ボタンの下に、ログインのあとに何をするかの一文を出す", async () => {
    await openLogin();
    const google = screen.getByRole("link", { name: "Googleではじめる" });
    const next = screen.getByText("はじめたら、名前を決めて、暇な時間を1つ置くだけです。");
    expect(following(google, next)).toBe(true);
    // 同意の1行（T-19）はそのまま一番下
    const consent = screen.getByRole("link", { name: "利用規約" });
    expect(following(next, consent)).toBe(true);
  });
});
