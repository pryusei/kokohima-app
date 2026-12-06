import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DirectInvite } from "@kokohima/shared";
import { tokenStore } from "../auth/tokenStore";
import { markMeetMomentSeen } from "../invitations/meetMomentSeen";
import { DECLINE_THANKS, EXPIRED_NO_REPLY, endedNextStep, liveInviteForSlot } from "../invitations/nextStep";
import { json, mockFetch, renderApp, tokenBody, type Route } from "../test/helpers";

// 終わった誘い・空の一覧を行き止まりにしない（docs/specs/T-112-no-dead-ends.md）。時計は 2026-10-10T00:00:00Z（東京は土曜 09:00）

const FRIEND_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_ID = "33333333-3333-4333-8333-333333333333";
const INVITE_ID = "55555555-5555-4555-8555-555555555555";
const MEETUP_ID = "66666666-6666-4666-8666-666666666666";
const profile = { id: FRIEND_ID, displayName: "あき", avatarUrl: null, withdrawn: false };
const friendRow = (id: string, displayName: string) => ({
  id,
  displayName,
  avatarUrl: null,
  sharesMyAvailability: true,
  friendsSince: "2026-10-07T00:00:00.000Z",
});
const empty = json({ items: [], nextCursor: null });
const friendsOk = json({ items: [friendRow(FRIEND_ID, "あき")], nextCursor: null });
const problem = (status: number) => json({ type: "about:blank", title: "x", status, code: "internal", requestId: "r" }, status);

const invite = (over: Partial<DirectInvite> = {}): DirectInvite => ({
  id: INVITE_ID,
  kind: "asobo",
  direction: "sent",
  counterpart: profile,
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

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-10T00:00:00Z"));
  tokenStore.clear();
  window.localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

/** 色の名前（赤・警告）を使っていない */
const expectQuiet = (el: HTMLElement) => expect(el.outerHTML).not.toMatch(/red|rose|danger|error|warn/);

describe("表示の関数", () => {
  it("endedNextStep：送った誘いが終わったときだけ。断りには一文だけ、期限切れ・見送り・やっぱり難しいには「別の日で誘う」", () => {
    const of = (status: DirectInvite["status"], direction: "sent" | "received" = "sent", counterProposal: DirectInvite["counterProposal"] = null) =>
      endedNextStep({ status, direction, counterProposal });
    expect(of("declined")).toEqual({ line: DECLINE_THANKS, inviteAgain: false });
    expect(of("expired")).toEqual({ line: EXPIRED_NO_REPLY, inviteAgain: true });
    // 返ってきた別の時間を決めないまま過ぎたものは、返事がなかったのではないので一文を出さない
    expect(of("expired", "sent", { startsAt: "2026-10-10T11:00:00.000Z", endsAt: "2026-10-10T13:00:00.000Z" })).toEqual({
      line: null,
      inviteAgain: true,
    });
    expect(of("skipped")).toEqual({ line: null, inviteAgain: true });
    expect(of("cancelled")).toEqual({ line: null, inviteAgain: true });
    for (const status of ["pending", "counter_proposed", "confirmed"] as const) expect(of(status)).toBeNull();
    // 受け取った誘いには出さない
    for (const status of ["declined", "expired", "skipped", "cancelled"] as const) expect(of(status, "received")).toBeNull();
  });

  it("liveInviteForSlot：同じ友達への、枠と重なる返事待ち・別の時間が返っている送った誘いだけ", () => {
    const slot = { friend: { id: FRIEND_ID }, startsAt: "2026-10-10T10:00:00.000Z", endsAt: "2026-10-10T14:00:00.000Z" };
    const pending = invite({ id: "a", startsAt: "2026-10-10T11:00:00.000Z", endsAt: "2026-10-10T12:00:00.000Z" });
    expect(liveInviteForSlot(slot, [pending])?.id).toBe("a");
    expect(liveInviteForSlot(slot, [invite({ status: "counter_proposed" })])?.id).toBe(INVITE_ID);
    // 終わった・決まった誘い、ほかの友達、受け取った誘い、重ならない時間（ちょうど接するだけを含む）は数えない
    for (const status of ["declined", "expired", "skipped", "cancelled", "confirmed"] as const) {
      expect(liveInviteForSlot(slot, [invite({ status })])).toBeNull();
    }
    expect(liveInviteForSlot(slot, [invite({ counterpart: { ...profile, id: OTHER_ID } })])).toBeNull();
    expect(liveInviteForSlot(slot, [invite({ direction: "received" })])).toBeNull();
    expect(liveInviteForSlot(slot, [invite({ startsAt: "2026-10-10T14:00:00.000Z", endsAt: "2026-10-10T16:00:00.000Z" })])).toBeNull();
    // 複数あれば一覧の先
    expect(liveInviteForSlot(slot, [pending, invite()])?.id).toBe("a");
  });
});

describe("1. 送った誘いが終わったあとの詳細", () => {
  const openDetail = (body: DirectInvite, over: Record<string, Route | Route[]> = {}) => {
    window.history.replaceState(null, "", `/invites/${INVITE_ID}`);
    return mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      [`/api/v1/direct-invites/${INVITE_ID}`]: json(body),
      "/api/v1/direct-invites": empty,
      "/api/v1/meetups": empty,
      "/api/v1/friends": friendsOk,
      ...over,
    });
  };
  const sheet = () => screen.findByRole("dialog", { name: "あきさんへの誘い" });
  const AGAIN = "別の日であきさんを誘う";

  it("期限切れ：静かな一文と「別の日であきさんを誘う」。押すと、あきを入れた誘いの作成へ", async () => {
    openDetail(invite({ status: "expired" }), { "/api/v1/me/presets": empty });
    renderApp();
    const s = await sheet();
    expect(within(s).getByText("期限が過ぎました")).toHaveAttribute("data-tone", "quiet");
    const line = within(s).getByText(EXPIRED_NO_REPLY);
    expect(line).toHaveClass("text-ink-muted");
    const again = await within(s).findByRole("link", { name: AGAIN });
    expect(again).toHaveAttribute("href", `/invites/new?friend=${FRIEND_ID}`);
    expectQuiet(again);
    expectQuiet(line);
    await userEvent.click(again);
    expect(window.location.pathname).toBe("/invites/new");
    expect(window.location.search).toBe(`?friend=${FRIEND_ID}`);
  });

  it.each([
    ["見送り", "skipped" as const],
    ["やっぱり難しい", "cancelled" as const],
  ])("%s：一文は出さず「別の日であきさんを誘う」", async (_name, status) => {
    openDetail(invite({ status, meetupId: status === "cancelled" ? MEETUP_ID : null }));
    renderApp();
    const s = await sheet();
    expect(await within(s).findByRole("link", { name: AGAIN })).toBeVisible();
    expect(within(s).queryByText(EXPIRED_NO_REPLY)).toBeNull();
    expect(within(s).queryByText(DECLINE_THANKS)).toBeNull();
  });

  it("別の時間を決めないまま過ぎた期限切れ：「返事がないまま」の一文は出さず、「別の日で誘う」だけ", async () => {
    openDetail(invite({ status: "expired", counterProposal: { startsAt: "2026-10-10T11:00:00.000Z", endsAt: "2026-10-10T13:00:00.000Z" } }));
    renderApp();
    const s = await sheet();
    expect(await within(s).findByRole("link", { name: AGAIN })).toBeVisible();
    expect(within(s).queryByText(EXPIRED_NO_REPLY)).toBeNull();
  });

  it("今回は難しい：#190 の一文だけを静かに添え、「別の日で誘う」は出さない（友達の一覧も読まない）", async () => {
    const { calls } = openDetail(invite({ status: "declined" }));
    renderApp();
    const s = await sheet();
    expect(within(s).getByText("今回は難しいみたい")).toHaveAttribute("data-tone", "quiet");
    const line = within(s).getByText(DECLINE_THANKS);
    expect(line).toHaveClass("text-ink-muted");
    expectQuiet(line);
    expect(within(s).queryByRole("link", { name: AGAIN })).toBeNull();
    expect(calls.some((c) => c.url.startsWith("/api/v1/friends"))).toBe(false);
  });

  it("今は友達でない相手・友達の一覧を読めないときは「別の日で誘う」を出さない（一文は出す）", async () => {
    openDetail(invite({ status: "expired" }), { "/api/v1/friends": json({ items: [friendRow(OTHER_ID, "はる")], nextCursor: null }) });
    const first = renderApp();
    const s = await sheet();
    expect(within(s).getByText(EXPIRED_NO_REPLY)).toBeVisible();
    await waitFor(() => expect(within(s).queryByRole("link", { name: AGAIN })).toBeNull());
    first.unmount();

    openDetail(invite({ status: "expired" }), { "/api/v1/friends": problem(500) });
    renderApp();
    const t = await sheet();
    expect(within(t).getByText(EXPIRED_NO_REPLY)).toBeVisible();
    await waitFor(() => expect(within(t).queryByRole("link", { name: AGAIN })).toBeNull());
  });

  it("退会した相手には「別の日で誘う」を出さず、友達の一覧も読まない", async () => {
    const { calls } = openDetail(invite({ status: "cancelled", counterpart: { ...profile, displayName: null, withdrawn: true } }));
    renderApp();
    const s = await screen.findByRole("dialog", { name: /への誘い/ });
    await within(s).findByText("やっぱり難しくなりました");
    expect(within(s).queryByRole("link", { name: /別の日で/ })).toBeNull();
    expect(calls.some((c) => c.url.startsWith("/api/v1/friends"))).toBe(false);
  });

  it("受け取った誘いが終わっても出さない", async () => {
    openDetail(invite({ direction: "received", status: "expired" }));
    renderApp();
    const s = await screen.findByRole("dialog", { name: "あきさんからの誘い" });
    await within(s).findByText("期限が過ぎました");
    expect(within(s).queryByText(EXPIRED_NO_REPLY)).toBeNull();
    expect(within(s).queryByRole("link", { name: /別の日で/ })).toBeNull();
  });

  it("返事待ちの送った誘いには出さない", async () => {
    openDetail(invite({ status: "pending" }));
    renderApp();
    const s = await sheet();
    await within(s).findByText("返事待ち");
    expect(within(s).queryByRole("link", { name: /別の日で/ })).toBeNull();
    expect(within(s).queryByText(DECLINE_THANKS)).toBeNull();
  });
});

describe("2. 誘いタブの空の一覧", () => {
  const openTab = (tab: string) => {
    window.history.replaceState(null, "", `/invites?tab=${tab}`);
    return mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/direct-invites": empty,
      "/api/v1/broadcasts": empty,
      "/api/v1/meetups": empty,
      "/api/v1/link-invites": empty,
      "/api/v1/friends": friendsOk,
      "/api/v1/friend-availabilities": empty,
      "/api/v1/friend-wishes": empty,
      "/api/v1/availabilities": empty,
    });
  };

  it.each([
    ["届いた", "received", "まだ誘いは届いていません"],
    ["送った", "sent", "まだ誘っていません"],
    ["決まった", "meetups", "これからの決まった予定はありません"],
  ])("%s：空の状態の下に「みんなのここ暇を見る ›」。押すと「みんな」へ", async (_name, tab, title) => {
    openTab(tab);
    renderApp();
    await screen.findByText(title);
    const link = screen.getByRole("link", { name: "みんなのここ暇を見る" });
    expect(link).toHaveAttribute("href", "/");
    expect(link).toHaveTextContent("みんなのここ暇を見る ›");
    await userEvent.click(link);
    expect(window.location.pathname).toBe("/");
    expect(await screen.findByRole("heading", { name: "みんな", level: 1 })).toBeVisible();
  });

  it("一覧があるときは出さない", async () => {
    window.history.replaceState(null, "", "/invites?tab=sent");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/direct-invites": json({ items: [invite()], nextCursor: null }),
      "/api/v1/link-invites": empty,
    });
    renderApp();
    await screen.findByRole("list", { name: "送った誘い" });
    expect(screen.queryByRole("link", { name: "みんなのここ暇を見る" })).toBeNull();
  });
});

describe("3. 「みんな」の誘った枠", () => {
  const slot = (id: string, displayName: string) => ({
    friend: { id, displayName, avatarUrl: null },
    startsAt: "2026-10-10T10:00:00.000Z",
    endsAt: "2026-10-10T14:00:00.000Z",
    label: "night",
    overlapsMine: false,
  });
  const openEveryone = (sent: Route) => {
    window.history.replaceState(null, "", "/");
    return mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/friends": json({ items: [friendRow(FRIEND_ID, "あき"), friendRow(OTHER_ID, "はる")], nextCursor: null }),
      "/api/v1/friend-availabilities": json({ items: [slot(FRIEND_ID, "あき"), slot(OTHER_ID, "はる")], nextCursor: null }),
      "/api/v1/friend-wishes": empty,
      "/api/v1/availabilities": empty,
      "/api/v1/direct-invites": sent,
    });
  };
  const rowOf = (name: string) => screen.getByRole("link", { name }).closest("li") as HTMLElement;

  it("返事待ちの誘いがある枠は「誘っています ›」でその誘いの詳細へ。ほかの友達の枠は「この時間に誘う」のまま", async () => {
    const { calls } = openEveryone(json({ items: [invite({ startsAt: "2026-10-10T11:00:00.000Z", endsAt: "2026-10-10T13:00:00.000Z" })], nextCursor: null }));
    renderApp();
    const invited = await screen.findByRole("link", { name: "誘っています" });
    expect(invited).toHaveAttribute("href", `/invites/${INVITE_ID}`);
    expect(invited).toHaveTextContent("誘っています ›");
    expectQuiet(invited);
    expect(within(rowOf("あき")).queryByRole("link", { name: "この時間に誘う" })).toBeNull();
    expect(within(rowOf("はる")).getByRole("link", { name: "この時間に誘う" })).toBeVisible();
    expect(within(rowOf("はる")).queryByRole("link", { name: "誘っています" })).toBeNull();
    // 読むのは自分の送った誘いの一覧（誘いタブと同じ）だけ。新しい API は呼ばない（届いた誘いは上の T-99 の行が読む）
    expect([...new Set(calls.filter((c) => c.url.startsWith("/api/v1/direct-invites")).map((c) => c.url))].sort()).toEqual([
      "/api/v1/direct-invites?box=received&limit=50",
      "/api/v1/direct-invites?box=sent&limit=50",
    ]);
    await userEvent.click(invited);
    expect(window.location.pathname).toBe(`/invites/${INVITE_ID}`);
  });

  it("終わった誘いだけなら「この時間に誘う」のまま", async () => {
    openEveryone(json({ items: [invite({ status: "declined" })], nextCursor: null }));
    renderApp();
    await screen.findAllByRole("link", { name: "この時間に誘う" });
    await waitFor(() => expect(screen.getAllByRole("link", { name: "この時間に誘う" })).toHaveLength(2));
    expect(screen.queryByRole("link", { name: "誘っています" })).toBeNull();
  });

  it("送った誘いを読めないときは「この時間に誘う」のまま", async () => {
    openEveryone(problem(500));
    renderApp();
    await screen.findAllByRole("link", { name: "この時間に誘う" });
    await waitFor(() => expect(screen.getAllByRole("link", { name: "この時間に誘う" })).toHaveLength(2));
    expect(screen.queryByRole("link", { name: "誘っています" })).toBeNull();
  });
});

describe("4. 取り消された予定", () => {
  const meetup = (over: Record<string, unknown> = {}) => ({
    id: MEETUP_ID,
    startsAt: "2026-10-11T10:00:00.000Z",
    endsAt: "2026-10-11T14:00:00.000Z",
    status: "cancelled",
    participants: [profile],
    area: null,
    message: null,
    url: null,
    linkPreview: null,
    directInviteId: INVITE_ID,
    broadcastId: null,
    createdAt: "2026-10-10T00:00:00.000Z",
    ...over,
  });
  const openMeetup = (body: ReturnType<typeof meetup>) => {
    markMeetMomentSeen(MEETUP_ID);
    window.history.replaceState(null, "", `/meetups/${MEETUP_ID}`);
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      [`/api/v1/meetups/${MEETUP_ID}`]: json(body),
      "/api/v1/meetups": empty,
      "/api/v1/direct-invites": empty,
    });
  };
  const NOTE = "カレンダーに入れていたら、消してください";

  it("まだ終わっていない取り消された予定に、静かな一文を出す（「カレンダーに追加」は出さない）", async () => {
    openMeetup(meetup());
    renderApp();
    const note = await screen.findByText(NOTE);
    expect(note).toHaveClass("text-ink-muted");
    expectQuiet(note);
    expect(screen.queryByRole("button", { name: "カレンダーに追加" })).toBeNull();
  });

  it("成立中の予定と、終わった取り消された予定には出さない", async () => {
    openMeetup(meetup({ status: "confirmed" }));
    const first = renderApp();
    expect(await screen.findByRole("button", { name: "カレンダーに追加" })).toBeVisible();
    expect(screen.queryByText(NOTE)).toBeNull();
    first.unmount();

    openMeetup(meetup({ startsAt: "2026-10-09T10:00:00.000Z", endsAt: "2026-10-09T14:00:00.000Z" }));
    renderApp();
    await screen.findByText("やっぱり難しくなりました");
    expect(screen.queryByText(NOTE)).toBeNull();
  });
});
