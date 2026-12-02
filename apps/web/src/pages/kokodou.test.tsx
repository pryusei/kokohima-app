import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { json, mockFetch, renderApp, tokenBody } from "../test/helpers";

// 誘いのリンクの受け口（docs/specs/T-37-invite-from-invitation.md「6.」「テスト計画」のフロント）。時計は 2026-10-10T00:00:00Z（東京は土曜 09:00）
const LINK_ID = "77777777-7777-4777-8777-777777777777";
const INVITE_ID = "55555555-5555-4555-8555-555555555555";
const SENDER = { id: "22222222-2222-4222-8222-222222222222", displayName: "あき", avatarUrl: null, withdrawn: false };
const me = (displayName: string | null) => ({ id: "6f1c1f9e-6c2a-4c55-9b7e-2d1f0b0c4a11", displayName, avatarUrl: null });

const lookupBody = (details: unknown = null) => ({
  linkInviteId: LINK_ID,
  inviter: { displayName: "あき", avatarUrl: null },
  startsAt: "2026-10-10T10:00:00.000Z",
  endsAt: "2026-10-10T14:00:00.000Z",
  details,
});
const DETAILS = { area: "渋谷", message: "ここのカレー\nどう？", url: "https://example.com/menu" };
const createdInvite = {
  id: INVITE_ID,
  kind: "kokodou",
  direction: "received",
  counterpart: SENDER,
  status: "confirmed",
  startsAt: "2026-10-10T10:00:00.000Z",
  endsAt: "2026-10-10T14:00:00.000Z",
  area: "渋谷",
  message: "ここのカレー\nどう？",
  url: "https://example.com/menu",
  linkPreview: null,
  expiresAt: "2026-10-10T10:00:00.000Z",
  counterProposal: null,
  meetupId: null,
  createdAt: "2026-10-10T00:00:00.000Z",
};
const problem = (status: number, code: string) => json({ type: "about:blank", title: "x", status, code, requestId: "r" }, status);
const DECLINE_NOTE = "ログインしないで閉じても、あきさんには何も届きません。期限が来ると静かに終わります。";
const sample = () => screen.queryByRole("region", { name: "ここ暇の見本" });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-10T00:00:00Z"));
  tokenStore.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ログインの前", () => {
  it("/login へ移さず、名前の画面も出さない。トークンを URL から消してストレージに置かない", async () => {
    window.history.replaceState(null, "", "/kokodou#t=secret-link-token");
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const { calls } = mockFetch({
      "/api/v1/auth/refresh": json({}, 401),
      "/api/v1/link-invites/lookup": json(lookupBody()),
    });
    renderApp();
    expect(await screen.findByText("あきさんから")).toBeVisible();
    expect(window.location.pathname).toBe("/kokodou");
    expect(window.location.hash).toBe("");
    const lookup = calls.find((c) => c.url === "/api/v1/link-invites/lookup");
    expect(JSON.parse(String(lookup?.init.body))).toEqual({ token: "secret-link-token" });
    expect(screen.queryByText("表示名を決めてください")).toBeNull();
    expect(sample()).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "今回は難しい" }));
    expect(screen.getByRole("link", { name: "LINEでログイン" })).toBeVisible();
    expect(setItem).not.toHaveBeenCalled();
    expect(new Set(calls.map((c) => c.url))).toEqual(new Set(["/api/v1/auth/refresh", "/api/v1/link-invites/lookup"]));
  });

  it("送り手・日時・3つの返事と見本が出る。返事を押すとログインのボタン（LINE が最初）と同意の1行が出る", async () => {
    window.history.replaceState(null, "", "/kokodou#t=x");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401), "/api/v1/link-invites/lookup": json(lookupBody()) });
    renderApp();
    expect(await screen.findByText("あきさんから")).toBeVisible();
    expect(screen.getByText("ここどう？")).toBeVisible();
    expect(screen.getByText("10/10（土） 19:00〜23:00")).toBeVisible();
    expect(screen.queryByText("渋谷")).toBeNull();
    expect(screen.queryByText(/ここのカレー/)).toBeNull();
    const preview = screen.getByRole("region", { name: "ここ暇の見本" });
    expect(within(preview).getByText("見本")).toBeVisible();
    expect(preview).not.toHaveTextContent("あき");
    expect(within(preview).queryByRole("button")).toBeNull();
    expect(within(preview).queryByRole("link")).toBeNull();
    expect(screen.queryByRole("link", { name: /ログイン/ })).toBeNull();
    expect(screen.queryByText(/同意したことになります/)).toBeNull();
    expect(screen.queryByText(DECLINE_NOTE)).toBeNull();
    expect(screen.getByRole("link", { name: "利用規約" })).toBeVisible();
    for (const name of ["行く", "今回は難しい", "この時間なら"]) expect(screen.getByRole("button", { name })).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "今回は難しい" }));
    expect(screen.getByText("返事をするにはログインしてください")).toHaveFocus();
    const logins = screen.getAllByRole("link", { name: /でログイン/ });
    expect(logins[0]).toHaveAccessibleName("LINEでログイン");
    expect(screen.getByRole("link", { name: "Googleでログイン" })).toHaveAttribute(
      "href",
      `/api/v1/auth/google/start?returnTo=${encodeURIComponent("/kokodou?reply=decline")}`,
    );
    const consent = screen.getByText(/同意したことになります/);
    expect(logins[1]?.compareDocumentPosition(preview)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(preview.compareDocumentPosition(consent)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("「今回は難しい」のときだけログインの下に案内が出て、選んだ返事だけを returnTo に渡す", async () => {
    window.history.replaceState(null, "", "/kokodou#t=abc");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401), "/api/v1/link-invites/lookup": json(lookupBody()) });
    renderApp();
    for (const [next, name] of [
      ["decline", "今回は難しい"],
      ["accept", "行く"],
      ["decline", "今回は難しい"],
      ["counter", "この時間なら"],
    ] as const) {
      await userEvent.click(await screen.findByRole("button", { name }));
      const login = screen.getByRole("link", { name: "Googleでログイン" });
      expect(login).toHaveAttribute("href", `/api/v1/auth/google/start?returnTo=${encodeURIComponent(`/kokodou?reply=${next}`)}`);
      if (next === "decline") {
        const note = screen.getByText(DECLINE_NOTE);
        expect(note).toBeVisible();
        expect(login.compareDocumentPosition(note)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      } else {
        expect(screen.queryByText(DECLINE_NOTE)).toBeNull();
      }
    }
  });

  it("LINE の中のブラウザでは、開き直しの帯をトークンつきで出す", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone) Safari Line/15.2.0");
    window.history.replaceState(null, "", "/kokodou#t=abc");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401), "/api/v1/link-invites/lookup": json(lookupBody()) });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "行く" }));
    expect(screen.getByRole("link", { name: "ブラウザで開き直す" })).toHaveAttribute("href", "/kokodou?openExternalBrowser=1#t=abc");
  });

  it("X の中のブラウザでは、X の帯を出し、開き直しのボタンは出さない（T-82）", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Twitter for iPhone/10.70",
    );
    window.history.replaceState(null, "", "/kokodou#t=abc");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401), "/api/v1/link-invites/lookup": json(lookupBody()) });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "行く" }));
    const notice = screen.getByRole("region", { name: "ブラウザで開き直す" });
    expect(notice).toHaveTextContent("Xの中で開いています。Googleでログインするときは、ブラウザで開き直してください。");
    expect(screen.queryByRole("link", { name: "ブラウザで開き直す" })).toBeNull();
    expect(notice.className).not.toMatch(/red|rose|error|warn/);
  });

  it.each([
    ["使えないリンク", problem(404, "not_found"), "このリンクは使えません。送った人に新しいリンクをもらってください。"],
    ["混み合っている", problem(429, "rate_limited"), "混み合っています。少し待ってから、もう一度開いてください。"],
    ["通信できない", () => Promise.reject(new TypeError("offline")), "通信できませんでした。通信状態を確認して、リンクをもう一度開いてください。"],
  ])("%s ときは静かな案内を出す", async (_, lookup, message) => {
    window.history.replaceState(null, "", "/kokodou#t=x");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401), "/api/v1/link-invites/lookup": lookup });
    renderApp();
    const text = await screen.findByText(message);
    expect(text.className).not.toMatch(/red|rose|danger|error/);
    expect(sample()).toBeNull();
    expect(screen.queryByRole("button", { name: /行く|今回は難しい|この時間なら/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /ログイン/ })).toBeNull();
  });
});

describe("ログインのあと", () => {
  const signedIn = (name: string | null, over: Parameters<typeof mockFetch>[0] = {}) =>
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/link-invites/lookup": json(lookupBody(DETAILS)),
      "/api/v1/me": json(me(name)),
      [`/api/v1/direct-invites/${INVITE_ID}`]: json(createdInvite),
      ...over,
    });

  it("reply の返事を選んだ状態で、エリア・ひとこと・ドメインと「〇〇さんと友達になります」。返事すると誘いの詳細へ", async () => {
    window.history.replaceState(null, "", "/kokodou?reply=accept");
    const { calls } = signedIn("ゆう", { "/api/v1/link-invites/responses": json(createdInvite, 201) });
    renderApp();
    expect(await screen.findByText("渋谷")).toBeVisible();
    expect(screen.getByText(/ここのカレー/)).toBeVisible();
    expect(screen.getByText("example.com")).toBeVisible();
    expect(screen.getByText("返事をすると、あきさんと友達になります。")).toBeVisible();
    expect(screen.getByRole("button", { name: "行く" })).toHaveAttribute("aria-pressed", "true");
    expect(sample()).toBeNull();
    expect(calls.some((c) => c.url === "/api/v1/link-invites/responses")).toBe(false);
    // lookup はアクセストークンを付けて送る（T-33）。Cookie のトークンなので本文は空
    const lookup = calls.find((c) => c.url === "/api/v1/link-invites/lookup");
    expect(new Headers(lookup?.init.headers).get("Authorization")).toBe("Bearer access-1");
    expect(JSON.parse(String(lookup?.init.body))).toEqual({});
    await userEvent.click(screen.getByRole("button", { name: "返事する" }));
    await waitFor(() => expect(window.location.pathname).toBe(`/invites/${INVITE_ID}`));
    const post = calls.find((c) => c.url === "/api/v1/link-invites/responses");
    expect(JSON.parse(String(post?.init.body))).toEqual({ linkInviteId: LINK_ID, response: "accept" });
  });

  it("「この時間なら」は代わりの時間を選んで送る。返事を変えられる", async () => {
    window.history.replaceState(null, "", "/kokodou?reply=decline");
    const { calls } = signedIn("ゆう", {
      "/api/v1/link-invites/responses": json({ ...createdInvite, status: "counter_proposed" }, 201),
    });
    renderApp();
    expect(await screen.findByRole("button", { name: "今回は難しい" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "この時間なら" }));
    const start = screen.getByLabelText("開始");
    await userEvent.clear(start);
    await userEvent.type(start, "20:00");
    await userEvent.click(screen.getByRole("button", { name: "返事する" }));
    await waitFor(() => expect(calls.some((c) => c.url === "/api/v1/link-invites/responses")).toBe(true));
    const post = calls.find((c) => c.url === "/api/v1/link-invites/responses");
    expect(JSON.parse(String(post?.init.body))).toEqual({
      linkInviteId: LINK_ID,
      response: "counter",
      startsAt: "2026-10-10T11:00:00.000Z",
      endsAt: "2026-10-10T14:00:00.000Z",
    });
  });

  it("名前がなければ欄を出し、PATCH /me → responses の順。保存に失敗したら responses を呼ばない", async () => {
    window.history.replaceState(null, "", "/kokodou?reply=accept");
    const { calls } = signedIn(null, {
      "/api/v1/me": [json(me(null)), problem(400, "validation_failed"), json(me("新しい人"))],
      "/api/v1/link-invites/responses": json(createdInvite, 201),
    });
    renderApp();
    const field = await screen.findByLabelText("あなたの表示名");
    expect(screen.getByRole("button", { name: "返事する" })).toBeDisabled();
    await userEvent.type(field, "新しい人");
    await userEvent.click(screen.getByRole("button", { name: "返事する" }));
    expect(await screen.findByText("保存できませんでした。1〜20文字で入力してください。")).toBeVisible();
    expect(calls.some((c) => c.url === "/api/v1/link-invites/responses")).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "返事する" }));
    await waitFor(() => expect(window.location.pathname).toBe(`/invites/${INVITE_ID}`));
    const order = calls.map((c) => `${c.init.method ?? "GET"} ${c.url}`).filter((c) => /PATCH \/api\/v1\/me$|responses$/.test(c));
    expect(order).toEqual(["PATCH /api/v1/me", "PATCH /api/v1/me", "POST /api/v1/link-invites/responses"]);
  });

  it("失敗は静かな文言：404 は「返事できませんでした」、自分のリンクは「あなたが送った誘い」、通信エラーは誘いタブへ", async () => {
    for (const [route, text] of [
      [problem(404, "not_found"), "返事できませんでした。リンクをもう一度開いてください。"],
      [problem(409, "invalid_state"), "これはあなたが送った誘いです。"],
      [() => Promise.reject(new TypeError("offline")), /返事できたか/],
    ] as const) {
      window.history.replaceState(null, "", "/kokodou?reply=accept");
      signedIn("ゆう", { "/api/v1/link-invites/responses": route });
      const { unmount } = renderApp();
      await userEvent.click(await screen.findByRole("button", { name: "返事する" }));
      const shown = await screen.findByText(text);
      expect(shown.className).not.toMatch(/red|rose|danger|error/);
      if (typeof text !== "string") expect(within(shown).getByRole("link", { name: "誘いタブ" })).toHaveAttribute("href", "/invites?tab=received");
      unmount();
    }
  });
});
