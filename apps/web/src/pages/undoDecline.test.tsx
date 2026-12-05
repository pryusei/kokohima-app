import { act, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { fakeTimersAt, json, mockFetch, passDeferredSend, renderApp, tokenBody, type Route } from "../test/helpers";
import { DEFERRED_SEND_MS } from "../ui/ResultBand";

// 「やっぱり難しい」「今回は難しい」「見送る」は、確認を出さず、結果の帯に「取り消す」を5秒出してから送る（docs/specs/T-106-undo-decline.md）
// 時計は 2026-10-10T00:00:00Z（東京は土曜 09:00）

const FRIEND_ID = "22222222-2222-4222-8222-222222222222";
const INVITE_ID = "55555555-5555-4555-8555-555555555555";
const MEETUP_ID = "66666666-6666-4666-8666-666666666666";
const NOW = "2026-10-10T00:00:00Z";
const friend = { id: FRIEND_ID, displayName: "あき", avatarUrl: null, withdrawn: false };
const empty = json({ items: [], nextCursor: null });
const meetup = (over: Record<string, unknown> = {}) => ({
  id: MEETUP_ID,
  startsAt: "2026-10-10T10:00:00.000Z",
  endsAt: "2026-10-10T14:00:00.000Z",
  status: "confirmed",
  participants: [friend],
  area: null,
  message: null,
  url: null,
  linkPreview: null,
  directInviteId: INVITE_ID,
  broadcastId: null,
  createdAt: "2026-10-10T00:00:00.000Z",
  ...over,
});
const invite = (over: Record<string, unknown> = {}) => ({
  id: INVITE_ID,
  kind: "asobo",
  direction: "received",
  counterpart: friend,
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

const base = {
  "/api/v1/auth/refresh": json(tokenBody()),
  "/api/v1/meetups": empty,
  "/api/v1/direct-invites": empty,
};

function openMeetup(cancel: Route | Route[]) {
  window.history.replaceState(null, "", `/meetups/${MEETUP_ID}`);
  return mockFetch({
    ...base,
    [`/api/v1/meetups/${MEETUP_ID}`]: json(meetup()),
    [`/api/v1/meetups/${MEETUP_ID}/cancel`]: cancel,
  });
}

const sent = <T extends { url: string }>(calls: T[], end: string) => calls.filter((c) => c.url.endsWith(end));
const band = () => screen.getByTestId("result-band");

beforeEach(() => {
  tokenStore.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("決まった予定の「やっぱり難しい」", () => {
  it("押したらすぐ「やっぱり難しくなりました」にし、帯に「取り消す」を出す。5秒たつまで送らず、5秒後に1回だけ送る", async () => {
    const user = fakeTimersAt(NOW);
    const { calls } = openMeetup(json(meetup({ status: "cancelled" })));
    renderApp();
    const sheet = await screen.findByRole("dialog", { name: "決まった予定" });
    await user.click(await within(sheet).findByRole("button", { name: "やっぱり難しい" }));
    expect(within(sheet).getByText("やっぱり難しくなりました")).toBeVisible();
    expect(within(sheet).queryByRole("button", { name: "やっぱり難しい" })).toBeNull();
    expect(band()).toHaveTextContent("やっぱり難しいにしました");
    expect(within(band()).getByRole("button", { name: "取り消す" })).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(DEFERRED_SEND_MS - 100));
    expect(sent(calls, "/cancel")).toHaveLength(0);
    await act(() => vi.advanceTimersByTimeAsync(100));
    await waitFor(() => expect(sent(calls, "/cancel")).toHaveLength(1));
    // 閉じる間際でも最後まで送る（keepalive）。押した時に作ったキーで送る
    const post = sent(calls, "/cancel")[0];
    expect(post?.init.keepalive).toBe(true);
    expect(new Headers(post?.init.headers).get("Idempotency-Key")).toMatch(/^[0-9a-f-]{36}$/);
    await act(() => vi.advanceTimersByTimeAsync(DEFERRED_SEND_MS * 3));
    expect(sent(calls, "/cancel")).toHaveLength(1);
  });

  it("帯の「取り消す」を押したら何も送らず、押す前の「決まった」に戻す", async () => {
    const user = fakeTimersAt(NOW);
    const { calls } = openMeetup(json(meetup({ status: "cancelled" })));
    renderApp();
    const sheet = await screen.findByRole("dialog", { name: "決まった予定" });
    await user.click(await within(sheet).findByRole("button", { name: "やっぱり難しい" }));
    await user.click(within(band()).getByRole("button", { name: "取り消す" }));
    expect(band()).toHaveTextContent("元に戻しました");
    expect(within(sheet).getByText("決まった")).toBeVisible();
    expect(within(sheet).getByRole("button", { name: "やっぱり難しい" })).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(DEFERRED_SEND_MS * 3));
    window.dispatchEvent(new Event("pagehide"));
    expect(sent(calls, "/cancel")).toHaveLength(0);
  });

  it("5秒の間に画面が隠れたら、待たずにその場で送る", async () => {
    const user = fakeTimersAt(NOW);
    const { calls } = openMeetup(json(meetup({ status: "cancelled" })));
    renderApp();
    const sheet = await screen.findByRole("dialog", { name: "決まった予定" });
    await user.click(await within(sheet).findByRole("button", { name: "やっぱり難しい" }));
    await act(async () => void window.dispatchEvent(new Event("pagehide")));
    await waitFor(() => expect(sent(calls, "/cancel")).toHaveLength(1));
  });

  it("5秒の間にシートを閉じたら（画面を離れたら）、待たずにその場で送る", async () => {
    const user = fakeTimersAt(NOW);
    const { calls } = mockFetch({
      ...base,
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/broadcasts": empty,
      "/api/v1/invite-links": empty,
      [`/api/v1/meetups/${MEETUP_ID}`]: json(meetup()),
      [`/api/v1/meetups/${MEETUP_ID}/cancel`]: json(meetup({ status: "cancelled" })),
    });
    window.history.replaceState(null, "", `/meetups/${MEETUP_ID}`);
    renderApp();
    const sheet = await screen.findByRole("dialog", { name: "決まった予定" });
    await user.click(await within(sheet).findByRole("button", { name: "やっぱり難しい" }));
    await user.click(within(sheet).getByRole("button", { name: "閉じる" }));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "決まった予定" })).toBeNull());
    await waitFor(() => expect(sent(calls, "/cancel")).toHaveLength(1));
  });

  it("送って失敗したら「決まった」に戻して静かな文言を出す。もう一度押すと、同じキーで送り直す", async () => {
    const user = fakeTimersAt(NOW);
    const { calls } = openMeetup([json({ code: "unavailable" }, 503), json(meetup({ status: "cancelled" }))]);
    renderApp();
    const sheet = await screen.findByRole("dialog", { name: "決まった予定" });
    await user.click(await within(sheet).findByRole("button", { name: "やっぱり難しい" }));
    await passDeferredSend();
    expect(await within(sheet).findByText("送れませんでした。もう一度お試しください")).toBeVisible();
    expect(within(sheet).getByText("決まった")).toBeVisible();
    await user.click(within(sheet).getByRole("button", { name: "やっぱり難しい" }));
    await passDeferredSend();
    await waitFor(() => expect(sent(calls, "/cancel")).toHaveLength(2));
    const [first, second] = sent(calls, "/cancel").map((c) => new Headers(c.init.headers).get("Idempotency-Key"));
    expect(second).toBe(first);
  });
});

describe("誘いの「今回は難しい」「見送る」", () => {
  const openInvite = (detail: unknown, endpoint: "responses" | "decide", result: unknown) => {
    window.history.replaceState(null, "", `/invites/${INVITE_ID}`);
    return mockFetch({
      ...base,
      [`/api/v1/direct-invites/${INVITE_ID}`]: json(detail),
      [`/api/v1/direct-invites/${INVITE_ID}/${endpoint}`]: json(result),
    });
  };

  it("「今回は難しい」：押したらすぐ断った見た目にし、帯の一文は「今回は難しいにしました」。5秒後に送る", async () => {
    const user = fakeTimersAt(NOW);
    const { calls } = openInvite(invite(), "responses", invite({ status: "declined" }));
    renderApp();
    const sheet = await screen.findByRole("dialog");
    await user.click(await within(sheet).findByRole("button", { name: "今回は難しい" }));
    expect(within(sheet).getByText("今回は難しいと返しました")).toBeVisible();
    expect(band()).toHaveTextContent("今回は難しいにしました");
    await act(() => vi.advanceTimersByTimeAsync(DEFERRED_SEND_MS - 100));
    expect(sent(calls, "/responses")).toHaveLength(0);
    await act(() => vi.advanceTimersByTimeAsync(100));
    await waitFor(() => expect(sent(calls, "/responses")).toHaveLength(1));
    expect(JSON.parse(String(sent(calls, "/responses")[0]?.init.body))).toEqual({ response: "decline" });
  });

  it("「今回は難しい」：帯の「取り消す」で送らず、「行く」などのボタンに戻す", async () => {
    const user = fakeTimersAt(NOW);
    const { calls } = openInvite(invite(), "responses", invite({ status: "declined" }));
    renderApp();
    const sheet = await screen.findByRole("dialog");
    await user.click(await within(sheet).findByRole("button", { name: "今回は難しい" }));
    await user.click(within(band()).getByRole("button", { name: "取り消す" }));
    expect(await within(sheet).findByRole("button", { name: "行く" })).toBeVisible();
    expect(within(sheet).getByText("届いています")).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(DEFERRED_SEND_MS * 3));
    expect(sent(calls, "/responses")).toHaveLength(0);
  });

  it("「行く」は待たずにすぐ送る（帯に「取り消す」を出さない）", async () => {
    const user = fakeTimersAt(NOW);
    const { calls } = openInvite(invite(), "responses", invite({ status: "confirmed", meetupId: MEETUP_ID }));
    renderApp();
    const sheet = await screen.findByRole("dialog");
    await user.click(await within(sheet).findByRole("button", { name: "行く" }));
    await waitFor(() => expect(sent(calls, "/responses")).toHaveLength(1));
    expect(screen.queryByRole("button", { name: "取り消す" })).toBeNull();
  });

  it("「見送る」：押したらすぐ「見送りました」にし、帯の一文は「見送りにしました」。5秒後に送り、取り消すと送らない", async () => {
    const countered = invite({
      direction: "sent",
      status: "counter_proposed",
      counterProposal: { startsAt: "2026-10-10T11:00:00.000Z", endsAt: "2026-10-10T14:00:00.000Z" },
    });
    const user = fakeTimersAt(NOW);
    const { calls } = openInvite(countered, "decide", { ...countered, status: "skipped" });
    renderApp();
    const sheet = await screen.findByRole("dialog");
    await user.click(await within(sheet).findByRole("button", { name: "見送る" }));
    expect(within(sheet).getByText("見送りました")).toBeVisible();
    expect(band()).toHaveTextContent("見送りにしました");
    await user.click(within(band()).getByRole("button", { name: "取り消す" }));
    expect(await within(sheet).findByRole("button", { name: "見送る" })).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(DEFERRED_SEND_MS * 3));
    expect(sent(calls, "/decide")).toHaveLength(0);

    await user.click(within(sheet).getByRole("button", { name: "見送る" }));
    await passDeferredSend();
    await waitFor(() => expect(sent(calls, "/decide")).toHaveLength(1));
    expect(JSON.parse(String(sent(calls, "/decide")[0]?.init.body))).toEqual({ decision: "skip" });
  });
});
