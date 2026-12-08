import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { json, mockFetch, renderApp } from "../test/helpers";
import { LoginPage } from "./LoginPage";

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
  it("ボタンの上に「無料ではじめる」の見出しと、初めての人も作れる一文・登録済みの人は前回と同じ方法で、の一文を出す", async () => {
    const line = await openLogin();
    const heading = screen.getByRole("heading", { level: 2, name: "無料ではじめる" });
    const lead = screen.getByText("初めての方も、LINEかGoogleでアカウントを作れます。");
    // LINE と Google は別のアカウントになり、まとめられない（T-32 決めたこと5）
    const returning = screen.getByText(
      "登録済みの方は、前回と同じ方法（LINEまたはGoogle）でログインしてください。別の方法だと、別のアカウントになります。",
    );
    expect(screen.queryByText(/同じボタンでログインできます/)).toBeNull();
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

  it("ボタンの下は「最後の受け取るもの → 誰に見えるか → 安心の3つ → ログインのあと → 同意の1行」の順", async () => {
    await openLogin();
    const order = [
      screen.getByText("Googleから受け取るのは、ログイン用のIDとメールアドレスだけ。カレンダーの権限はここでは求めません。"),
      screen.getByText("あなたのここ暇（暇な時間）は、ここ暇でつながった友達にだけ見えます。"),
      screen.getByRole("list", { name: "ここ暇について" }),
      screen.getByText("初めての方は、ログインのあとに表示名を決めます。暇な時間は、あとからでも置けます。"),
      screen.getByRole("link", { name: "利用規約" }),
    ];
    for (let n = 1; n < order.length; n++) expect(following(order[n - 1]!, order[n]!)).toBe(true);
    // 間に何も挟まない：受け取るものの次の要素が誰に見えるか、その次が安心の3つ
    expect(order[0]!.parentElement?.parentElement?.nextElementSibling).toBe(order[1]);
    expect(order[1]!.nextElementSibling).toBe(order[2]);
    // 暇な時間を置くことを必須に読ませない（T-93：置かずに「みんな」へ進める）
    expect(screen.queryByText(/置くだけ/)).toBeNull();
  });
});

describe("iOS のアプリのログインの画面（T-117 決めたこと6）", () => {
  it("ボタンの代わりの一文だけを出し、登録・ログイン・ログインのあとの説明は出さない", () => {
    vi.stubEnv("MODE", "app");
    render(<LoginPage search="" />);
    expect(screen.getByRole("status")).toHaveTextContent("アプリでのログインは、次の更新で使えるようになります");
    expect(screen.queryAllByRole("link", { name: /ではじめる$/ })).toEqual([]);
    for (const text of [/無料ではじめる/, /アカウントを作れます/, /登録済みの方/, /ログインのあとに/, /受け取るのは/, /友達にだけ見えます/]) {
      expect(screen.queryByText(text)).toBeNull();
    }
    expect(screen.queryByRole("list", { name: "ここ暇について" })).toBeNull();
    // 同意の1行はそのまま
    expect(screen.getByRole("link", { name: "利用規約" })).toBeVisible();
  });

  it("Web では同じ部品で見出しとボタンを出す", () => {
    render(<LoginPage search="" />);
    expect(screen.getByRole("heading", { level: 2, name: "無料ではじめる" })).toBeVisible();
    expect(screen.getByRole("link", { name: "LINEではじめる" })).toBeVisible();
    expect(screen.queryByRole("status")).toBeNull();
  });
});
