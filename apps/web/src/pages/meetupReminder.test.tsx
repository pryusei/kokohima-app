import { screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { meetupWhen } from "../invitations/format";
import { json, mockFetch, renderApp, tokenBody } from "../test/helpers";

// T-110 会う前日・当日の知らせと、決まった予定のカードの「今日」「明日」（docs/specs/T-110-meetup-reminder.md「振る舞い 3.」「4.」）。
// 時計は 2026-10-10T00:00:00Z（東京は 10月10日(土) 9:00）

const FRIEND = "22222222-2222-4222-8222-222222222222";
const aki = { id: FRIEND, displayName: "あき", avatarUrl: null, withdrawn: false };
const meetup = (n: number, startsAt: string, endsAt: string) => ({
  id: `66666666-6666-4666-8666-66666666666${n}`,
  startsAt,
  endsAt,
  status: "confirmed",
  participants: [aki],
  area: null,
  message: null,
  url: null,
  linkPreview: null,
  directInviteId: null,
  broadcastId: null,
  createdAt: "2026-10-01T00:00:00.000Z",
});
const notification = (n: number, over: Record<string, unknown>) => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  kind: "meetup_reminder",
  actor: null,
  subjectId: null,
  count: null,
  device: null,
  createdAt: "2026-10-10T00:00:00.000Z",
  readAt: null,
  ...over,
});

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

describe("決まった予定のカードの「今日」「明日」", () => {
  it("開始が今日・明日なら日付の前に付け、それより先・日付が変わる前の0時台は日付だけ（東京の日付で決める）", () => {
    const today = "2026-10-10";
    expect(meetupWhen({ startsAt: "2026-10-10T10:00:00.000Z", endsAt: "2026-10-10T13:00:00.000Z" }, today)).toBe(
      "今日 10/10（土） 19:00〜22:00",
    );
    // 東京で 10月11日 0:00（UTC ではまだ 10日）
    expect(meetupWhen({ startsAt: "2026-10-10T15:00:00.000Z", endsAt: "2026-10-10T16:00:00.000Z" }, today)).toBe(
      "明日 10/11（日） 00:00〜01:00",
    );
    expect(meetupWhen({ startsAt: "2026-10-11T14:59:00.000Z", endsAt: "2026-10-11T15:00:00.000Z" }, today)).toBe(
      "明日 10/11（日） 23:59〜24:00",
    );
    expect(meetupWhen({ startsAt: "2026-10-11T15:00:00.000Z", endsAt: "2026-10-11T16:00:00.000Z" }, today)).toBe(
      "10/12（月） 00:00〜01:00",
    );
  });

  it("誘いタブの「決まった」のカードに出す", async () => {
    window.history.replaceState(null, "", "/invites?tab=meetups");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/meetups": json({
        items: [
          meetup(1, "2026-10-10T10:00:00.000Z", "2026-10-10T13:00:00.000Z"),
          meetup(2, "2026-10-11T03:00:00.000Z", "2026-10-11T05:00:00.000Z"),
          meetup(3, "2026-10-13T10:00:00.000Z", "2026-10-13T13:00:00.000Z"),
        ],
        nextCursor: null,
      }),
      "/api/v1/direct-invites": json({ items: [], nextCursor: null }),
      "/api/v1/broadcasts": json({ items: [], nextCursor: null }),
    });
    renderApp();
    const list = await screen.findByRole("list", { name: "決まった予定" });
    const cards = within(list).getAllByRole("listitem");
    expect(cards).toHaveLength(3);
    expect(within(cards[0]!).getByText("今日 10/10（土） 19:00〜22:00")).toBeVisible();
    expect(within(cards[1]!).getByText("明日 10/11（日） 12:00〜14:00")).toBeVisible();
    expect(within(cards[2]!).getByText("10/13（火） 19:00〜22:00")).toBeVisible();
  });
});

describe("お知らせ一覧の文言", () => {
  it("相手が読めれば「〇〇さんとの予定が近づいています」、2人以上の予定（相手なし）は名前のない文。予定の画面へ", async () => {
    window.history.replaceState(null, "", "/notifications");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/notifications/unread-count": json({ count: 2 }),
      "/api/v1/notifications/read": () => new Response(null, { status: 204 }),
      "/api/v1/notifications": json({
        items: [notification(1, { actor: aki, subjectId: "m1" }), notification(2, { subjectId: "m2" })],
        nextCursor: null,
      }),
    });
    renderApp();
    expect(await screen.findByRole("link", { name: "未読：あきさんとの予定が近づいています" })).toHaveAttribute("href", "/meetups/m1");
    expect(screen.getByRole("link", { name: "未読：予定が近づいています" })).toHaveAttribute("href", "/meetups/m2");
    // 一覧はあとまで残るので「今日」「明日」を書かない
    expect(screen.queryByText(/今日|明日/)).toBeNull();
  });
});
