import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { slotInvitePath } from "../invitations/format";
import { json, mockFetch, renderApp, tokenBody } from "../test/helpers";

// 誘うフォームに相手のここ暇を出し、押すとその時間が入る（docs/specs/T-107-invite-partner-slots.md「テスト計画」）

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const empty = json({ items: [], nextCursor: null });
const me = { id: uuid(99), displayName: "ゆう", avatarUrl: null };
const friend = (n: number, displayName: string) => ({
  id: uuid(n),
  displayName,
  avatarUrl: null,
  sharesMyAvailability: true,
  friendsSince: "2026-10-07T00:00:00.000Z",
});
const presets = json({
  day: { start: "11:00", end: "15:00", label: "day" },
  evening: { start: "16:00", end: "19:00", label: "evening" },
  night: { start: "19:00", end: "23:00", label: "night" },
});

// 東京は土曜 2026-10-10 09:00
const NOW = "2026-10-10T00:00:00Z";
/** 明日（日）の夜 19:00〜23:00 */
const tomorrowNight = { startsAt: "2026-10-11T10:00:00.000Z", endsAt: "2026-10-11T14:00:00.000Z", label: "night", presetLabel: "night" };
/** 10/13（火）の夕方 16:00〜19:00（日付のチップにない日） */
const tuesdayEvening = { startsAt: "2026-10-13T07:00:00.000Z", endsAt: "2026-10-13T10:00:00.000Z", label: "evening", presetLabel: "evening" };
/** 今日 08:00〜09:15（今は 09:00。送れる時間を作れない、終わりかけの枠） */
const endingSoon = { startsAt: "2026-10-09T23:00:00.000Z", endsAt: "2026-10-10T00:15:00.000Z", label: null, presetLabel: null };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  tokenStore.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const invitePage = (search: string, slots: Record<number, ReturnType<typeof json>> = {}) => {
  window.history.replaceState(null, "", `/invites/new${search}`);
  return mockFetch({
    "/api/v1/auth/refresh": json(tokenBody()),
    "/api/v1/me": json(me),
    "/api/v1/notifications/unread-count": json({ count: 0 }),
    "/api/v1/friends": json({ items: [friend(1, "ちひろ"), friend(2, "ばんり")], nextCursor: null }),
    "/api/v1/me/presets": presets,
    "/api/v1/friend-availabilities": empty,
    "/api/v1/friend-wishes": empty,
    "/api/v1/availabilities": empty,
    [`/api/v1/friends/${uuid(1)}/availabilities`]: slots[1] ?? empty,
    [`/api/v1/friends/${uuid(2)}/availabilities`]: slots[2] ?? empty,
  });
};

const slotList = (items: unknown[]) => json({ items, nextCursor: null });
/** 最初の描画（ログインの確認・友達・プリセット・枠の読み込み）は、マシンが重いと1秒を超えることがある */
const firstRender = { timeout: 5000 };

describe("「1.」誘うフォームの「{名前}のここ暇」", () => {
  it("相手を選ぶと、日付の上に相手の枠がチップで出る（今日から14日を読む。終わりかけの枠は出さない）", async () => {
    const { calls } = invitePage(`?friend=${uuid(2)}`, { 2: slotList([endingSoon, tomorrowNight, tuesdayEvening]) });
    renderApp();
    const group = await screen.findByRole("group", { name: "ばんりのここ暇" }, firstRender);
    expect(group).toHaveAccessibleDescription("（押すとその時間が入ります）");
    const chips = within(group).getAllByRole("button");
    expect(chips.map((c) => c.textContent)).toEqual(["明日 夜 19:00〜23:00", "10/13（火） 夕方 16:00〜19:00"]);
    // 日付の欄より上
    const dateGroup = screen.getByRole("group", { name: "日付" });
    expect(group.compareDocumentPosition(dateGroup) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // 今日から14日分（友達の詳細と同じキー）
    expect(calls.some((c) => c.url.startsWith(`/api/v1/friends/${uuid(2)}/availabilities?from=2026-10-09T15%3A00%3A00.000Z`))).toBe(true);
  });

  it("押すと日付と時間が入り、重なりのバッジが「あそぼ」になる。チップにない日なら日付の入力欄が開く", async () => {
    invitePage(`?friend=${uuid(2)}`, { 2: slotList([tomorrowNight, tuesdayEvening]) });
    renderApp();
    const group = await screen.findByRole("group", { name: "ばんりのここ暇" }, firstRender);
    // 初めは次の時間帯プリセット（今日の昼 11:00〜15:00）で、重ならない
    expect(await screen.findByText("ここどう？")).toBeVisible();
    expect(screen.getByLabelText("開始")).toHaveValue("11:00");

    await userEvent.click(within(group).getByRole("button", { name: "明日 夜 19:00〜23:00" }));
    expect(screen.getByLabelText("開始")).toHaveValue("19:00");
    expect(screen.getByLabelText("終了")).toHaveValue("23:00");
    expect(screen.getByRole("button", { name: "明日" })).toHaveAttribute("aria-pressed", "true");
    expect(within(group).getByRole("button", { name: "明日 夜 19:00〜23:00" })).toHaveAttribute("aria-pressed", "true");
    expect(await screen.findByText("あそぼ")).toBeVisible();
    expect(screen.getByText("相手のここ暇と重なっています")).toBeVisible();

    await userEvent.click(within(group).getByRole("button", { name: "10/13（火） 夕方 16:00〜19:00" }));
    expect(screen.getByLabelText("ほかの日の日付")).toHaveValue("2026-10-13");
    expect(screen.getByRole("button", { name: "ほかの日" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText("開始")).toHaveValue("16:00");
    expect(screen.getByLabelText("終了")).toHaveValue("19:00");
    expect(within(group).getByRole("button", { name: "明日 夜 19:00〜23:00" })).toHaveAttribute("aria-pressed", "false");
    expect(await screen.findByText("あそぼ")).toBeVisible();

    // 日付のチップを押すと入力欄は畳む（今のまま）
    await userEvent.click(screen.getByRole("button", { name: "今日" }));
    expect(screen.queryByLabelText("ほかの日の日付")).toBeNull();
  });

  it("始まっている枠は、次の15分の区切りから入る", async () => {
    // 今日 08:00〜12:00 の枠（今は 09:00）
    invitePage(`?friend=${uuid(2)}`, { 2: slotList([{ startsAt: "2026-10-09T23:00:00.000Z", endsAt: "2026-10-10T03:00:00.000Z", label: null, presetLabel: null }]) });
    renderApp();
    const group = await screen.findByRole("group", { name: "ばんりのここ暇" }, firstRender);
    await userEvent.click(within(group).getByRole("button", { name: "今日 08:00〜12:00" }));
    expect(screen.getByLabelText("開始")).toHaveValue("09:15");
    expect(screen.getByLabelText("終了")).toHaveValue("12:00");
  });

  it("相手のここ暇がないとき（見せない相手も同じ空の一覧）・読めないときは何も出さない", async () => {
    invitePage(`?friend=${uuid(2)}`);
    renderApp();
    const form = await screen.findByRole("dialog", { name: "誘う" }, firstRender);
    expect(await within(form).findByText("ここどう？")).toBeVisible();
    expect(within(form).queryByRole("group", { name: /のここ暇$/ })).toBeNull();
    expect(within(form).queryByText(/ばんりのここ暇|見せて/)).toBeNull();
  });

  it("読めない（404）ときも何も出さない", async () => {
    const { calls } = invitePage(`?friend=${uuid(2)}`, { 2: json({ type: "about:blank", title: "Not Found", status: 404 }, 404) });
    renderApp();
    const form = await screen.findByRole("dialog", { name: "誘う" }, firstRender);
    await within(form).findByLabelText("開始");
    await waitFor(() => expect(calls.some((c) => c.url.startsWith(`/api/v1/friends/${uuid(2)}/availabilities`))).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(within(form).queryByText(/ばんりのここ暇/)).toBeNull();
  });

  it("相手を選び直すとその人の枠に替わり、「リンクで送る」や相手なしでは出さない", async () => {
    invitePage("", { 1: slotList([tuesdayEvening]), 2: slotList([tomorrowNight]) });
    renderApp();
    const form = await screen.findByRole("dialog", { name: "誘う" }, firstRender);
    const picker = await within(form).findByRole("radiogroup", { name: "相手" });
    expect(within(form).queryByText(/(ばんり|ちひろ)のここ暇/)).toBeNull();
    await userEvent.click(within(picker).getByRole("radio", { name: "ばんり" }));
    expect(await screen.findByRole("button", { name: "明日 夜 19:00〜23:00" })).toBeVisible();
    await userEvent.click(within(picker).getByRole("radio", { name: "ちひろ" }));
    const group = await screen.findByRole("group", { name: "ちひろのここ暇" });
    expect(within(group).getAllByRole("button").map((c) => c.textContent)).toEqual(["10/13（火） 夕方 16:00〜19:00"]);
    await userEvent.click(within(picker).getByRole("radio", { name: "まだ使っていない人（リンクで送る）" }));
    expect(within(form).queryByText(/(ばんり|ちひろ)のここ暇/)).toBeNull();
  });
});

describe("「2.」友達の詳細の「この時間に誘う」", () => {
  it("枠の行に「この時間に誘う」があり、押すとその時間が入った誘うフォームが開く。終わりかけの枠には出さない", async () => {
    window.history.replaceState(null, "", `/friends/${uuid(2)}`);
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/me": json(me),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      [`/api/v1/friends/${uuid(2)}`]: json(friend(2, "ばんり")),
      [`/api/v1/friends/${uuid(2)}/availabilities`]: slotList([endingSoon, tomorrowNight]),
      [`/api/v1/friends/${uuid(2)}/wishes`]: empty,
      "/api/v1/friends": json({ items: [friend(1, "ちひろ"), friend(2, "ばんり")], nextCursor: null }),
      "/api/v1/me/presets": presets,
      "/api/v1/friend-availabilities": empty,
      "/api/v1/friend-wishes": empty,
      "/api/v1/availabilities": empty,
    });
    renderApp();
    const list = await screen.findByRole("list", { name: "友達のここ暇" }, firstRender);
    const rows = await within(list).findAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).queryByRole("link", { name: "この時間に誘う" })).toBeNull();
    const link = within(rows[1]!).getByRole("link", { name: "この時間に誘う" });
    expect(link).toHaveAttribute("href", slotInvitePath(uuid(2), tomorrowNight, Date.parse(NOW)));
    // 下の「誘う」（相手だけが入る）は今のまま
    expect(screen.getByRole("link", { name: "誘う" })).toHaveAttribute("href", `/invites/new?friend=${uuid(2)}`);

    await userEvent.click(link);
    const form = await screen.findByRole("dialog", { name: "誘う" }, firstRender);
    expect(await within(form).findByLabelText("開始")).toHaveValue("19:00");
    expect(within(form).getByLabelText("終了")).toHaveValue("23:00");
    expect(within(form).getByRole("button", { name: "明日" })).toHaveAttribute("aria-pressed", "true");
    expect(within(form).getByRole("radio", { name: "ばんり" })).toHaveAttribute("aria-checked", "true");
    expect(await within(form).findByText("あそぼ")).toBeVisible();
  });

  it("slotInvitePath：相手と丸めた時間を URL に入れる。終わりかけの枠は null", () => {
    const path = slotInvitePath(uuid(2), tomorrowNight, Date.parse(NOW));
    const params = new URLSearchParams(path!.split("?")[1]);
    expect(path!.startsWith("/invites/new?")).toBe(true);
    expect(params.get("friend")).toBe(uuid(2));
    expect(params.get("startsAt")).toBe(tomorrowNight.startsAt);
    expect(params.get("endsAt")).toBe(tomorrowNight.endsAt);
    expect(slotInvitePath(uuid(2), endingSoon, Date.parse(NOW))).toBeNull();
  });
});
