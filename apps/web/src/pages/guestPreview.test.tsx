import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { GuestSample } from "../guest/GuestSample";
import { json, mockFetch, renderApp, tokenBody, type Route } from "../test/helpers";

// ゲストページ（docs/specs/T-80-guest-preview.md「テスト計画」の単体テスト）。この PR は招待リンク（/invite）と共通の部品

const LINK_ID = "11111111-1111-4111-8111-111111111111";
const INVITER = "あき";
const AVATAR = "/api/v1/avatars/inviter-image";
const lookupOk = json({ linkId: LINK_ID, inviter: { displayName: INVITER, avatarUrl: AVATAR } });
const me = { id: "6f1c1f9e-6c2a-4c55-9b7e-2d1f0b0c4a11", displayName: "ゆう", avatarUrl: null };
const CONSENT = /同意したことになります/;
const ERROR_COLOR = /\b(?:bg|text|border)-(?:red|rose|pink|orange|amber|yellow)-|\b(?:error|danger|warn)/;

const sample = () => screen.queryByRole("region", { name: "ここ暇の見本" });

beforeEach(() => {
  tokenStore.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function openAsGuest(lookup: Route = lookupOk, path = "/invite#t=secret-invite-token") {
  window.history.replaceState(null, "", path);
  const mocked = mockFetch({ "/api/v1/auth/refresh": json({}, 401), "/api/v1/invite-links/lookup": lookup });
  renderApp();
  return mocked;
}

describe("招待リンク（/invite）・未ログイン", () => {
  it("名前・アイコン・「私もひま」・見本が出て、ログインのボタンと同意の1行は出ない", async () => {
    openAsGuest();
    expect(await screen.findByText(`${INVITER}さんから、ここ暇の友達の招待が届いています。`)).toBeVisible();
    expect(screen.getByText("友達になると、おたがいの「ここ暇」が見えて、気軽に誘えるようになります。")).toBeVisible();
    // 未ログインの主ボタンは「私もひま」（docs/specs/T-123-invite-zero-friend.md 決めたこと4）
    expect(screen.getByRole("button", { name: "私もひま" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "友達になる" })).toBeNull();
    expect(sample()).toBeVisible();
    expect(screen.queryByRole("link", { name: /でログイン$/ })).toBeNull();
    expect(screen.queryByText("友達になるには、ログインしてください。")).toBeNull();
    expect(screen.queryByText(CONSENT)).toBeNull();
    // 規約とポリシーへのリンクは、押す前から出る
    expect(screen.getByRole("link", { name: "利用規約" })).toHaveAttribute("href", "/terms");
    expect(screen.getByRole("link", { name: "プライバシー ポリシー" })).toHaveAttribute("href", "/privacy");
  });

  it("「私もひま」を押すと、1行（フォーカスが移る）・ログインのボタン（LINE が最初、returnTo=/invite）・同意の1行が出る。並びは反応→ログイン→見本→規約", async () => {
    openAsGuest();
    await userEvent.click(await screen.findByRole("button", { name: "私もひま" }));
    const lead = await screen.findByText("友達になるには、ログインしてください。");
    await waitFor(() => expect(lead).toHaveFocus());
    const logins = screen.getAllByRole("link").filter((a) => /でログイン$/.test(a.textContent ?? ""));
    expect(logins.map((a) => a.textContent)).toEqual(["LINEでログイン", "Googleでログイン"]);
    expect(logins[0]).toHaveAttribute("href", "/api/v1/auth/line/start?returnTo=%2Finvite");
    expect(logins[1]).toHaveAttribute("href", "/api/v1/auth/google/start?returnTo=%2Finvite");
    expect(screen.getByText(CONSENT)).toBeVisible();
    // 「ゲストページの共通の形」の順（T-80「2.」）
    const order = [
      screen.getByRole("button", { name: "私もひま" }),
      lead,
      logins[0] as HTMLElement,
      sample() as HTMLElement,
      screen.getByText(CONSENT),
    ];
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1]?.compareDocumentPosition(order[i] as Node) ?? 0).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    }
    // 押しても何も送らない（ログインして確定のボタンを押すまで）
    expect(screen.getByRole("button", { name: "私もひま" })).toBeVisible();
  });

  it("開いてから「私もひま」を押してログインのボタンを出すまで、localStorage・sessionStorage に何も書かない", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    openAsGuest();
    await userEvent.click(await screen.findByRole("button", { name: "私もひま" }));
    expect(await screen.findByRole("link", { name: "LINEでログイン" })).toBeVisible();
    expect(setItem).not.toHaveBeenCalled();
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });

  it("見本を出しても、押しても、lookup と /auth/refresh のほかに fetch を呼ばない", async () => {
    const { calls } = openAsGuest();
    await userEvent.click(await screen.findByRole("button", { name: "私もひま" }));
    await screen.findByRole("link", { name: "LINEでログイン" });
    expect(new Set(calls.map((c) => c.url.split("?")[0]))).toEqual(new Set(["/api/v1/auth/refresh", "/api/v1/invite-links/lookup"]));
  });
});

describe("招待リンク（/invite）・ログイン済み", () => {
  it("見本を出さない。ログインから戻っても accept を自動で呼ばず、「友達になる」を押したときだけ呼ぶ", async () => {
    window.history.replaceState(null, "", "/invite");
    const { calls } = mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/invite-links/lookup": lookupOk,
      "/api/v1/me": json(me),
      "/api/v1/invite-links/accept": json(
        { friend: { id: "22222222-2222-4222-8222-222222222222", displayName: INVITER, avatarUrl: null }, alreadyFriends: false },
        201,
      ),
      "/api/v1/friends": json({ items: [], nextCursor: null }),
      "/api/v1/invite-links": json({ items: [], nextCursor: null }),
    });
    renderApp();
    const button = await screen.findByRole("button", { name: "友達になる" });
    expect(sample()).toBeNull();
    expect(screen.queryByText("友達になるには、ログインしてください。")).toBeNull();
    expect(calls.some((c) => c.url === "/api/v1/invite-links/accept")).toBe(false);
    await userEvent.click(button);
    await waitFor(() => expect(calls.filter((c) => c.url === "/api/v1/invite-links/accept")).toHaveLength(1));
  });
});

describe("見本「ここ暇って？」", () => {
  it.each([
    ["使えないリンク（404）", json({ type: "about:blank", title: "x", status: 404, code: "not_found", requestId: "r" }, 404), /このリンクは使えません/],
    ["混み合っている（429）", json({ type: "about:blank", title: "x", status: 429, code: "rate_limited", requestId: "r" }, 429), /混み合っています/],
    ["通信できない", (() => Promise.reject(new TypeError("Failed to fetch"))) as Route, /通信できませんでした/],
  ])("%s では、見本も反応のボタンも出さない", async (_, lookup, text) => {
    openAsGuest(lookup);
    expect(await screen.findByText(text)).toBeVisible();
    expect(sample()).toBeNull();
    expect(screen.queryByRole("button", { name: "私もひま" })).toBeNull();
    expect(screen.queryByRole("link", { name: /でログイン$/ })).toBeNull();
  });

  it("ログインをはさんで招待 Cookie が切れた（フラグメントなしで lookup が404）ときも「このリンクは使えません」だけで、見本も反応のボタンも出ない", async () => {
    const { calls } = openAsGuest(json({ type: "about:blank", title: "x", status: 404, code: "not_found", requestId: "r" }, 404), "/invite");
    expect(await screen.findByText(/このリンクは使えません/)).toBeVisible();
    expect(JSON.parse(String(calls.find((c) => c.url === "/api/v1/invite-links/lookup")?.init.body))).toEqual({});
    expect(sample()).toBeNull();
    expect(screen.queryByRole("button", { name: "私もひま" })).toBeNull();
  });

  it("「見本」の印があり、3つの場面と最後の1行がある。lookup の名前・アイコンを使わない。押せる要素がない。断りにエラー色を使わない", async () => {
    openAsGuest();
    const region = await screen.findByRole("region", { name: "ここ暇の見本" });
    const box = within(region);
    expect(box.getByRole("heading", { name: "ここ暇って？" })).toBeVisible();
    expect(box.getByText("見本")).toBeVisible();
    expect(box.getByText("ひまな時間を、友達に見せておく")).toBeVisible();
    expect(box.getByText("金 夜 19:00〜23:00")).toBeVisible();
    expect(box.getByText("土 昼 11:00〜15:00")).toBeVisible();
    expect(box.getByText("見せた時間に誘える。暇がなくても「ここどう？」")).toBeVisible();
    expect(box.getByText(/金曜の夜、駅前の新しいお店どう？/)).toBeVisible();
    expect(box.getByText("返事は3つだけ。理由はいらない")).toBeVisible();
    for (const reply of ["行く", "この時間なら", "今回は難しい"]) expect(box.getByText(reply)).toBeVisible();
    expect(box.getByText("ここ暇は、友達ごとに見せる／見せないを選べます。見せない人には、暇がないときと同じに見えます。")).toBeVisible();
    // 本物のデータを使わない（lookup の名前・アイコン画像が入らない。画像は読まない）
    expect(region.textContent).not.toContain(INVITER);
    expect(region.querySelector("img")).toBeNull();
    expect(region.innerHTML).not.toContain(AVATAR);
    // 押せない
    expect(region.querySelectorAll("button, a, input, [tabindex], [role=button], [role=link]")).toHaveLength(0);
    // 断り・見本のどこにもエラー色を使わない
    for (const el of [region, ...Array.from(region.querySelectorAll("*"))]) expect(el.getAttribute("class") ?? "").not.toMatch(ERROR_COLOR);
  });

  it("誰が開いても同じ（部品だけを描いても、API を呼ばず、同じ中身）", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const first = render(<GuestSample />);
    const html = first.container.innerHTML;
    first.unmount();
    const second = render(<GuestSample />);
    expect(second.container.innerHTML).toBe(html);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
