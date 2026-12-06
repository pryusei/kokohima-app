import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { lineShareHref } from "../line/line";
import { json, mockFetch, renderApp, tokenBody } from "../test/helpers";

// 誘いのリンクの送り手の画面（docs/specs/T-37-invite-from-invitation.md「5.」「テスト計画」のフロント）。時計は 2026-10-10T00:00:00Z
const FRIEND_ID = "22222222-2222-4222-8222-222222222222";
const LINK_ID = "77777777-7777-4777-8777-777777777777";
const friend = { id: FRIEND_ID, displayName: "あき", avatarUrl: null, sharesMyAvailability: true, friendsSince: "2026-10-07T00:00:00.000Z" };
const presets = json({
  day: { start: "11:00", end: "15:00", label: "day" },
  evening: { start: "16:00", end: "19:00", label: "evening" },
  night: { start: "19:00", end: "23:00", label: "night" },
});
const linkInvite = (over: Record<string, unknown> = {}) => ({
  id: LINK_ID,
  startsAt: "2026-10-10T10:00:00.000Z",
  endsAt: "2026-10-10T14:00:00.000Z",
  area: null,
  message: null,
  url: null,
  expiresAt: "2026-10-10T10:00:00.000Z",
  createdAt: "2026-10-10T00:00:00.000Z",
  ...over,
});
const SHARE_URL = "https://app.test/kokodou#t=secret-token";
/** POST には post の応答、GET（一覧）には空の一覧 */
const byMethod =
  (post: () => Response) =>
  ({ init }: { init: RequestInit }) =>
    init.method === "POST" ? post() : json({ items: [], nextCursor: null })();
const problem = (status: number, code: string) => json({ type: "about:blank", title: "x", status, code, requestId: "r" }, status);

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

describe("誘いの作成：まだ使っていない人（リンクで送る）", () => {
  const newPage = (search: string, over: Parameters<typeof mockFetch>[0] = {}) => {
    window.history.replaceState(null, "", `/invites/new${search}`);
    return mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/me": json({ id: "6f1c1f9e-6c2a-4c55-9b7e-2d1f0b0c4a11", displayName: "ゆう", avatarUrl: null }),
      "/api/v1/friends": json({ items: [friend], nextCursor: null }),
      "/api/v1/me/presets": presets,
      "/api/v1/link-invites": json({ items: [], nextCursor: null }),
      ...over,
    });
  };

  it("?link=1 で選んだ状態で開き、いつも「ここどう？」。期限の「開始まで（最長7日）」と説明の1行", async () => {
    newPage("?link=1&startsAt=2026-10-10T10:00:00.000Z&endsAt=2026-10-10T14:00:00.000Z");
    renderApp();
    // 相手は顔の列。最後の「まだ使っていない人（リンクで送る）」が選ばれている（docs/specs/T-66-invites-and-form.md「6.」）
    const recipient = await screen.findByRole("radio", { name: "まだ使っていない人（リンクで送る）" });
    await waitFor(() => expect(recipient).toHaveAttribute("aria-checked", "true"));
    expect(screen.getByText("ここどう？")).toBeVisible();
    expect(screen.getByText("最初に返事した1人と友達になります。")).toBeVisible();
    expect(within(screen.getByLabelText("返事の期限")).getByRole("option", { name: "開始まで（最長7日）" })).toBeInTheDocument();
  });

  it("送ると同じシートで「共有する」「LINEで送る」。LINE の本文は「ここどう？」と openExternalBrowser=1 付きのリンク。宛先は送らない", async () => {
    const { calls } = newPage("?link=1&startsAt=2026-10-10T10:00:00.000Z&endsAt=2026-10-10T14:00:00.000Z", {
      "/api/v1/link-invites": byMethod(json({ ...linkInvite(), shareUrl: SHARE_URL }, 201)),
    });
    renderApp();
    await waitFor(() => expect(screen.getByRole("radio", { name: "まだ使っていない人（リンクで送る）" })).toHaveAttribute("aria-checked", "true"));
    await userEvent.click(screen.getByRole("button", { name: "＋ 場所やひとことを足す" }));
    await userEvent.type(screen.getByLabelText("ひとこと（任意）"), "ここどう？");
    await userEvent.click(screen.getByRole("button", { name: "誘う" }));
    const line = await screen.findByRole("link", { name: "LINEで送る" });
    const text = decodeURIComponent((line.getAttribute("href") ?? "").slice("https://line.me/R/share?text=".length));
    expect(text.split("\n")).toEqual(["ここどう？", "https://app.test/kokodou?openExternalBrowser=1#t=secret-token"]);
    // 「共有する」も同じ本文（「ここどう？」のまま。docs/specs/T-94-invite-share-preview.md 決めたこと6）
    const share = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "share", { value: share, configurable: true });
    try {
      await userEvent.click(screen.getByRole("button", { name: "共有する" }));
      expect(share).toHaveBeenCalledWith({ text: "ここどう？", url: SHARE_URL });
    } finally {
      Reflect.deleteProperty(navigator, "share");
    }
    expect(screen.getByRole("button", { name: "共有する" })).toBeVisible();
    // 使える条件の1行（docs/specs/T-94-invite-share-preview.md 決めたこと8）
    expect(screen.getByText("返事の期限まで、最初に返事した1人が使えます。")).toBeVisible();
    expect(screen.queryByText(/この画面でしか表示できません/)).toBeNull();
    const post = calls.find((c) => c.url === "/api/v1/link-invites" && c.init.method === "POST");
    expect(JSON.parse(String(post?.init.body))).toEqual({
      startsAt: "2026-10-10T10:00:00.000Z",
      endsAt: "2026-10-10T14:00:00.000Z",
      area: null,
      message: "ここどう？",
      url: null,
      expiresIn: "until_start",
    });
    expect(new Headers(post?.init.headers).get("Idempotency-Key")).toBeNull();
    // 招待リンクの本文（引数を省いたとき。T-94）とは別
    expect(decodeURIComponent(lineShareHref("https://app.test/invite#t=x").split("text=")[1] ?? "").split("\n")[0]).toBe(
      "暇な時間だけ見せ合えるアプリ入れてみた。予定の中身は見えないよ。ここから友達になれる↓",
    );
  });

  it("送ってフォームが消えたら、フォーカスは出てきた「共有する」へ（docs/specs/T-47-a11y.md「5.」の表）", async () => {
    newPage("?link=1&startsAt=2026-10-10T10:00:00.000Z&endsAt=2026-10-10T14:00:00.000Z", {
      "/api/v1/link-invites": byMethod(json({ ...linkInvite(), shareUrl: SHARE_URL }, 201)),
    });
    renderApp();
    await waitFor(() => expect(screen.getByRole("radio", { name: "まだ使っていない人（リンクで送る）" })).toHaveAttribute("aria-checked", "true"));
    await userEvent.click(screen.getByRole("button", { name: "誘う" }));
    const share = await screen.findByRole("button", { name: "共有する" });
    await waitFor(() => expect(share).toHaveFocus());
    expect(document.activeElement).not.toBe(document.body);
  });

  it("429 は静かな灰色で「たくさん誘ったので、少し時間をおくか、返事のないリンクを無効にしてください」", async () => {
    newPage("?link=1&startsAt=2026-10-10T10:00:00.000Z&endsAt=2026-10-10T14:00:00.000Z", {
      "/api/v1/link-invites": byMethod(problem(429, "rate_limited")),
    });
    renderApp();
    await waitFor(() => expect(screen.getByRole("radio", { name: "まだ使っていない人（リンクで送る）" })).toHaveAttribute("aria-checked", "true"));
    await userEvent.click(screen.getByRole("button", { name: "誘う" }));
    const text = await screen.findByText("たくさん誘ったので、少し時間をおくか、返事のないリンクを無効にしてください");
    expect(text.className).toContain("text-ink-muted");
    expect(text.className).not.toMatch(/red|rose|danger|error/);
  });
});

describe("誘いタブの送信：リンクで送った誘い", () => {
  const sentTab = (links: Parameters<typeof mockFetch>[0][string], over: Parameters<typeof mockFetch>[0] = {}) => {
    window.history.replaceState(null, "", "/invites?tab=sent");
    return mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/me": json({ id: "6f1c1f9e-6c2a-4c55-9b7e-2d1f0b0c4a11", displayName: "ゆう", avatarUrl: null }),
      "/api/v1/direct-invites": json({ items: [], nextCursor: null }),
      "/api/v1/link-invites": links,
      [`/api/v1/link-invites/${LINK_ID}/revoke`]: () => new Response(null, { status: 204 }),
      ...over,
    });
  };

  it("返事待ちのリンクを日時と「返事待ち」で出し、「リンクを無効にする」で確認なしに消える。開いたかどうかは出さない", async () => {
    const { calls } = sentTab([json({ items: [linkInvite()], nextCursor: null }), json({ items: [], nextCursor: null })]);
    renderApp();
    const list = await screen.findByRole("list", { name: "リンクで送った誘い" });
    expect(within(list).getByText("10/10（土） 19:00〜23:00")).toBeVisible();
    expect(within(list).getByText("返事待ち")).toBeVisible();
    expect(within(list).queryByText(/開いた|既読/)).toBeNull();
    await userEvent.click(within(list).getByRole("button", { name: "リンクを無効にする" }));
    await waitFor(() => expect(screen.queryByRole("list", { name: "リンクで送った誘い" })).toBeNull());
    expect(calls.some((c) => c.url === `/api/v1/link-invites/${LINK_ID}/revoke` && c.init.method === "POST")).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("「リンクを無効にする」で行が消えたら、フォーカスは節の見出しへ。最後の1件なら画面の見出し「誘い」へ（docs/specs/T-47-a11y.md「5.」の表）", async () => {
    const OTHER_ID = "88888888-8888-4888-8888-888888888888";
    const two = [linkInvite(), linkInvite({ id: OTHER_ID, startsAt: "2026-10-11T10:00:00.000Z", endsAt: "2026-10-11T14:00:00.000Z" })];
    sentTab(
      [json({ items: two, nextCursor: null }), json({ items: [two[1]], nextCursor: null }), json({ items: [], nextCursor: null })],
      { [`/api/v1/link-invites/${OTHER_ID}/revoke`]: () => new Response(null, { status: 204 }) },
    );
    renderApp();
    const list = await screen.findByRole("list", { name: "リンクで送った誘い" });
    const [first] = within(list).getAllByRole("button", { name: "リンクを無効にする" });
    await userEvent.click(first!);
    await waitFor(() => expect(within(list).getAllByRole("button", { name: "リンクを無効にする" })).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole("heading", { level: 2, name: "リンクで送った誘い" })).toHaveFocus());
    await userEvent.click(within(list).getByRole("button", { name: "リンクを無効にする" }));
    await waitFor(() => expect(screen.queryByRole("list", { name: "リンクで送った誘い" })).toBeNull());
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "誘い" })).toHaveFocus());
  });

  it("返事待ちのリンクがなければ節を出さない", async () => {
    sentTab(json({ items: [], nextCursor: null }));
    renderApp();
    expect(await screen.findByText("まだ誘っていません")).toBeVisible();
    expect(screen.queryByText("リンクで送った誘い")).toBeNull();
  });
});
