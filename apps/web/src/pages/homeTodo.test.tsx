import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { json, mockFetch, renderApp, tokenBody, waitForShellGone, type Route } from "../test/helpers";

// 「みんな」の上の行と、下のタブ「誘い」の点（docs/specs/T-99-home-todo.md）
// 時計は 2026-10-10T00:00:00Z（東京は土曜 09:00）

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const empty = json({ items: [], nextCursor: null });
const page = (items: unknown[]) => json({ items, nextCursor: null });
const person = (n: number, name: string) => ({ id: uuid(n), displayName: name, avatarUrl: null, withdrawn: false });

const invite = (n: number, over: Record<string, unknown> = {}) => ({
  id: uuid(100 + n),
  kind: "asobo",
  direction: "received",
  counterpart: person(1, "あき"),
  status: "pending",
  startsAt: "2026-10-10T10:00:00.000Z",
  endsAt: "2026-10-10T14:00:00.000Z",
  area: null,
  message: null,
  url: null,
  linkPreview: null,
  expiresAt: "2026-10-10T10:00:00.000Z",
  counterProposal: null,
  meetupId: null,
  createdAt: "2026-10-10T00:00:00.000Z",
  ...over,
});

const broadcast = (n: number, over: Record<string, unknown> = {}) => ({
  id: uuid(200 + n),
  direction: "sent",
  owner: person(9, "わたし"),
  status: "open",
  startsAt: "2026-10-11T10:00:00.000Z",
  endsAt: "2026-10-11T14:00:00.000Z",
  area: null,
  message: null,
  url: null,
  linkPreview: null,
  expiresAt: "2026-10-11T10:00:00.000Z",
  createdAt: "2026-10-10T00:00:00.000Z",
  recipients: [person(1, "あき"), person(2, "はる")],
  responseCount: 0,
  respondedByMe: null,
  meetupId: null,
  ...over,
});

const meetup = (n: number, over: Record<string, unknown> = {}) => ({
  id: uuid(300 + n),
  startsAt: "2026-10-10T10:00:00.000Z",
  endsAt: "2026-10-10T14:00:00.000Z",
  status: "confirmed",
  participants: [person(1, "あき")],
  area: null,
  message: null,
  url: null,
  linkPreview: null,
  directInviteId: null,
  broadcastId: null,
  createdAt: "2026-10-09T00:00:00.000Z",
  ...over,
});

type Lists = { received?: unknown[]; sent?: unknown[]; broadcasts?: unknown[]; meetups?: unknown[] };

/** box ごとに返す誘いの一覧 */
const byBox =
  (received: unknown[], sent: unknown[]): Route =>
  ({ url }) =>
    page(new URL(url, "http://x").searchParams.get("box") === "sent" ? sent : received)();

function open(path: string, lists: Lists = {}, over: Record<string, Route> = {}) {
  window.history.replaceState(null, "", path);
  return mockFetch({
    "/api/v1/auth/refresh": json(tokenBody()),
    "/api/v1/friends": page([
      { ...person(1, "あき"), sharesMyAvailability: true, friendsSince: "2026-10-07T00:00:00.000Z" },
      { ...person(2, "はる"), sharesMyAvailability: true, friendsSince: "2026-10-07T00:00:00.000Z" },
    ]),
    "/api/v1/friend-availabilities": empty,
    "/api/v1/friend-wishes": empty,
    "/api/v1/availabilities": empty,
    "/api/v1/link-invites": empty,
    "/api/v1/direct-invites": byBox(lists.received ?? [], lists.sent ?? []),
    "/api/v1/broadcasts": ({ url }) => page(new URL(url, "http://x").searchParams.get("box") === "sent" ? (lists.broadcasts ?? []) : [])(),
    "/api/v1/meetups": page(lists.meetups ?? []),
    ...over,
  });
}

const tabs = () => screen.getByRole("navigation", { name: "タブ" });
const todo = () => screen.findByRole("list", { name: "届いていること" });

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

describe("「みんな」の上の行（T-99）", () => {
  it("届いた誘いが1件：送り手と時間を出し、押すとその誘いへ。下のタブ「誘い」に点と読み上げ", async () => {
    open("/", { received: [invite(1), invite(2, { status: "confirmed" }), invite(3, { status: "expired" })] });
    renderApp();
    const list = await todo();
    const link = within(list).getByRole("link", { name: /あきさんから誘いが届いています/ });
    expect(link).toHaveAttribute("href", `/invites/${uuid(101)}`);
    expect(link).toHaveTextContent("19:00〜23:00");
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    const tab = within(tabs()).getByRole("link", { name: "誘い（届いています）" });
    expect(within(tab).getByTestId("tab-dot-誘い")).toBeInTheDocument();
  });

  it("届いた誘いが2件以上：件数の1行にして、誘いタブの「届いた」へ", async () => {
    open("/", { received: [invite(1), invite(2, { counterpart: person(2, "はる") })] });
    renderApp();
    const link = within(await todo()).getByRole("link", { name: /誘いが2件届いています/ });
    expect(link).toHaveAttribute("href", "/invites?tab=received");
  });

  it("送った誘いに別の時間が返っている：返した人と、返ってきた時間を出す", async () => {
    open("/", {
      sent: [
        invite(1, {
          direction: "sent",
          counterpart: person(2, "はる"),
          status: "counter_proposed",
          counterProposal: { startsAt: "2026-10-10T12:00:00.000Z", endsAt: "2026-10-10T13:00:00.000Z" },
        }),
        invite(2, { direction: "sent", status: "pending" }),
      ],
    });
    renderApp();
    const link = within(await todo()).getByRole("link", { name: /はるさんから別の時間が届いています/ });
    expect(link).toHaveAttribute("href", `/invites/${uuid(101)}`);
    expect(link).toHaveTextContent("21:00〜22:00");
    expect(within(tabs()).getByRole("link", { name: "誘い（届いています）" })).toBeInTheDocument();
  });

  it("自分の募集に応じた人がいる（受付中）：人数を出し、押すとその募集へ。応じた人がいない・決まった募集は出さない", async () => {
    open("/", {
      broadcasts: [broadcast(1, { responseCount: 2 }), broadcast(2), broadcast(3, { status: "decided", responseCount: 1 })],
    });
    renderApp();
    const list = await todo();
    const link = within(list).getByRole("link", { name: /募集に2人が応じています/ });
    expect(link).toHaveAttribute("href", `/broadcasts/${uuid(201)}`);
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
  });

  it("次の予定：一番早い1件を「今日」と時刻と相手で出す。点は付けない（下のタブにも付けない）", async () => {
    open("/", {
      meetups: [
        meetup(1, { participants: [person(1, "あき"), person(2, "はる"), person(3, "なつ")] }),
        meetup(2, { startsAt: "2026-10-12T10:00:00.000Z", endsAt: "2026-10-12T12:00:00.000Z" }),
      ],
    });
    renderApp();
    const list = await todo();
    const link = within(list).getByRole("link", { name: /次の予定/ });
    expect(link).toHaveAttribute("href", `/meetups/${uuid(301)}`);
    expect(link).toHaveTextContent("今日 19:00〜 あきさん・はるさん ほか1人");
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(within(tabs()).getByRole("link", { name: "誘い" })).toBeInTheDocument();
    expect(within(tabs()).queryByTestId("tab-dot-誘い")).toBeNull();
  });

  it("全部あるときは、届いた誘い・別の時間・募集・次の予定の順", async () => {
    open("/", {
      received: [invite(1)],
      sent: [invite(2, { direction: "sent", status: "counter_proposed", counterProposal: { startsAt: "2026-10-10T12:00:00.000Z", endsAt: "2026-10-10T13:00:00.000Z" } })],
      broadcasts: [broadcast(1, { responseCount: 1 })],
      meetups: [meetup(1, { startsAt: "2026-10-11T10:00:00.000Z", endsAt: "2026-10-11T12:00:00.000Z" })],
    });
    renderApp();
    const list = await todo();
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(4));
    const titles = within(list).getAllByRole("link").map((l) => l.textContent);
    expect(titles[0]).toContain("誘いが届いています");
    expect(titles[1]).toContain("別の時間が届いています");
    expect(titles[2]).toContain("募集に1人が応じています");
    expect(titles[3]).toContain("明日 19:00〜 あきさん");
  });

  it("何もないとき・読めないときは何も出さない（点も付けない）", async () => {
    open("/", {}, { "/api/v1/direct-invites": json({}, 500), "/api/v1/broadcasts": json({}, 500), "/api/v1/meetups": json({}, 500) });
    renderApp();
    await waitForShellGone();
    expect(await screen.findByRole("region", { name: "誰を誘う？" })).toBeVisible();
    expect(screen.queryByRole("list", { name: "届いていること" })).toBeNull();
    expect(within(tabs()).getByRole("link", { name: "誘い" })).toBeInTheDocument();
  });
});

describe("下のタブ「誘い」の点（T-99）", () => {
  it("ほかのタブ（自分のここ暇）でも、届いた誘いがあれば点を付ける", async () => {
    open("/availability", { received: [invite(1)] });
    renderApp();
    await waitForShellGone();
    expect(await within(tabs()).findByRole("link", { name: "誘い（届いています）" })).toBeInTheDocument();
  });

  it("誘いタブの切り替え「募集」に、応じた人がいるときだけ点を付ける", async () => {
    open("/invites?tab=received", { broadcasts: [broadcast(1, { responseCount: 1 })] });
    renderApp();
    const segments = await screen.findByRole("navigation", { name: "誘いの一覧" });
    expect(await within(segments).findByTestId("dot-broadcasts")).toBeInTheDocument();
    expect(within(segments).getByRole("link", { name: "募集（応じた人がいます）" })).toBeInTheDocument();
    expect(within(segments).queryByTestId("dot-received")).toBeNull();
    expect(within(tabs()).getByRole("link", { name: "誘い（届いています）" })).toBeInTheDocument();
  });
});

describe("友達が0人のとき（T-99）", () => {
  it("最後の友達を解除したあとも、届いた誘いと次の予定を出す", async () => {
    open("/", { received: [invite(1)], meetups: [meetup(1)] }, { "/api/v1/friends": empty, "/api/v1/invite-links": empty });
    renderApp();
    const list = await todo();
    expect(within(list).getByRole("link", { name: /あきさんから誘いが届いています/ })).toBeVisible();
    expect(within(list).getByRole("link", { name: /次の予定/ })).toBeVisible();
  });
});
