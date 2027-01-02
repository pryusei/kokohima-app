import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { json, mockFetch, renderApp, tokenBody, waitForShellGone } from "../test/helpers";

// 文言と表示の揺れ（docs/specs/T-115-wording.md）。今は 2026-12-05（土）12:00（東京）

const NOW = Date.parse("2026-12-05T03:00:00.000Z");
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const FRIEND = "11111111-1111-4111-8111-111111111111";
const MEETUP_ID = "66666666-6666-4666-8666-666666666666";
const aki = { id: FRIEND, displayName: "あき", avatarUrl: null, withdrawn: false };
const empty = json({ items: [], nextCursor: null });
const noContent = () => new Response(null, { status: 204 });
const item = (n: number, kind: string, over: Record<string, unknown> = {}) => ({
  id: ID(n),
  kind,
  actor: null,
  subjectId: null,
  count: null,
  device: null,
  startsAt: null,
  createdAt: new Date(NOW - 3 * 60 * 1000).toISOString(),
  readAt: "2026-12-05T00:00:00.000Z",
  ...over,
});

beforeEach(() => {
  tokenStore.clear();
  vi.spyOn(Date, "now").mockReturnValue(NOW);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const notificationsPage = (pages: (() => Response)[]) => {
  window.history.replaceState(null, "", "/notifications");
  return mockFetch({
    "/api/v1/auth/refresh": json(tokenBody()),
    "/api/v1/notifications/unread-count": json({ count: 0 }),
    "/api/v1/notifications/read": noContent,
    "/api/v1/notifications": pages,
  });
};

describe("1. お知らせの日時と「もっと見る」", () => {
  it("行の文の下に、予定の日付と届いた時刻を出す。決まった予定と取り消しは同じ日付で見分けられる。リンクの名前は文だけ", async () => {
    notificationsPage([
      json({
        items: [
          item(1, "meetup_cancelled", { subjectId: "m1", startsAt: "2026-12-06T10:00:00.000Z", createdAt: new Date(NOW - 10 * 60 * 1000).toISOString() }),
          item(2, "meetup_confirmed", { actor: aki, subjectId: "m1", startsAt: "2026-12-06T10:00:00.000Z", createdAt: new Date(NOW - 60 * 60 * 1000).toISOString() }),
          item(3, "friend_added", { actor: aki, subjectId: FRIEND, createdAt: "2026-12-04T01:00:00.000Z" }),
          item(4, "calendar_reauth", { createdAt: "2026-12-02T01:00:00.000Z" }),
        ],
        nextCursor: null,
      }),
    ]);
    renderApp();
    const cancelled = await screen.findByRole("link", { name: "予定がなくなりました" });
    const rowOf = (link: HTMLElement) => link.closest("li") as HTMLElement;
    expect(within(rowOf(cancelled)).getByText("12/6（日） 19:00〜 ・ 10分前")).toHaveClass("text-ink-muted");
    expect(within(rowOf(screen.getByRole("link", { name: "あきさんと予定が決まりました" }))).getByText("12/6（日） 19:00〜 ・ 1時間前")).toBeVisible();
    expect(within(rowOf(screen.getByRole("link", { name: "あきさんと友達になりました" }))).getByText("昨日")).toBeVisible();
    expect(within(rowOf(screen.getByRole("link", { name: "カレンダーの連携が切れました" }))).getByText("12/2（水）")).toBeVisible();
    // 続きがなければ「もっと見る」は出さない
    expect(screen.queryByRole("button", { name: "もっと見る" })).toBeNull();
  });

  it("続きがあれば「もっと見る」。押すとカーソルを付けて読み、下に足す。既読にするのは最初に見えたいちばん新しい行まで", async () => {
    const { calls } = notificationsPage([
      json({ items: [item(1, "invite_received", { actor: aki, subjectId: "i1", readAt: null })], nextCursor: "c1" }),
      json({ items: [item(2, "calendar_reauth", { createdAt: "2026-11-20T01:00:00.000Z" })], nextCursor: null }),
    ]);
    renderApp();
    await screen.findByRole("link", { name: "未読：あきさんから誘いが届きました" });
    await waitFor(() => expect(calls.some((c) => c.url === "/api/v1/notifications/read")).toBe(true));
    await userEvent.click(screen.getByRole("button", { name: "もっと見る" }));
    expect(await screen.findByRole("link", { name: "カレンダーの連携が切れました" })).toBeVisible();
    expect(screen.getByText("11/20（金）")).toBeVisible();
    expect(calls.map((c) => c.url).filter((u) => u.startsWith("/api/v1/notifications?") || u === "/api/v1/notifications")).toEqual([
      "/api/v1/notifications",
      "/api/v1/notifications?cursor=c1",
    ]);
    expect(screen.queryByRole("button", { name: "もっと見る" })).toBeNull();
    const reads = calls.filter((c) => c.url === "/api/v1/notifications/read");
    expect(reads.map((c) => JSON.parse(String(c.init.body)))).toEqual([{ upTo: ID(1) }]);
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("続きが読めなかったときは、読んだ行を残して静かに知らせる（赤を使わない）", async () => {
    notificationsPage([
      json({ items: [item(1, "calendar_reauth")], nextCursor: "c1" }),
      json({ title: "error" }, 500),
    ]);
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "もっと見る" }));
    const message = await screen.findByText("続きを読み込めませんでした。もう一度お試しください");
    expect(message.className).toContain("text-ink-muted");
    expect(message.className).not.toMatch(/red|rose|danger|error/);
    expect(screen.getByRole("link", { name: "カレンダーの連携が切れました" })).toBeVisible();
  });
});

describe("2. カレンダーの空き", () => {
  it("カレンダー連携の画面は「カレンダーの空き」と書き、「空いている時間」と書かない", async () => {
    window.history.replaceState(null, "", "/settings/calendar");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/calendar/connections": json({ google: { status: "none", connectedAt: null } }),
    });
    renderApp();
    expect(await screen.findByText(/カレンダーの空きを週の帯の点で知らせます/)).toBeVisible();
    expect(screen.queryByText(/空いている時間/)).toBeNull();
  });

  it("退会の確認では、ここ暇を「誘っていい時間」と書く", async () => {
    window.history.replaceState(null, "", "/settings/account");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/me": json({ id: FRIEND, displayName: "ゆう", avatarUrl: null }),
    });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "退会する" }));
    const dialog = await screen.findByRole("dialog", { name: "退会の確認" });
    expect(within(dialog).getByText("ここ暇（誘っていい時間）")).toBeVisible();
  });
});

describe("3. 誘いタブの切り替えとお知らせの設定", () => {
  it("切り替えは「届いた・送った・募集・決まった」。?tab= は今のまま。送った誘いの一覧の名前も「送った誘い」", async () => {
    window.history.replaceState(null, "", "/invites?tab=sent");
    const sentInvites = json({
      items: [
        {
          id: ID(9),
          direction: "sent",
          kind: "asobo",
          status: "pending",
          counterpart: aki,
          startsAt: "2026-12-06T10:00:00.000Z",
          endsAt: "2026-12-06T14:00:00.000Z",
          area: null,
          message: null,
          url: null,
          linkPreview: null,
          counterProposal: null,
          meetupId: null,
          expiresAt: "2026-12-06T10:00:00.000Z",
          createdAt: "2026-12-05T00:00:00.000Z",
        },
      ],
      nextCursor: null,
    });
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/direct-invites": (req: { url: string }) => (req.url.includes("box=received") ? empty : sentInvites)(),
      "/api/v1/link-invites": empty,
      "/api/v1/broadcasts": empty,
      "/api/v1/meetups": empty,
    });
    renderApp();
    await waitForShellGone();
    const segments = await screen.findByRole("navigation", { name: "誘いの一覧" });
    expect(within(segments).getAllByRole("link").map((l) => l.textContent)).toEqual(["届いた", "送った", "募集", "決まった"]);
    expect(within(segments).getByRole("link", { name: "届いた" })).toHaveAttribute("href", "/invites?tab=received");
    expect(within(segments).getByRole("link", { name: "送った" })).toHaveAttribute("aria-current", "page");
    expect(await screen.findByRole("list", { name: "送った誘い" })).toBeVisible();
  });

  it("設定の行と画面の名前は「お知らせの設定」", async () => {
    window.history.replaceState(null, "", "/settings");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/me": json({ id: FRIEND, displayName: "ゆう", avatarUrl: null }),
      "/api/v1/calendar/connections": json({ google: { status: "none", connectedAt: null } }),
      "/api/v1/me/presets": json({
        day: { start: "11:00", end: "15:00", label: "day" },
        evening: { start: "16:00", end: "19:00", label: "evening" },
        night: { start: "19:00", end: "23:00", label: "night" },
      }),
      "/api/v1/me/notification-preferences": json({ invites: true, broadcasts: true, meetups: true, friends: true, calendar: true, lockScreen: "hidden" }),
    });
    renderApp();
    expect(screen.queryByText("通知の設定")).toBeNull();
    await userEvent.click(await screen.findByRole("link", { name: "お知らせの設定" }));
    expect(await screen.findByRole("heading", { name: "お知らせの設定", level: 1 })).toBeVisible();
    await waitFor(() => expect(document.title).toBe("お知らせの設定｜ここ暇"));
  });
});

describe("5. 決まった予定の見出し", () => {
  it("状態のバッジは見出しの横ではなく、見出しの下の行に置く", async () => {
    window.history.replaceState(null, "", `/meetups/${MEETUP_ID}`);
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      [`/api/v1/meetups/${MEETUP_ID}`]: json({
        id: MEETUP_ID,
        startsAt: "2026-12-06T10:00:00.000Z",
        endsAt: "2026-12-06T14:00:00.000Z",
        status: "cancelled",
        participants: [aki],
        area: null,
        message: null,
        url: null,
        linkPreview: null,
        directInviteId: ID(9),
        broadcastId: null,
        createdAt: "2026-12-05T00:00:00.000Z",
      }),
      "/api/v1/meetups": empty,
      "/api/v1/direct-invites": empty,
      "/api/v1/broadcasts": empty,
    });
    renderApp();
    const badge = await screen.findByText("やっぱり難しくなりました");
    const heading = screen.getByRole("heading", { name: "決まった予定", level: 2 });
    const box = heading.parentElement as HTMLElement;
    expect(box).toContainElement(badge);
    expect(box.className).toMatch(/flex-col/);
    expect(box.className).not.toMatch(/justify-between/);
    // 見出しのあとに置く（同じ行に並べない）
    expect(heading.compareDocumentPosition(badge) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(badge.className).not.toMatch(/red|rose|danger|error/);
  });
});
