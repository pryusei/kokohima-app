import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { json, mockFetch, renderApp, tokenBody } from "../test/helpers";

// 時計は 2026-10-10T00:00:00Z（東京は土曜 09:00）
const ID = "77777777-7777-4777-8777-777777777777";
const MEETUP_ID = "66666666-6666-4666-8666-666666666666";
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const friend = (n: number, name = `友${n}`) => ({
  id: uuid(n),
  displayName: name,
  avatarUrl: null,
  sharesMyAvailability: true,
  friendsSince: "2026-10-07T00:00:00.000Z",
});
const presets = json({
  day: { start: "11:00", end: "15:00", label: "day" },
  evening: { start: "16:00", end: "19:00", label: "evening" },
  night: { start: "19:00", end: "23:00", label: "night" },
});
const broadcast = (over: Record<string, unknown> = {}) => ({
  id: ID,
  direction: "sent",
  owner: { id: uuid(999), displayName: "あき", avatarUrl: null, withdrawn: false },
  status: "open",
  startsAt: "2026-10-10T10:00:00.000Z",
  endsAt: "2026-10-10T14:00:00.000Z",
  area: "渋谷",
  message: null,
  url: null,
  linkPreview: null,
  expiresAt: "2026-10-10T10:00:00.000Z",
  createdAt: "2026-10-10T00:00:00.000Z",
  recipients: [friend(1), friend(2)].map(({ id, displayName, avatarUrl }) => ({ id, displayName, avatarUrl, withdrawn: false })),
  responseCount: 0,
  respondedByMe: null,
  meetupId: null,
  ...over,
});
const received = (over: Record<string, unknown> = {}) =>
  broadcast({ direction: "received", recipients: null, responseCount: null, respondedByMe: false, ...over });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-10T00:00:00Z"));
  tokenStore.clear();
});

/** 動きを止める設定（matches）を差し替える。PC の幅の問い合わせは false */
function stubReducedMotion(matches: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((q: string) => ({ matches: q === "(prefers-reduced-motion: reduce)" ? matches : false, media: q, addEventListener: () => {}, removeEventListener: () => {} })),
  );
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const newPage = (search: string, friends: unknown[], over: Parameters<typeof mockFetch>[0] = {}) => {
  window.history.replaceState(null, "", `/broadcasts/new${search}`);
  return mockFetch({
    "/api/v1/auth/refresh": json(tokenBody()),
    "/api/v1/friends": json({ items: friends, nextCursor: null }),
    "/api/v1/me/presets": presets,
    ...over,
  });
};

describe("募集の作成", () => {
  it("宛先の初期値は友達全員。送ると詳細へ移る", async () => {
    const { calls } = newPage("", [friend(1), friend(2), friend(3)], {
      "/api/v1/broadcasts": json(broadcast(), 201),
      [`/api/v1/broadcasts/${ID}`]: json(broadcast()),
    });
    renderApp();
    // 宛先は「全員（3人）」の1行に畳まれていて、「変える」で一覧を開く（docs/specs/T-115-wording.md「4.」）
    expect(await screen.findByText("全員（3人）")).toBeVisible();
    expect(screen.queryByRole("list", { name: "宛先" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "宛先を変える" }));
    const list = screen.getByRole("list", { name: "宛先" });
    expect(within(list).getAllByRole("checkbox").every((c) => (c as HTMLInputElement).checked)).toBe(true);
    await userEvent.click(within(list).getByLabelText("友3"));
    expect(screen.getByText("2人")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "募集する" }));
    await waitFor(() => expect(window.location.pathname).toBe(`/broadcasts/${ID}`));
    const post = calls.find((c) => c.url === "/api/v1/broadcasts" && c.init.method === "POST");
    expect(JSON.parse(String(post?.init.body))).toMatchObject({
      recipientIds: [uuid(1), uuid(2)],
      // 初めの値は今日の、今（東京 9:00）より後に始まる最初の時間帯プリセット（昼 11:00〜15:00。docs/specs/T-66-invites-and-form.md「6.」）
      startsAt: "2026-10-10T02:00:00.000Z",
      endsAt: "2026-10-10T06:00:00.000Z",
      expiresIn: "until_start",
    });
  });

  // 時間帯のチップの選ばれた見た目（docs/specs/T-65-review-small-fixes.md「5.」）
  it("「昼・夕方・夜」はチップ。押すとそのチップだけが選ばれ、時刻を変えると外れる。終了 24:00 のプリセットも選ばれる", async () => {
    newPage("", [friend(1), friend(2)], {
      "/api/v1/me/presets": json({
        day: { start: "11:00", end: "15:00", label: "day" },
        evening: { start: "16:00", end: "19:00", label: "evening" },
        night: { start: "20:00", end: "24:00", label: "night" },
      }),
    });
    renderApp();
    await screen.findByRole("button", { name: "宛先を変える" });
    const chip = (name: string) => screen.getByRole("button", { name });
    // 初めは次の時間帯プリセット（昼）が選ばれている（docs/specs/T-66-invites-and-form.md「6.」）
    expect(chip("昼")).toHaveAttribute("aria-pressed", "true");
    for (const name of ["夕方", "夜"]) expect(chip(name)).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(chip("夕方"));
    expect(chip("夕方")).toHaveAttribute("aria-pressed", "true");
    expect(chip("昼")).toHaveAttribute("aria-pressed", "false");
    fireEvent.change(screen.getByLabelText("開始"), { target: { value: "16:15" } });
    expect(chip("夕方")).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(chip("夜"));
    expect(screen.getByLabelText("終了")).toHaveValue("00:00");
    expect(chip("夜")).toHaveAttribute("aria-pressed", "true");
  });

  it("送ると「募っています…」、「✓ 募りました」を見せてから詳細へ置き換わる（送る操作のボタンと同じ部品。T-56 M-03）", async () => {
    stubReducedMotion(false);
    newPage("", [friend(1), friend(2)], {
      "/api/v1/broadcasts": json(broadcast(), 201),
      [`/api/v1/broadcasts/${ID}`]: json(broadcast()),
    });
    renderApp();
    await screen.findByRole("button", { name: "宛先を変える" });
    await userEvent.click(screen.getByRole("button", { name: "募集する" }));
    const done = await screen.findByRole("button", { name: "募りました" });
    expect(done).toHaveTextContent("✓募りました");
    expect(done.className).toContain("text-action");
    expect(window.location.pathname).toBe("/broadcasts/new");
    await waitFor(() => expect(window.location.pathname).toBe(`/broadcasts/${ID}`));
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });

  it("1人以下では送れず、100人を超える友達がいるときは100人まで選んだ状態で開く", async () => {
    const many = Array.from({ length: 101 }, (_, i) => friend(i + 1));
    newPage("", many);
    renderApp();
    expect(await screen.findByText("一度に送れるのは100人までです")).toBeVisible();
    // 全員ではないので「全員」とは出さない
    expect(screen.getByText("100人")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "宛先を変える" }));
    expect(screen.getByLabelText("友101")).not.toBeChecked();
  });

  it("宛先が1人だと送れない", async () => {
    newPage("", [friend(1), friend(2)]);
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "宛先を変える" }));
    await userEvent.click(screen.getByLabelText("友2"));
    expect(screen.getByRole("button", { name: "募集する" })).toBeDisabled();
    expect(screen.getByText(/2人以上を選んでください/)).toBeVisible();
  });

  it("送れなかったとき（404）は静かな文言", async () => {
    newPage("", [friend(1), friend(2)], { "/api/v1/broadcasts": json({}, 404) });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "募集する" }));
    const message = await screen.findByText(/送れない友達が含まれていました/);
    expect(message.className).not.toMatch(/red|rose/);
  });

  it("もう一度募集する：元の宛先のうち今も友達の人と内容が入り、過ぎた時間は空になる", async () => {
    const past = broadcast({
      status: "expired",
      startsAt: "2026-10-09T10:00:00.000Z",
      endsAt: "2026-10-09T12:00:00.000Z",
      message: "ごはん",
      recipients: [friend(1), friend(5)].map(({ id, displayName, avatarUrl }) => ({ id, displayName, avatarUrl, withdrawn: false })),
    });
    newPage(`?from=${ID}`, [friend(1), friend(2)], { [`/api/v1/broadcasts/${ID}`]: json(past) });
    renderApp();
    expect(await screen.findByLabelText("友1")).toBeChecked();
    expect(screen.getByLabelText("友2")).not.toBeChecked();
    expect(screen.getByLabelText("エリア（任意）")).toHaveValue("渋谷");
    expect(screen.getByLabelText("ひとこと（任意）")).toHaveValue("ごはん");
    expect(screen.getByLabelText("開始", { exact: true })).toHaveValue("");
  });
});

describe("募集の作成の長さ（docs/specs/T-115-wording.md「4.」）", () => {
  it("宛先は1行に畳み、開いた一覧は内側でスクロールしない。開いたら閉じない", async () => {
    newPage("", [friend(1), friend(2)]);
    renderApp();
    const change = await screen.findByRole("button", { name: "宛先を変える" });
    expect(change).toHaveTextContent("変える ›");
    expect(screen.getByText("全員（2人）")).toBeVisible();
    await userEvent.click(change);
    const list = screen.getByRole("list", { name: "宛先" });
    expect(list.className).not.toMatch(/overflow-y-auto|max-h-/);
    expect(screen.queryByRole("button", { name: "宛先を変える" })).toBeNull();
    // 全員を外しても一覧は開いたまま
    for (const name of ["友1", "友2"]) await userEvent.click(within(list).getByLabelText(name));
    expect(screen.getByText("0人")).toBeVisible();
    expect(screen.getByRole("list", { name: "宛先" })).toBeVisible();
  });

  it("エリア・ひとこと・リンクは「＋ 場所やひとことを足す」に畳み、押すと出る", async () => {
    newPage("", [friend(1), friend(2)]);
    renderApp();
    const more = await screen.findByRole("button", { name: "＋ 場所やひとことを足す" });
    expect(screen.queryByLabelText("エリア（任意）")).toBeNull();
    await userEvent.click(more);
    expect(screen.getByLabelText("エリア（任意）")).toBeVisible();
    expect(screen.getByLabelText("ひとこと（任意）")).toBeVisible();
    expect(screen.getByLabelText("リンク（任意）")).toBeVisible();
    expect(screen.queryByRole("button", { name: "＋ 場所やひとことを足す" })).toBeNull();
  });

  it("再募集で宛先が2人に満たないときは、一覧とエリア・ひとことを開いて始める", async () => {
    const past = broadcast({
      status: "expired",
      message: "ごはん",
      recipients: [friend(1), friend(5)].map(({ id, displayName, avatarUrl }) => ({ id, displayName, avatarUrl, withdrawn: false })),
    });
    newPage(`?from=${ID}`, [friend(1), friend(2)], { [`/api/v1/broadcasts/${ID}`]: json(past) });
    renderApp();
    expect(await screen.findByRole("list", { name: "宛先" })).toBeVisible();
    expect(screen.getByText("1人")).toBeVisible();
    expect(screen.queryByRole("button", { name: "宛先を変える" })).toBeNull();
    expect(screen.getByLabelText("ひとこと（任意）")).toHaveValue("ごはん");
  });
});

describe("募集の詳細", () => {
  const detail = (routes: Parameters<typeof mockFetch>[0]) => {
    window.history.replaceState(null, "", `/broadcasts/${ID}`);
    return mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/broadcasts": json({ items: [], nextCursor: null }),
      "/api/v1/meetups": json({ items: [], nextCursor: null }),
      ...routes,
    });
  };

  it("募集者には人数だけを出し、1人以上なら「決める」。決めたら予定へのリンク", async () => {
    const { calls } = detail({
      [`/api/v1/broadcasts/${ID}`]: [
        json(broadcast({ responseCount: 2 })),
        json(broadcast({ status: "decided", responseCount: 2, meetupId: MEETUP_ID })),
      ],
      [`/api/v1/broadcasts/${ID}/decide`]: json(broadcast({ status: "decided", responseCount: 2, meetupId: MEETUP_ID })),
    });
    renderApp();
    // 人数は HeadCount で大きく出す（名前は出さない）。バッジは「募集中」
    expect(await screen.findByText("人が応じています")).toBeVisible();
    expect(screen.getByText("2")).toBeVisible();
    expect(screen.queryByText("友1")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "決める" }));
    expect(await screen.findByRole("link", { name: "決まった予定を見る" })).toHaveAttribute("href", `/meetups/${MEETUP_ID}`);
    expect(calls.some((c) => c.url.endsWith("/decide"))).toBe(true);
  });

  it("応じた人が0人なら「決める」を出さず、期限切れなら「もう一度募集する」", async () => {
    detail({ [`/api/v1/broadcasts/${ID}`]: json(broadcast({ status: "expired" })) });
    renderApp();
    expect(await screen.findByText("期限が過ぎました")).toBeVisible();
    expect(screen.queryByRole("button", { name: "決める" })).toBeNull();
    expect(screen.getByRole("link", { name: "もう一度募集する" })).toHaveAttribute("href", `/broadcasts/new?from=${ID}`);
  });

  it("宛先の人には人数を出さず、「応じる」で応じたことだけを出す", async () => {
    const { calls } = detail({
      [`/api/v1/broadcasts/${ID}`]: [json(received()), json(received({ respondedByMe: true }))],
      [`/api/v1/broadcasts/${ID}/responses`]: json(received({ respondedByMe: true })),
    });
    renderApp();
    expect(await screen.findByText("募集中")).toBeVisible();
    expect(screen.queryByText(/人が応じています/)).toBeNull();
    expect(screen.getByText("募集した人：あき")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "応じる" }));
    expect(await screen.findByRole("button", { name: "応じるのをやめる" })).toBeVisible();
    expect(screen.getByText("応じました")).toBeVisible();
    expect(calls.find((c) => c.url.endsWith("/responses"))?.init.method).toBe("POST");
  });

  it("締め切りましたは静かな灰色。409 なら読み直して静かな文言を出す", async () => {
    detail({
      [`/api/v1/broadcasts/${ID}`]: [json(received()), json(received({ status: "closed" }))],
      [`/api/v1/broadcasts/${ID}/responses`]: json({ code: "expired" }, 409),
    });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "応じる" }));
    expect(await screen.findByText("状態が変わっていました。最新の状態を表示しました")).toBeVisible();
    const closed = await screen.findByText("締め切りました");
    expect(closed.className).not.toMatch(/red|rose/);
    expect(screen.queryByRole("button", { name: "応じる" })).toBeNull();
  });

  // 応じたあとに次に何が起きるか（docs/specs/T-67-first-time-copy.md「8.」）。応じた本人にだけ出す
  it("応じた募集（募集中）には「応じました」の下に「決まったら、お知らせが届きます」（T-67「8.」）", async () => {
    detail({ [`/api/v1/broadcasts/${ID}`]: json(received({ respondedByMe: true })) });
    renderApp();
    const badge = await screen.findByText("応じました");
    const line = screen.getByText("決まったら、お知らせが届きます");
    expect(line).toHaveClass("text-s", "text-ink-muted");
    expect(badge.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([
    { name: "応じていない募集", data: () => received() },
    { name: "期限後の募集（締め切りました）", data: () => received({ status: "closed", respondedByMe: true }) },
    { name: "決まった募集", data: () => received({ status: "decided", respondedByMe: true, meetupId: MEETUP_ID }) },
    { name: "自分の募集", data: () => broadcast({ responseCount: 1 }) },
  ])("$name には「決まったら、お知らせが届きます」を出さない（T-67「8.」）", async ({ data }) => {
    detail({ [`/api/v1/broadcasts/${ID}`]: json(data()) });
    renderApp();
    await screen.findByText("渋谷", { exact: false });
    expect(screen.queryByText("決まったら、お知らせが届きます")).toBeNull();
  });
});

describe("募集の詳細の見出し（docs/specs/T-56-motion.md「V-1」）", () => {
  it("受け取った募集：バッジは名前の行ではなく、「暇な人いる？」の横に置く", async () => {
    window.history.replaceState(null, "", `/broadcasts/${ID}`);
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/broadcasts": json({ items: [], nextCursor: null }),
      "/api/v1/meetups": json({ items: [], nextCursor: null }),
      [`/api/v1/broadcasts/${ID}`]: json(received()),
    });
    renderApp();
    const sheet = await screen.findByRole("dialog", { name: "あきさんの募集" });
    const name = await within(sheet).findByRole("heading", { name: "あきさんの募集" });
    const badge = within(sheet).getByText("募集中");
    const row = badge.parentElement as HTMLElement;
    expect(within(row).getByText("暇な人いる？")).toBeVisible();
    expect(row.parentElement).toBe(name.parentElement);
    expect([...(name.parentElement?.parentElement?.children ?? [])]).not.toContain(badge);
  });
});

// 学生の時間帯（docs/specs/T-41-student-presets.md「振る舞い 4.」）
describe("募集の作成のプリセットのボタン（T-41）", () => {
  it("ボタンの文字は今の各行の名前で、押すとその行の時刻が入る", async () => {
    newPage("", [friend(1), friend(2)], {
      "/api/v1/me/presets": json({
        day: { start: "11:00", end: "15:00", label: "day" },
        evening: { start: "15:30", end: "18:00", label: "after_school" },
        night: { start: "18:30", end: "20:30", label: "after_club" },
      }),
    });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "放課後" }));
    expect(screen.getByLabelText("開始")).toHaveValue("15:30");
    expect(screen.getByLabelText("終了")).toHaveValue("18:00");
    expect(screen.getByRole("button", { name: "部活のあと" })).toBeVisible();
  });
});
