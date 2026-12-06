import type { Broadcast } from "@kokohima/shared";
import { screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { broadcastDeadlineText, formatDeadline } from "../invitations/format";
import { json, mockFetch, renderApp, tokenBody } from "../test/helpers";

// 募集の締め切りを出す（docs/specs/T-108-broadcast-deadline.md「テスト計画」）
// 時計は 2026-10-10T00:00:00Z（東京は土曜 09:00）。締め切りは東京の 10/11（日） 16:00

const ID = "77777777-7777-4777-8777-777777777777";
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const person = (n: number, displayName: string) => ({ id: uuid(n), displayName, avatarUrl: null, withdrawn: false });
const DEADLINE = "2026-10-11T07:00:00.000Z";
const OWNER_LINE = "決めるなら 10/11（日） 16:00 まで";
const RECIPIENT_LINE = "募集は 10/11（日） 16:00 まで";
const OWNER_NOTE = "過ぎると、応じた人には「締め切りました」と出ます";
// ファイルの最初の描画は、アプリ全体の読み込みの分だけ遅い（負荷の高いときも落ちないように長めに待つ）
const LOAD = { timeout: 5000 };

const sent = (over: Partial<Broadcast> = {}): Broadcast =>
  ({
    id: ID,
    direction: "sent",
    owner: person(99, "ゆう"),
    status: "open",
    startsAt: DEADLINE,
    endsAt: "2026-10-11T10:00:00.000Z",
    area: null,
    message: null,
    url: null,
    linkPreview: null,
    expiresAt: DEADLINE,
    createdAt: "2026-10-10T00:00:00.000Z",
    recipients: [person(1, "友1"), person(2, "友2")],
    responseCount: 1,
    respondedByMe: null,
    meetupId: null,
    ...over,
  }) as Broadcast;
const received = (over: Partial<Broadcast> = {}): Broadcast =>
  sent({ direction: "received", owner: person(3, "あき"), recipients: null, responseCount: null, respondedByMe: false, ...over });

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

describe("締め切りの書き方", () => {
  it("「10/11（日） 16:00」。日付と時刻は東京で、誘いの時間（formatRange）と同じ書き方", () => {
    expect(formatDeadline(DEADLINE)).toBe("10/11（日） 16:00");
    // 日をまたぐ 0:00 はその日の 00:00
    expect(formatDeadline("2026-10-11T15:00:00.000Z")).toBe("10/12（月） 00:00");
  });

  it("募集中だけ：募集した人は「決めるなら … まで」、宛先の人は「募集は … まで」（応じたあとも同じ）", () => {
    expect(broadcastDeadlineText(sent())).toBe(OWNER_LINE);
    expect(broadcastDeadlineText(sent({ responseCount: 0 }))).toBe(OWNER_LINE);
    expect(broadcastDeadlineText(received())).toBe(RECIPIENT_LINE);
    expect(broadcastDeadlineText(received({ respondedByMe: true }))).toBe(RECIPIENT_LINE);
  });

  it("締め切った後（期限が過ぎました・締め切りました）と決まった後は出さない", () => {
    expect(broadcastDeadlineText(sent({ status: "expired" }))).toBeNull();
    expect(broadcastDeadlineText(sent({ status: "decided" }))).toBeNull();
    expect(broadcastDeadlineText(received({ status: "closed" }))).toBeNull();
    expect(broadcastDeadlineText(received({ status: "decided" }))).toBeNull();
  });
});

describe("募集の詳細の締め切り", () => {
  const detail = (b: Broadcast) => {
    window.history.replaceState(null, "", `/broadcasts/${ID}`);
    return mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/broadcasts": json({ items: [], nextCursor: null }),
      "/api/v1/meetups": json({ items: [], nextCursor: null }),
      [`/api/v1/broadcasts/${ID}`]: json(b),
    });
  };

  it("募集した人：「決めるなら … まで」と、過ぎたときのことを出す", async () => {
    detail(sent());
    renderApp();
    expect(await screen.findByText(OWNER_LINE, undefined, LOAD)).toBeVisible();
    expect(screen.getByText(OWNER_NOTE)).toBeVisible();
    expect(screen.getByRole("button", { name: "決める" })).toBeVisible();
  });

  it("宛先の人：「募集は … まで」だけを出す（人数も、募集した人向けの添え書きも出さない）", async () => {
    detail(received());
    renderApp();
    expect(await screen.findByText(RECIPIENT_LINE, undefined, LOAD)).toBeVisible();
    expect(screen.queryByText(OWNER_NOTE)).toBeNull();
    expect(screen.queryByText(/人が応じています/)).toBeNull();
  });

  it("宛先の人が締め切った後は、締め切りの日時を出さず、静かな「締め切りました」だけ", async () => {
    detail(received({ status: "closed" }));
    renderApp();
    const closed = await screen.findByText("締め切りました", undefined, LOAD);
    expect(closed.className).not.toMatch(/red|rose|danger|error/);
    expect(screen.queryByText(/まで$/)).toBeNull();
  });

  it("募集した人の期限が過ぎた募集・決まった募集には、締め切りを出さない", async () => {
    detail(sent({ status: "expired" }));
    const view = renderApp();
    expect(await screen.findByText("期限が過ぎました", undefined, LOAD)).toBeVisible();
    expect(screen.queryByText(/決めるなら/)).toBeNull();
    expect(screen.queryByText(OWNER_NOTE)).toBeNull();
    view.unmount();
  });
});

describe("募集のカードの締め切り", () => {
  const invitesTab = (search: string, mine: Broadcast[], others: Broadcast[]) => {
    window.history.replaceState(null, "", `/invites${search}`);
    return mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/me": json({ id: uuid(99), displayName: "ゆう", avatarUrl: null }),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/direct-invites": json({ items: [], nextCursor: null }),
      "/api/v1/broadcasts": (req) => json({ items: req.url.includes("box=sent") ? mine : others, nextCursor: null })(),
    });
  };

  it("自分の募集のカード：募集中は「決めるなら … まで」、期限が過ぎたものには出さない", async () => {
    invitesTab("?tab=broadcasts", [sent(), sent({ id: uuid(5), status: "expired" })], []);
    renderApp();
    const list = await screen.findByRole("list", { name: "自分の募集" }, LOAD);
    const [open, expired] = within(list).getAllByRole("link") as [HTMLElement, HTMLElement];
    expect(within(open).getByText(OWNER_LINE)).toBeVisible();
    expect(within(expired).getByText("期限が過ぎました")).toBeVisible();
    expect(within(expired).queryByText(/決めるなら/)).toBeNull();
  });

  it("受け取った募集のカード：募集中は「募集は … まで」、締め切ったものには出さない", async () => {
    invitesTab("", [], [received(), received({ id: uuid(6), owner: person(4, "まこ"), status: "closed" })]);
    renderApp();
    const waiting = await screen.findByRole("list", { name: "届いています" }, LOAD);
    expect(within(waiting).getByText(RECIPIENT_LINE)).toBeVisible();
    const rest = screen.getByRole("list", { name: "これまで" });
    expect(within(rest).getByText("締め切りました")).toBeVisible();
    expect(within(rest).queryByText(/まで$/)).toBeNull();
  });
});
