import { QueryClient } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keys } from "../api/keys";
import { tokenStore } from "../auth/tokenStore";
import { json, mockFetch, renderApp, tokenBody, type Route } from "../test/helpers";
import { useFocusAfterAction } from "./focus";
import { DEFERRED_SEND_MS } from "./ResultBand";

// 押したボタンが消えたときのフォーカス（docs/specs/T-47-a11y.md「5.」の表）を、実際の画面で確かめる。
// 押したときに1回だけ予約し、そのあとの描き直し（読み直し・30秒ごとの時刻）ではフォーカスを奪わない

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const FRIEND_ID = uuid(2);
const INVITE_ID = uuid(3);
const BROADCAST_ID = uuid(4);
const FREE_NOW_ID = uuid(100);
const SLOT_ID = uuid(5);
const SLOT_ID2 = uuid(6);
const RULE_ID = uuid(7);
const RULE_ID2 = uuid(8);

const empty = json({ items: [], nextCursor: null });
const noContent: Route = () => new Response(null, { status: 204 });
const serverError = json({ type: "about:blank", title: "Internal Server Error", status: 500 }, 500);
const friend = { id: FRIEND_ID, displayName: "あき", avatarUrl: null, sharesMyAvailability: true, friendsSince: "2026-10-07T00:00:00.000Z" };
const counterpart = { id: FRIEND_ID, displayName: "あき", avatarUrl: null, withdrawn: false };

const invite = (over: Record<string, unknown> = {}) => ({
  id: INVITE_ID,
  kind: "asobo",
  direction: "received",
  status: "pending",
  counterpart,
  startsAt: "2026-10-10T10:00:00.000Z",
  endsAt: "2026-10-10T14:00:00.000Z",
  area: null,
  message: null,
  url: null,
  linkPreview: null,
  expiresAt: "2026-10-10T09:00:00.000Z",
  counterProposal: null,
  meetupId: null,
  createdAt: "2026-10-07T00:00:00.000Z",
  ...over,
});

const broadcast = (over: Record<string, unknown> = {}) => ({
  id: BROADCAST_ID,
  direction: "sent",
  owner: counterpart,
  status: "open",
  startsAt: "2026-10-10T10:00:00.000Z",
  endsAt: "2026-10-10T14:00:00.000Z",
  area: null,
  message: null,
  url: null,
  linkPreview: null,
  expiresAt: "2026-10-10T10:00:00.000Z",
  createdAt: "2026-10-10T00:00:00.000Z",
  recipients: [counterpart],
  responseCount: 0,
  respondedByMe: null,
  meetupId: null,
  ...over,
});
const receivedBroadcast = (over: Record<string, unknown> = {}) =>
  broadcast({ direction: "received", recipients: null, responseCount: null, respondedByMe: false, ...over });

const rule = (id: string, weekday: number, exceptions: string[] = []) => ({
  id,
  weekday,
  start: "11:00",
  end: "15:00",
  label: "day",
  timezone: "Asia/Tokyo",
  exceptions,
  createdAt: "2026-10-01T00:00:00.000Z",
});

const base = {
  "/api/v1/auth/refresh": json(tokenBody()),
  "/api/v1/notifications/unread-count": json({ count: 0 }),
  "/api/v1/friend-availabilities": empty,
  "/api/v1/friend-wishes": empty,
  "/api/v1/availabilities": empty,
  "/api/v1/recurrence-rules": empty,
  "/api/v1/me/presets": json({ day: { start: "11:00", end: "15:00", label: "day" }, evening: { start: "16:00", end: "19:00", label: "evening" }, night: { start: "19:00", end: "23:00", label: "night" } }),
  "/api/v1/calendar/connections": json({ google: { status: "none", connectedAt: null } }),
  "/api/v1/wishes": empty,
  "/api/v1/wish-suggestions/quota": json({ limit: 0, remaining: 0 }),
  "/api/v1/direct-invites": empty,
  "/api/v1/friends": json({ items: [friend], nextCursor: null }),
  "/api/v1/invite-links": empty,
  "/api/v1/notifications": empty,
};

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

/** フォーカスを body に落とす（余白をタップした、など） */
const dropFocus = () => {
  (document.activeElement as HTMLElement | null)?.blur();
  expect(document.activeElement).toBe(document.body);
};

/** setTimeout・setInterval も偽にする（5秒・30秒の振る舞いを実時間を待たずに確かめる）。実時間でも少しずつ進める */
const fakeAllTimers = (at: string) => {
  vi.useRealTimers();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date(at));
  return userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
};
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

/** 今ひまが灯っている「みんな」。やめると消え、元に戻すと作り直す（restore を渡すと、元に戻すの応答をそれにする）。時計は東京の土曜 15:20 */
const freeNowItem = { source: "manual", id: FREE_NOW_ID, date: null, startsAt: "2026-10-10T06:30:00.000Z", endsAt: "2026-10-10T09:30:00.000Z", label: null, freeNow: true };
const freeNowTab = ({ restore, at = "2026-10-10T06:20:00Z", item = freeNowItem }: { restore?: Route; at?: string; item?: typeof freeNowItem } = {}) => {
  const user = fakeAllTimers(at);
  window.history.replaceState(null, "", "/");
  let list: unknown[] = [item];
  mockFetch({
    ...base,
    "/api/v1/availabilities": (req) => {
      if (req.init.method !== "POST") return json({ items: list, nextCursor: null })();
      if (restore) return restore(req);
      list = [item];
      return json(item, 201)();
    },
    [`/api/v1/availabilities/${FREE_NOW_ID}`]: () => {
      list = [];
      return new Response(null, { status: 204 });
    },
  });
  renderApp();
  return user;
};
const freeNowCard = () => screen.findByRole("region", { name: "今ひま" });
const lampButton = () => screen.getByRole("button", { name: /今から3時間ひま/ });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-10T00:00:00Z"));
  tokenStore.clear();
  window.history.replaceState(null, "", "/");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useFocusAfterAction", () => {
  /** 「消す」を押すと、shown が false になって消える。tick で関係のない描き直しをする */
  function Card({ removeOnClick = true }: { removeOnClick?: boolean }) {
    const [shown, setShown] = useState(true);
    const [, setTick] = useState(0);
    const arm = useFocusAfterAction(() => document.getElementById("target"));
    return (
      <div>
        <h2 id="target" tabIndex={-1}>
          見出し
        </h2>
        <button type="button" onClick={() => setTick((t) => t + 1)}>
          描き直す
        </button>
        <button type="button">ほか</button>
        {shown && (
          <button
            type="button"
            onClick={(e) => {
              arm(e.currentTarget);
              if (removeOnClick) setShown(false);
              else setTick((t) => t + 1);
            }}
          >
            消す
          </button>
        )}
        {!removeOnClick && (
          <button type="button" onClick={() => setShown(false)}>
            あとで消す
          </button>
        )}
      </div>
    );
  }
  const rerender = () => act(() => screen.getByRole("button", { name: "描き直す" }).click());

  it("押したボタンが消えてフォーカスが外れたら、1回だけ移す。そのあとの描き直しでは動かさない", async () => {
    render(<Card />);
    await userEvent.click(screen.getByRole("button", { name: "消す" }));
    expect(screen.getByRole("heading")).toHaveFocus();
    dropFocus();
    rerender();
    expect(document.activeElement).toBe(document.body);
  });

  it("予約のない描き直しでは、フォーカスが body でも動かさない", () => {
    render(<Card />);
    rerender();
    expect(document.activeElement).toBe(document.body);
  });

  it("ボタンが消える前にフォーカスをほかへ移したら、予約を捨てる", async () => {
    render(<Card removeOnClick={false} />);
    await userEvent.click(screen.getByRole("button", { name: "消す" }));
    screen.getByRole("button", { name: "ほか" }).focus();
    rerender();
    dropFocus();
    act(() => screen.getByRole("button", { name: "あとで消す" }).click());
    expect(screen.queryByRole("button", { name: "消す" })).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it("押したボタンが残っている間は、フォーカスが body でも移さず、消えたときに移す（押してもフォーカスが入らないブラウザ）", async () => {
    render(<Card removeOnClick={false} />);
    act(() => screen.getByRole("button", { name: "消す" }).click());
    expect(document.activeElement).toBe(document.body);
    rerender();
    expect(document.activeElement).toBe(document.body);
    act(() => screen.getByRole("button", { name: "あとで消す" }).click());
    expect(screen.getByRole("heading")).toHaveFocus();
  });
});

describe("予約を使ったあとの描き直しでは、フォーカスを動かさない（回帰）", () => {
  it("友達タブ：招待リンクを無効にして見出しへ移ったあと、フォーカスを body に落とし、一覧を読み直しても見出しへ引き戻さない", async () => {
    window.history.replaceState(null, "", "/friends");
    const link = (id: string, uses = 0) => ({ id, expiresAt: "2026-10-17T00:00:00.000Z", uses, maxUses: 5, createdAt: "2026-10-10T00:00:00.000Z" });
    const A = uuid(55);
    const B = uuid(66);
    mockFetch({
      ...base,
      "/api/v1/invite-links": [
        json({ items: [link(A), link(B)], nextCursor: null }),
        json({ items: [link(B)], nextCursor: null }),
        json({ items: [link(B, 1)], nextCursor: null }),
      ],
      [`/api/v1/invite-links/${A}/revoke`]: noContent,
    });
    const queryClient = client();
    renderApp(queryClient);
    const [first] = await screen.findAllByRole("button", { name: "無効にする" });
    await userEvent.click(first!);
    const heading = screen.getByRole("heading", { name: "有効な招待リンク", level: 2 });
    await waitFor(() => expect(heading).toHaveFocus());
    await waitFor(() => expect(screen.getAllByRole("button", { name: "無効にする" })).toHaveLength(1));
    dropFocus();
    await act(() => queryClient.invalidateQueries({ queryKey: keys.inviteLinks.list() }));
    // 行の書き方は T-62「U-17」（あと◯人使える）
    expect(await screen.findByText("あと4人使える")).toBeVisible();
    expect(document.activeElement).toBe(document.body);
  });

  it("誘いの詳細：返事のあと見出しへ移ったあと、フォーカスを body に落とし、誘いを読み直しても見出しへ引き戻さない", async () => {
    window.history.replaceState(null, "", `/invites/${INVITE_ID}`);
    mockFetch({
      ...base,
      [`/api/v1/direct-invites/${INVITE_ID}`]: [json(invite()), json(invite({ status: "declined" })), json(invite({ status: "declined", message: "またね" }))],
      [`/api/v1/direct-invites/${INVITE_ID}/responses`]: json(invite({ status: "declined" })),
    });
    const user = fakeAllTimers("2026-10-10T00:00:00Z");
    const queryClient = client();
    renderApp(queryClient);
    const sheet = await screen.findByRole("dialog");
    await user.click(await within(sheet).findByRole("button", { name: "今回は難しい" }));
    const heading = within(sheet).getByRole("heading", { name: "あき", level: 2 });
    await waitFor(() => expect(heading).toHaveFocus());
    // 「今回は難しい」は5秒待ってから送る（docs/specs/T-106-undo-decline.md）。送って読み直したあとも見出しのまま
    await advance(DEFERRED_SEND_MS);
    await waitFor(() => expect(within(sheet).getByText("今回は難しいと返しました")).toBeVisible());
    dropFocus();
    await act(() => queryClient.invalidateQueries({ queryKey: keys.invites.detail(INVITE_ID) }));
    expect(await within(sheet).findByText("またね")).toBeVisible();
    expect(document.activeElement).toBe(document.body);
  });

  it("募集の詳細：決めたあと見出しへ移ったあと、フォーカスを body に落とし、募集を読み直しても見出しへ引き戻さない", async () => {
    window.history.replaceState(null, "", `/broadcasts/${BROADCAST_ID}`);
    const decided = broadcast({ status: "decided", responseCount: 1 });
    mockFetch({
      ...base,
      [`/api/v1/broadcasts/${BROADCAST_ID}`]: [json(broadcast({ responseCount: 1 })), json(decided), json({ ...decided, message: "またね" })],
      [`/api/v1/broadcasts/${BROADCAST_ID}/decide`]: json(decided),
    });
    const queryClient = client();
    renderApp(queryClient);
    const sheet = await screen.findByRole("dialog");
    await userEvent.click(await within(sheet).findByRole("button", { name: "決める" }));
    const heading = within(sheet).getByRole("heading", { name: "暇な人いる？", level: 2 });
    await waitFor(() => expect(heading).toHaveFocus());
    dropFocus();
    await act(() => queryClient.invalidateQueries({ queryKey: keys.broadcasts.detail(BROADCAST_ID) }));
    expect(await within(sheet).findByText("またね")).toBeVisible();
    expect(document.activeElement).toBe(document.body);
  });

  it("今ひま：「やめる」「元に戻す」のあと、フォーカスを body に落とすと、30秒ごとの描き直しでも「やめる」へ移さない", async () => {
    const user = freeNowTab();
    await user.click(await within(await freeNowCard()).findByRole("button", { name: "やめる" }));
    const undo = await screen.findByRole("button", { name: "元に戻す" });
    await waitFor(() => expect(undo).toHaveFocus());
    await waitFor(() => expect(undo).not.toHaveAttribute("aria-disabled"));
    await user.click(undo);
    await waitFor(() => expect(screen.getByRole("button", { name: "やめる" })).toHaveFocus());
    dropFocus();
    await advance(30_000);
    await advance(30_000);
    expect(screen.getByRole("button", { name: "やめる" })).not.toHaveFocus();
    expect(document.activeElement).toBe(document.body);
  });
});

describe("今ひま", () => {
  it("「やめる」→「元に戻す」→「やめる」：やめたら出てきた「元に戻す」へ、戻したら灯った「やめる」へ移る", async () => {
    const user = freeNowTab();
    await user.click(await within(await freeNowCard()).findByRole("button", { name: "やめる" }));
    const undo = await screen.findByRole("button", { name: "元に戻す" });
    await waitFor(() => expect(undo).toHaveFocus());
    await waitFor(() => expect(undo).not.toHaveAttribute("aria-disabled"));
    await user.click(undo);
    const stop = await screen.findByRole("button", { name: "やめる" });
    await waitFor(() => expect(stop).toHaveFocus());
    await user.click(stop);
    await waitFor(() => expect(screen.getByRole("button", { name: "元に戻す" })).toHaveFocus());
  });

  it("「元に戻す」が数秒で消えたら、今ひまのボタンへ移る", async () => {
    const user = freeNowTab();
    await user.click(await within(await freeNowCard()).findByRole("button", { name: "やめる" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "元に戻す" })).toHaveFocus());
    await advance(6_000);
    expect(screen.queryByRole("button", { name: "元に戻す" })).toBeNull();
    await waitFor(() => expect(lampButton()).toHaveFocus());
  });

  it("元に戻せなかったら、今ひまのボタンへ移る", async () => {
    const user = freeNowTab({ restore: serverError });
    await user.click(await within(await freeNowCard()).findByRole("button", { name: "やめる" }));
    const undo = await screen.findByRole("button", { name: "元に戻す" });
    await waitFor(() => expect(undo).not.toHaveAttribute("aria-disabled"));
    await user.click(undo);
    expect(await screen.findByText("元に戻せませんでした")).toBeVisible();
    await waitFor(() => expect(lampButton()).toHaveFocus());
  });
});

describe("夜中の今ひま（今ひまのボタンを出さない。docs/specs/T-65-review-small-fixes.md「3.」）", () => {
  // 東京の 1:20。22:30〜翌 1:30 の今ひまが灯っている
  const night = { at: "2026-10-09T16:20:00Z", item: { ...freeNowItem, startsAt: "2026-10-09T13:30:00.000Z", endsAt: "2026-10-09T16:30:00.000Z" } };

  it("「元に戻す」が数秒で消えたら、画面の見出しへ移る（body に落とさない）", async () => {
    const user = freeNowTab(night);
    await user.click(await within(await freeNowCard()).findByRole("button", { name: "やめる" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "元に戻す" })).toHaveFocus());
    await advance(6_000);
    expect(screen.queryByRole("button", { name: "元に戻す" })).toBeNull();
    expect(screen.queryByRole("button", { name: /今から3時間ひま/ })).toBeNull();
    await waitFor(() => expect(screen.getByRole("heading", { name: "みんな", level: 1 })).toHaveFocus());
  });

  it("元に戻せなかったら、画面の見出しへ移る", async () => {
    const user = freeNowTab({ ...night, restore: serverError });
    await user.click(await within(await freeNowCard()).findByRole("button", { name: "やめる" }));
    const undo = await screen.findByRole("button", { name: "元に戻す" });
    await waitFor(() => expect(undo).not.toHaveAttribute("aria-disabled"));
    await user.click(undo);
    expect(await screen.findByText("元に戻せませんでした")).toBeVisible();
    await waitFor(() => expect(screen.getByRole("heading", { name: "みんな", level: 1 })).toHaveFocus());
  });
});

describe("募集の詳細", () => {
  it("「応じる」のあと、フォーカスは入れ替わった「応じるのをやめる」にある（body に落ちない）", async () => {
    window.history.replaceState(null, "", `/broadcasts/${BROADCAST_ID}`);
    const responded = receivedBroadcast({ respondedByMe: true });
    mockFetch({
      ...base,
      [`/api/v1/broadcasts/${BROADCAST_ID}`]: [json(receivedBroadcast()), json(responded)],
      [`/api/v1/broadcasts/${BROADCAST_ID}/responses`]: json(responded),
    });
    renderApp();
    const sheet = await screen.findByRole("dialog");
    await userEvent.click(await within(sheet).findByRole("button", { name: "応じる" }));
    const withdraw = await within(sheet).findByRole("button", { name: "応じるのをやめる" });
    await waitFor(() => expect(withdraw).toHaveFocus());
  });
});

describe("ここ暇の週の帯", () => {
  it("マスのシートの「取り消す」：押した行が消えたら、次の行の同じボタンへ移る", async () => {
    window.history.replaceState(null, "", "/availability");
    let items = [
      { source: "manual", id: SLOT_ID, date: null, startsAt: "2026-10-11T10:00:00.000Z", endsAt: "2026-10-11T12:00:00.000Z", label: null },
      { source: "manual", id: SLOT_ID2, date: null, startsAt: "2026-10-11T12:00:00.000Z", endsAt: "2026-10-11T14:00:00.000Z", label: null },
    ];
    const remove = (id: string): Route => () => {
      items = items.filter((i) => i.id !== id);
      return new Response(null, { status: 204 });
    };
    mockFetch({
      ...base,
      "/api/v1/availabilities": () => json({ items, nextCursor: null })(),
      [`/api/v1/availabilities/${SLOT_ID}`]: remove(SLOT_ID),
      [`/api/v1/availabilities/${SLOT_ID2}`]: remove(SLOT_ID2),
    });
    renderApp();
    const night = await screen.findByRole("button", { name: (name) => name.startsWith("10/11（日） 夜 ") });
    await waitFor(() => expect(night).toHaveAccessibleName("10/11（日） 夜 ここ暇が2つ。押すと選べる"));
    await userEvent.click(night);
    const sheet = screen.getByRole("dialog", { name: "10/11（日） 夜" });
    const [first, second] = within(sheet).getAllByRole("button", { name: "取り消す" });
    await userEvent.click(first!);
    await waitFor(() => expect(second).toHaveFocus());
  });
});

describe("くり返し", () => {
  const openRules = async (rules: () => unknown[], over: Record<string, Route> = {}) => {
    window.history.replaceState(null, "", "/availability");
    mockFetch({ ...base, "/api/v1/recurrence-rules": () => json({ items: rules(), nextCursor: null })(), ...over });
    renderApp();
    const link = await screen.findByRole("button", { name: /^くり返し/ });
    await waitFor(() => expect(link).toHaveTextContent(/\d+つ/));
    await userEvent.click(link);
    return screen.getByRole("dialog", { name: "くり返し" });
  };

  it("「削除」：押した行が消えたら次の行の「削除」へ。最後の行ならシートの見出しへ", async () => {
    let rules = [rule(RULE_ID, 5), rule(RULE_ID2, 6)];
    const remove = (id: string): Route => () => {
      rules = rules.filter((r) => r.id !== id);
      return new Response(null, { status: 204 });
    };
    const sheet = await openRules(() => rules, {
      [`/api/v1/recurrence-rules/${RULE_ID}`]: remove(RULE_ID),
      [`/api/v1/recurrence-rules/${RULE_ID2}`]: remove(RULE_ID2),
    });
    const [first, second] = await within(sheet).findAllByRole("button", { name: "削除" });
    await userEvent.click(first!);
    await waitFor(() => expect(second).toHaveFocus());
    await waitFor(() => expect(within(sheet).getAllByRole("button", { name: "削除" })).toHaveLength(1));
    await userEvent.click(second!);
    await waitFor(() => expect(within(sheet).getByRole("heading", { name: "くり返し", level: 2 })).toHaveFocus());
  });

  it("「戻す」：戻した日が消えたら次の「戻す」へ。最後ならシートの見出しへ", async () => {
    let rules = [rule(RULE_ID, 5, ["2026-10-16", "2026-10-23"])];
    const restore = (date: string): Route => () => {
      rules = rules.map((r) => ({ ...r, exceptions: r.exceptions.filter((d) => d !== date) }));
      return new Response(null, { status: 204 });
    };
    const sheet = await openRules(() => rules, {
      [`/api/v1/recurrence-rules/${RULE_ID}/exceptions/2026-10-16`]: restore("2026-10-16"),
      [`/api/v1/recurrence-rules/${RULE_ID}/exceptions/2026-10-23`]: restore("2026-10-23"),
    });
    const [first, second] = await within(sheet).findAllByRole("button", { name: "戻す" });
    await userEvent.click(first!);
    await waitFor(() => expect(within(sheet).getAllByRole("button", { name: "戻す" })).toHaveLength(1));
    await waitFor(() => expect(second).toHaveFocus());
    await userEvent.click(second!);
    await waitFor(() => expect(within(sheet).queryByRole("button", { name: "戻す" })).toBeNull());
    await waitFor(() => expect(within(sheet).getByRole("heading", { name: "くり返し", level: 2 })).toHaveFocus());
  });
});
