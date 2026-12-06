import type { Broadcast, DirectInvite, FriendAvailability } from "@kokohima/shared";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { dateChips, DatePicker, FriendPicker, initialPresetRange } from "../invitations/formParts";
import { json, mockFetch, renderApp, tokenBody, waitForShellGone } from "../test/helpers";
import { BottomSheet } from "../ui/BottomSheet";
import { ResultBandProvider, useResultBand } from "../ui/ResultBand";
import { groupByDate } from "./EveryonePage";
import { splitReceived } from "./InvitesPage";

// 誘いタブと「みんな」の並び・誘うフォームの作り直し（docs/specs/T-66-invites-and-form.md「テスト計画」）

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const empty = json({ items: [], nextCursor: null });
const me = { id: uuid(99), displayName: "ゆう", avatarUrl: null };
const person = (n: number, displayName: string) => ({ id: uuid(n), displayName, avatarUrl: null, withdrawn: false });
const presets = json({
  day: { start: "11:00", end: "15:00", label: "day" },
  evening: { start: "16:00", end: "19:00", label: "evening" },
  night: { start: "19:00", end: "23:00", label: "night" },
});

const invite = (n: number, over: Partial<DirectInvite> = {}): DirectInvite =>
  ({
    id: uuid(n),
    kind: "kokodou",
    direction: "received",
    counterpart: person(n, `友${n}`),
    status: "pending",
    startsAt: "2026-10-11T10:00:00.000Z",
    endsAt: "2026-10-11T12:00:00.000Z",
    area: null,
    message: null,
    url: null,
    linkPreview: null,
    expiresAt: "2026-10-11T10:00:00.000Z",
    counterProposal: null,
    meetupId: null,
    createdAt: "2026-10-10T00:00:00.000Z",
    ...over,
  }) as DirectInvite;

const broadcast = (n: number, over: Partial<Broadcast> = {}): Broadcast =>
  ({
    id: uuid(n),
    direction: "received",
    owner: person(n, `募${n}`),
    status: "open",
    startsAt: "2026-10-11T10:00:00.000Z",
    endsAt: "2026-10-11T12:00:00.000Z",
    area: null,
    message: null,
    url: null,
    linkPreview: null,
    expiresAt: "2026-10-11T10:00:00.000Z",
    createdAt: "2026-10-10T00:00:00.000Z",
    recipients: null,
    responseCount: null,
    respondedByMe: false,
    meetupId: null,
    ...over,
  }) as Broadcast;

const page = (items: unknown[]) => json({ items, nextCursor: null });

beforeEach(() => {
  // 東京は土曜 09:00
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-10T00:00:00Z"));
  tokenStore.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("「1.」受信の2つの節", () => {
  it("上は返事を待っているもの（返事の期限の早い順）、下はそれ以外（作られた日時の新しい順）", () => {
    const { waiting, rest } = splitReceived(
      [
        invite(1, { expiresAt: "2026-10-11T09:00:00.000Z" }),
        invite(2, { status: "confirmed", createdAt: "2026-10-09T00:00:00.000Z" }),
        invite(3, { expiresAt: "2026-10-10T09:00:00.000Z" }),
      ],
      [
        broadcast(4, { expiresAt: "2026-10-10T12:00:00.000Z" }),
        broadcast(5, { respondedByMe: true, createdAt: "2026-10-09T12:00:00.000Z" }),
        broadcast(6, { status: "closed", createdAt: "2026-10-08T00:00:00.000Z" }),
      ],
    );
    expect(waiting.map((r) => r.item.id)).toEqual([uuid(3), uuid(4), uuid(1)]);
    expect(rest.map((r) => r.item.id)).toEqual([uuid(5), uuid(2), uuid(6)]);
  });

  it("秘匿：参加者でない宛先の募集は、決まった募集も期限切れの募集も同じ closed で同じ節に入る（応じた人の有無で並びが変わらない）", () => {
    // サーバーは参加者でない宛先に、期限後は決まった募集も期限切れの募集も closed で返す（T-05）。並びはその値だけで決まる
    const a = splitReceived([], [broadcast(1, { status: "closed", responseCount: null })]);
    const b = splitReceived([], [broadcast(1, { status: "closed", responseCount: null })]);
    expect(a).toEqual(b);
    expect(a.rest).toHaveLength(1);
    expect(a.waiting).toHaveLength(0);
  });

  const invitesTab = (search: string, routes: Record<string, unknown> = {}) => {
    window.history.replaceState(null, "", `/invites${search}`);
    return mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/me": json(me),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/direct-invites": (req) =>
        (req.url.includes("box=sent") ? page([]) : page([invite(1), invite(2, { status: "confirmed" })]))(),
      "/api/v1/broadcasts": (req) =>
        (req.url.includes("box=sent") ? page([broadcast(7, { direction: "sent", owner: person(99, "ゆう") })]) : page([broadcast(3)]))(),
      ...(routes as Parameters<typeof mockFetch>[0]),
    });
  };

  it("「受信」に届いた誘いと受け取った募集が1つの一覧で出る。片方の節が空なら見出しを出さない", async () => {
    invitesTab("");
    renderApp();
    const waiting = await screen.findByRole("list", { name: "届いています" });
    expect(within(waiting).getByText("友1")).toBeVisible();
    expect(within(waiting).getByText("募3さんの募集")).toBeVisible();
    const rest = screen.getByRole("list", { name: "これまで" });
    expect(within(rest).getByText("友2")).toBeVisible();
  });

  it("片方の一覧を読めないときは、読めた方と読み直しのボタンを出す", async () => {
    invitesTab("", { "/api/v1/broadcasts": json({ code: "internal_error" }, 500) });
    renderApp();
    expect(await screen.findByText("友1")).toBeVisible();
    expect(screen.getByRole("button", { name: /読み直す|もう一度/ })).toBeVisible();
  });

  it("「募集」に自分の募集だけが出て、カードに自分のアイコンが出る（「4.」）", async () => {
    invitesTab("?tab=broadcasts");
    renderApp();
    const own = await screen.findByRole("list", { name: "自分の募集" });
    await waitFor(() => expect(within(own).getByText("ゆ")).toBeVisible());
    expect(screen.queryByText("募3さんの募集")).toBeNull();
    expect(screen.queryByRole("list", { name: "受け取った募集" })).toBeNull();
  });

  it("「2.」点：届いた誘いが pending なら「届いた」に、送った誘いが counter_proposed なら「送った」に。受け取った募集だけでは付かない", async () => {
    invitesTab("", {
      "/api/v1/direct-invites": (req: { url: string }) =>
        (req.url.includes("box=sent") ? page([invite(5, { direction: "sent", status: "counter_proposed" })]) : page([invite(1)]))(),
    });
    renderApp();
    await waitForShellGone();
    const nav = await screen.findByRole("navigation", { name: "誘いの一覧" });
    await waitFor(() => expect(within(nav).getByTestId("dot-received")).toBeInTheDocument());
    expect(within(nav).getByTestId("dot-sent")).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: /届いた（届いています）/ })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: /送った（別の時間が返っています）/ })).toBeInTheDocument();
    expect(within(nav).queryByTestId("dot-broadcasts")).toBeNull();
  });

  it("「2.」受け取った募集だけがあるときは点が付かない", async () => {
    invitesTab("", {
      "/api/v1/direct-invites": () => page([])(),
    });
    renderApp();
    await screen.findByRole("list", { name: "届いています" });
    expect(screen.queryByTestId("dot-received")).toBeNull();
  });
});

describe("「3.」自分の募集の後ろのタブ", () => {
  it("外から直接開いた自分の募集を閉じると「募集」、受け取った募集は「受信」", async () => {
    for (const [direction, expected] of [
      ["sent", "/invites?tab=broadcasts"],
      ["received", "/invites"],
    ] as const) {
      window.history.replaceState(null, "", `/broadcasts/${uuid(1)}`);
      mockFetch({
        "/api/v1/auth/refresh": json(tokenBody()),
        "/api/v1/me": json(me),
        "/api/v1/notifications/unread-count": json({ count: 0 }),
        "/api/v1/direct-invites": page([]),
        "/api/v1/broadcasts": page([]),
        [`/api/v1/broadcasts/${uuid(1)}`]: json(
          broadcast(1, direction === "sent" ? { direction: "sent", recipients: [person(2, "a"), person(3, "b")], responseCount: 0, respondedByMe: null } : {}),
        ),
      });
      const view = renderApp();
      const sheet = await screen.findByRole("dialog");
      // 読み込んだ募集の時間が出るまで待つ（締め切りの行「… 10/11（日） 19:00 まで」とは別の要素。T-108）
      await within(sheet).findByText("10/11（日） 19:00〜21:00");
      await userEvent.click(within(sheet).getByRole("button", { name: "閉じる" }));
      await waitFor(() => expect(window.location.pathname + window.location.search).toBe(expected));
      view.unmount();
    }
  });
});

describe("「5.」みんなの日ごとの並び", () => {
  it("日付の帯の中で、重なる枠が先、その中と重ならない枠の中は開始時刻の順", () => {
    const slot = (n: number, startsAt: string, overlapsMine: boolean) =>
      ({ friend: person(n, `友${n}`), startsAt, endsAt: "2026-10-11T14:00:00.000Z", label: null, overlapsMine }) as unknown as FriendAvailability;
    const groups = groupByDate([
      slot(1, "2026-10-11T02:00:00.000Z", false),
      slot(2, "2026-10-11T10:00:00.000Z", true),
      slot(3, "2026-10-11T01:00:00.000Z", false),
      slot(4, "2026-10-11T09:00:00.000Z", true),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.[1].map((s) => s.friend.displayName)).toEqual(["友4", "友2", "友3", "友1"]);
  });
});

describe("「6.」誘うフォーム", () => {
  it("日付のチップは今日・明日・その週の土日。今日が土曜なら土曜は「今日」、日曜は「明日」で重ねない", () => {
    // 2026-10-10 は土曜
    expect(dateChips("2026-10-10").map((c) => c.label)).toEqual(["今日", "明日"]);
    // 2026-10-07 は水曜：今日・明日（木）と、土 10/10・日 10/11
    expect(dateChips("2026-10-07").map((c) => c.label)).toEqual(["今日", "明日", "土 10/10", "日 10/11"]);
    // 2026-10-09 は金曜：明日が土曜、日曜は「日 10/11」
    expect(dateChips("2026-10-09").map((c) => c.label)).toEqual(["今日", "明日", "日 10/11"]);
  });

  it("友達の読み込みを待って顔が出ても、選んだ顔が見えるように1回だけ列を横に送る。選び直したときは送らない", () => {
    const scroll = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scroll;
    try {
      const friends = ([[1, "あお"], [2, "いと"], [3, "うみ"]] as const).map(([n, displayName]) => ({
        id: uuid(n),
        displayName,
        avatarUrl: null,
        sharesMyAvailability: true,
        friendsSince: "2026-01-01T00:00:00.000Z",
      }));
      const onChange = vi.fn();
      const { rerender } = render(<FriendPicker friends={[]} value={uuid(3)} onChange={onChange} />);
      expect(scroll).not.toHaveBeenCalled();
      rerender(<FriendPicker friends={friends} value={uuid(3)} onChange={onChange} />);
      expect(scroll).toHaveBeenCalledTimes(1);
      expect(scroll.mock.contexts[0]).toBe(screen.getByRole("radio", { name: "うみ" }));
      rerender(<FriendPicker friends={[...friends]} value={uuid(1)} onChange={onChange} />);
      expect(scroll).toHaveBeenCalledTimes(1);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  const p = {
    day: { start: "11:00", end: "15:00", label: "day" as const },
    evening: { start: "16:00", end: "19:00", label: "evening" as const },
    night: { start: "19:00", end: "24:00", label: "night" as const },
  };
  it("開始の初めの値：夜中（2:00）は今日の最初のプリセット、23:30 は明日の最初のプリセット。終了の 24:00 は 00:00", () => {
    // 東京 2026-10-10 02:00
    expect(initialPresetRange(p, "2026-10-10", Date.parse("2026-10-09T17:00:00Z"))).toEqual({ date: "2026-10-10", start: "11:00", end: "15:00" });
    // 東京 2026-10-10 17:00 → 夜
    expect(initialPresetRange(p, "2026-10-10", Date.parse("2026-10-10T08:00:00Z"))).toEqual({ date: "2026-10-10", start: "19:00", end: "00:00" });
    // 東京 2026-10-10 23:30 → 明日の昼
    expect(initialPresetRange(p, "2026-10-10", Date.parse("2026-10-10T14:30:00Z"))).toEqual({ date: "2026-10-11", start: "11:00", end: "15:00" });
  });

  it("日付：チップで選べ、「ほかの日」を押すと日付の入力欄が開く。チップにない日で始めたら入力欄が開いている", async () => {
    function Harness({ initial }: { initial: string }) {
      const [v, setV] = useState(initial);
      return (
        <>
          <DatePicker today="2026-10-07" value={v} onChange={setV} />
          <output data-testid="v">{v}</output>
          <button type="button" onClick={() => setV("2026-10-22")}>
            外から入れる
          </button>
        </>
      );
    }
    const view = render(<Harness initial="2026-10-07" />);
    expect(screen.getByRole("button", { name: "今日" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByLabelText("ほかの日の日付")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "土 10/10" }));
    expect(screen.getByTestId("v")).toHaveTextContent("2026-10-10");
    expect(screen.getByRole("button", { name: "土 10/10" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "ほかの日" }));
    expect(screen.getByLabelText("ほかの日の日付")).toBeVisible();
    view.unmount();
    render(<Harness initial="2026-10-20" />);
    expect(screen.getByLabelText("ほかの日の日付")).toHaveValue("2026-10-20");
    expect(screen.getByRole("button", { name: "ほかの日" })).toHaveAttribute("aria-pressed", "true");
    // 自動で開いた入力欄は、日付を消しても畳まない（打ち直せる）。チップを押したら畳む
    fireEvent.change(screen.getByLabelText("ほかの日の日付"), { target: { value: "" } });
    expect(screen.getByLabelText("ほかの日の日付")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("ほかの日の日付"), { target: { value: "2026-10-21" } });
    expect(screen.getByTestId("v")).toHaveTextContent("2026-10-21");
    await userEvent.click(screen.getByRole("button", { name: "今日" }));
    expect(screen.queryByLabelText("ほかの日の日付")).toBeNull();
    // 外から（相手のここ暇のチップで）チップにない日が入ったら開き、消しても畳まない
    await userEvent.click(screen.getByRole("button", { name: "外から入れる" }));
    expect(screen.getByLabelText("ほかの日の日付")).toHaveValue("2026-10-22");
    fireEvent.change(screen.getByLabelText("ほかの日の日付"), { target: { value: "" } });
    expect(screen.getByLabelText("ほかの日の日付")).toBeInTheDocument();
  });

  const invitePage = (search: string) => {
    window.history.replaceState(null, "", `/invites/new${search}`);
    return mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/me": json(me),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/friends": json({
        items: [1, 2].map((n) => ({ ...person(n, `友${n}`), sharesMyAvailability: true, friendsSince: "2026-10-07T00:00:00.000Z" })),
        nextCursor: null,
      }),
      "/api/v1/me/presets": presets,
      "/api/v1/friend-availabilities": empty,
      "/api/v1/friend-wishes": empty,
      "/api/v1/availabilities": empty,
      [`/api/v1/friends/${uuid(2)}/availabilities`]: empty,
    });
  };

  it("相手は顔の列（radiogroup）で選べ、URL の friend= の人が選ばれた状態で開く。任意の3つは畳まれている", async () => {
    invitePage(`?friend=${uuid(2)}`);
    renderApp();
    const group = await screen.findByRole("radiogroup", { name: "相手" });
    expect(within(group).getByRole("radio", { name: "友2" })).toHaveAttribute("aria-checked", "true");
    expect(within(group).getByRole("radio", { name: "友1" })).toHaveAttribute("aria-checked", "false");
    await userEvent.click(within(group).getByRole("radio", { name: "友1" }));
    expect(within(group).getByRole("radio", { name: "友1" })).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByLabelText("エリア（任意）")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "＋ 場所やひとことを足す" }));
    expect(screen.getByLabelText("エリア（任意）")).toBeVisible();
    expect(screen.getByLabelText("ひとこと（任意）")).toBeVisible();
    expect(screen.getByLabelText("リンク（任意）")).toBeVisible();
  });

  it("募集の作成も、開始の初めの値が次の時間帯プリセットで、日付はチップ", async () => {
    window.history.replaceState(null, "", "/broadcasts/new");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/me": json(me),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/friends": json({
        items: [1, 2].map((n) => ({ ...person(n, `友${n}`), sharesMyAvailability: true, friendsSince: "2026-10-07T00:00:00.000Z" })),
        nextCursor: null,
      }),
      "/api/v1/me/presets": presets,
      "/api/v1/friend-availabilities": empty,
      "/api/v1/friend-wishes": empty,
      "/api/v1/availabilities": empty,
    });
    renderApp();
    expect(await screen.findByLabelText("開始")).toHaveValue("11:00");
    expect(screen.getByRole("button", { name: "今日" })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("「7.」別の時間を返す", () => {
  it("元と同じ日時のあいだは「この時間で返す」を押せず、案内が出る。変えると押せる", async () => {
    window.history.replaceState(null, "", `/invites/${uuid(1)}`);
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/me": json(me),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/direct-invites": page([]),
      "/api/v1/broadcasts": page([]),
      [`/api/v1/direct-invites/${uuid(1)}`]: json(invite(1)),
    });
    renderApp();
    const sheet = await screen.findByRole("dialog");
    const counter = await within(sheet).findByRole("button", { name: /この時間なら|別の時間なら/ });
    await userEvent.click(counter);
    const send = within(sheet).getByRole("button", { name: "この時間で返す" });
    expect(send).toBeDisabled();
    expect(within(sheet).getByText("時間を変えると返せます")).toBeVisible();
    fireEvent.change(within(sheet).getByLabelText("開始"), { target: { value: "20:00" } });
    expect(send).toBeEnabled();
    expect(within(sheet).queryByText("時間を変えると返せます")).toBeNull();
  });
});

describe("「8.」結果の帯とシート", () => {
  it("帯が出ているときにシートを開くと、帯が閉じる", async () => {
    function Harness() {
      const show = useResultBand();
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => show({ text: "取り消しました", undo: () => {} })}>
            帯を出す
          </button>
          <button type="button" onClick={() => setOpen(true)}>
            開く
          </button>
          {open && (
            <BottomSheet title="試し" label="試し" onClose={() => setOpen(false)}>
              <p>中身</p>
            </BottomSheet>
          )}
        </>
      );
    }
    render(
      <ResultBandProvider>
        <Harness />
      </ResultBandProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "帯を出す" }));
    expect(await screen.findByText("取り消しました")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "開く" }));
    await waitFor(() => expect(screen.queryByText("取り消しました")).toBeNull());
  });
});

describe("「9.」スマホのヘッダー", () => {
  const friendsTab = () => {
    window.history.replaceState(null, "", "/friends");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/me": json(me),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/invite-links": page([]),
      "/api/v1/friends": page([]),
    });
  };
  const scrollTo = (y: number) =>
    act(() => {
      Object.defineProperty(window, "scrollY", { value: y, configurable: true });
      window.dispatchEvent(new Event("scroll"));
    });

  it("スクロールするとヘッダーが小さくなって線が出て、戻すと元に戻る", async () => {
    friendsTab();
    renderApp();
    await waitForShellGone();
    const header = screen.getByRole("banner");
    expect(header).not.toHaveAttribute("data-compact");
    expect(header.className).toMatch(/\bsticky\b/);
    scrollTo(40);
    expect(header).toHaveAttribute("data-compact", "true");
    expect(header.className).toMatch(/\bmin-h-\[52px\]/);
    expect(header.className).toMatch(/\bborder-line\b/);
    expect(within(header).getByRole("heading", { level: 1 }).className).toMatch(/\btext-l\b/);
    scrollTo(0);
    expect(header).not.toHaveAttribute("data-compact");
  });

  it("PC の幅では小さくしない", async () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({ matches: true, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    );
    friendsTab();
    renderApp();
    await waitForShellGone();
    scrollTo(400);
    expect(screen.getByRole("banner")).not.toHaveAttribute("data-compact");
    scrollTo(0);
  });
});
