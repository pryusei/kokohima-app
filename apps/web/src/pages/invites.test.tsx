import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { broadcastStatusText, decideLabel, isPresetSelected, initialRange, inviteTimes, linkLabel, nextQuarter, statusText } from "../invitations/format";
import { fakeTimersAt, json, mockFetch, passDeferredSend, renderApp, tokenBody, waitForShellGone, writesOnly } from "../test/helpers";

// 時計は 2026-10-10T00:00:00Z（東京は土曜 09:00）
const FRIEND_ID = "22222222-2222-4222-8222-222222222222";
const INVITE_ID = "55555555-5555-4555-8555-555555555555";
const MEETUP_ID = "66666666-6666-4666-8666-666666666666";
const friend = { id: FRIEND_ID, displayName: "あき", avatarUrl: null, withdrawn: false };
const empty = json({ items: [], nextCursor: null });
const presets = json({
  day: { start: "11:00", end: "15:00", label: "day" },
  evening: { start: "16:00", end: "19:00", label: "evening" },
  night: { start: "19:00", end: "23:00", label: "night" },
});
const invite = (over: Record<string, unknown> = {}) => ({
  id: INVITE_ID,
  kind: "asobo",
  direction: "received",
  counterpart: friend,
  status: "pending",
  startsAt: "2026-10-10T10:00:00.000Z",
  endsAt: "2026-10-10T14:00:00.000Z",
  area: "渋谷",
  message: "ごはん\nどう？",
  url: "https://аpple.com/menu",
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

describe("表示の関数", () => {
  it("リンクのドメインは punycode で表示し、見た目の偽装を防ぐ", () => {
    expect(linkLabel("https://аpple.com/x")).toBe("xn--pple-43d.com");
    expect(linkLabel("https://example.com/x")).toBe("example.com");
    expect(linkLabel(null)).toBeNull();
  });

  it("「みんな」の枠から誘うときの初期値：開始は次の15分の区切り以降、終了は24時間まで", () => {
    const now = Date.parse("2026-10-10T00:05:00Z");
    expect(nextQuarter(Date.parse("2026-10-10T00:15:00Z"))).toBe(Date.parse("2026-10-10T00:30:00Z"));
    // 開始が過去の「今から暇」の枠
    expect(initialRange({ startsAt: "2026-10-09T23:00:00Z", endsAt: "2026-10-10T02:00:00Z" }, now)).toEqual({
      startsAt: "2026-10-10T00:15:00.000Z",
      endsAt: "2026-10-10T02:00:00.000Z",
    });
    // 終わりかけの枠：調整すると30分未満（15分・長さ0）になるので null
    const late = Date.parse("2026-10-10T01:50:00Z");
    expect(initialRange({ startsAt: "2026-10-10T00:00:00Z", endsAt: "2026-10-10T02:15:00Z" }, late)).toBeNull();
    expect(initialRange({ startsAt: "2026-10-10T00:00:00Z", endsAt: "2026-10-10T02:00:00Z" }, late)).toBeNull();
    expect(initialRange({ startsAt: "2026-10-10T00:00:00Z", endsAt: "2026-10-10T02:30:00Z" }, late)).toEqual({
      startsAt: "2026-10-10T02:00:00.000Z",
      endsAt: "2026-10-10T02:30:00.000Z",
    });
    // まとめて24時間を超えた枠
    expect(initialRange({ startsAt: "2026-10-10T10:00:00Z", endsAt: "2026-10-11T14:00:00Z" }, now)).toEqual({
      startsAt: "2026-10-10T10:00:00.000Z",
      endsAt: "2026-10-11T10:00:00.000Z",
    });
  });

  it("状態は静かな文言で、断り・期限切れ・見送り・キャンセルに赤を使わない", () => {
    const of = (status: string, direction: "sent" | "received") =>
      statusText({ status: status as never, direction, counterProposal: null });
    expect(of("declined", "sent")).toBe("今回は難しいみたい");
    expect(of("declined", "received")).toBe("今回は難しいと返しました");
    expect(of("expired", "sent")).toBe("期限が過ぎました");
    expect(of("skipped", "sent")).toBe("見送りました");
    expect(of("skipped", "received")).toBe("見送りになりました");
    expect(of("cancelled", "received")).toBe("やっぱり難しくなりました");
    // 受け取った誘いは返事を急かさない（docs/specs/T-65-review-small-fixes.md「1.」）。送った誘いは「返事待ち」のまま
    expect(of("pending", "received")).toBe("届いています");
    expect(of("pending", "sent")).toBe("返事待ち");
    // 画面の「成立」は「決まった」（T-65「7.」）
    expect(of("confirmed", "sent")).toBe("決まった");
    expect(of("confirmed", "received")).toBe("決まった");
    expect(broadcastStatusText({ status: "decided" } as never)).toBe("決まった");
    expect(
      statusText({
        status: "counter_proposed",
        direction: "sent",
        counterProposal: { startsAt: "2026-10-10T11:00:00Z", endsAt: "2026-10-10T14:00:00Z" },
      }),
    ).toBe("別の時間が届いています");
    expect(statusText({ status: "counter_proposed", direction: "received", counterProposal: null })).toBe(
      "別の時間を返しました",
    );
  });


  it("isPresetSelected：開始と終了がプリセットと同じときだけ。終了の 24:00 は 00:00 とみなす（T-65「5.」）", () => {
    expect(isPresetSelected({ start: "19:00", end: "23:00" }, "19:00", "23:00")).toBe(true);
    expect(isPresetSelected({ start: "19:00", end: "23:00" }, "19:00", "22:00")).toBe(false);
    expect(isPresetSelected({ start: "19:00", end: "23:00" }, "18:45", "23:00")).toBe(false);
    expect(isPresetSelected({ start: "20:00", end: "24:00" }, "20:00", "00:00")).toBe(true);
    expect(isPresetSelected(undefined, "19:00", "23:00")).toBe(false);
  });

  it("別の時間が返った送信の誘いは、代わりの時間を大きく、最初の時間を小さく出す（T-46）", () => {
    const base = { startsAt: "2026-10-10T06:00:00Z", endsAt: "2026-10-10T08:00:00Z" };
    const counterProposal = { startsAt: "2026-10-10T04:00:00Z", endsAt: "2026-10-10T06:00:00Z" };
    expect(inviteTimes({ ...base, status: "counter_proposed", direction: "sent", counterProposal })).toEqual({
      when: "10/10（土） 13:00〜15:00",
      original: "最初の時間 15:00〜17:00",
    });
    // 代わりの時間が別の日なら、最初の時間にも日付を添える
    expect(
      inviteTimes({
        ...base,
        status: "counter_proposed",
        direction: "sent",
        counterProposal: { startsAt: "2026-10-11T04:00:00Z", endsAt: "2026-10-11T06:00:00Z" },
      }),
    ).toEqual({ when: "10/11（日） 13:00〜15:00", original: "最初の時間 10/10（土） 15:00〜17:00" });
    // 受信者・ほかの状態は誘いの時間だけ
    expect(inviteTimes({ ...base, status: "counter_proposed", direction: "received", counterProposal })).toEqual({
      when: "10/10（土） 15:00〜17:00",
      original: null,
    });
    expect(inviteTimes({ ...base, status: "confirmed", direction: "sent", counterProposal })).toEqual({
      when: "10/10（土） 15:00〜17:00",
      original: null,
    });
    expect(decideLabel(counterProposal)).toBe("13:00〜で決める");
  });
});

describe("「みんな」から誘う", () => {
  it("枠ごとに「この時間に誘う」を出し、終わりかけ（30分未満しか残らない）の枠には出さない", async () => {
    window.history.replaceState(null, "", "/");
    const slot = (startsAt: string, endsAt: string) => ({ friend, startsAt, endsAt, label: null, overlapsMine: false });
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/friend-availabilities": json({
        items: [
          slot("2026-10-09T23:00:00.000Z", "2026-10-10T00:15:00.000Z"),
          slot("2026-10-10T10:00:00.000Z", "2026-10-10T14:00:00.000Z"),
        ],
        nextCursor: null,
      }),
    });
    renderApp();
    const ending = (await screen.findByText(/08:00〜09:15/)).closest("li") as HTMLElement;
    expect(within(ending).queryByRole("link", { name: "この時間に誘う" })).toBeNull();
    const later = screen.getByText("19:00〜23:00").closest("li") as HTMLElement;
    expect(within(later).getByRole("link", { name: "この時間に誘う" })).toHaveAttribute(
      "href",
      `/invites/new?friend=${FRIEND_ID}&startsAt=2026-10-10T10%3A00%3A00.000Z&endsAt=2026-10-10T14%3A00%3A00.000Z`,
    );
  });
});

describe("誘いの作成", () => {
  const newPage = (search: string, over: Parameters<typeof mockFetch>[0] = {}) => {
    window.history.replaceState(null, "", `/invites/new${search}`);
    return mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/friends": json({
        items: [{ ...friend, sharesMyAvailability: true, friendsSince: "2026-10-07T00:00:00.000Z" }],
        nextCursor: null,
      }),
      "/api/v1/me/presets": presets,
      [`/api/v1/friends/${FRIEND_ID}/availabilities`]: json({
        items: [{ startsAt: "2026-10-10T10:00:00.000Z", endsAt: "2026-10-10T14:00:00.000Z", label: "night" }],
        nextCursor: null,
      }),
      ...over,
    });
  };

  it("「みんな」の枠から開くと、相手と時間が入り、「あそぼ」と出る。送ると詳細へ移る", async () => {
    const { calls } = newPage(
      `?friend=${FRIEND_ID}&startsAt=2026-10-10T10:00:00.000Z&endsAt=2026-10-10T14:00:00.000Z`,
      {
        "/api/v1/direct-invites": json(invite({ direction: "sent" }), 201),
        [`/api/v1/direct-invites/${INVITE_ID}`]: json(invite({ direction: "sent" })),
      },
    );
    renderApp();
    expect(await screen.findByText("あそぼ")).toBeVisible();
    // 相手は顔の列で選ばれている（docs/specs/T-66-invites-and-form.md「6.」）
    expect(screen.getByRole("radio", { name: "あき" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByLabelText("開始")).toHaveValue("19:00");
    expect(screen.getByLabelText("終了")).toHaveValue("23:00");
    // ひとことは「＋ 場所やひとことを足す」に畳まれている
    await userEvent.click(screen.getByRole("button", { name: "＋ 場所やひとことを足す" }));
    await userEvent.type(screen.getByLabelText("ひとこと（任意）"), "ごはん");
    await userEvent.click(screen.getByRole("button", { name: "誘う" }));
    await waitFor(() => expect(window.location.pathname).toBe(`/invites/${INVITE_ID}`));
    const post = calls.find((c) => c.url === "/api/v1/direct-invites" && c.init.method === "POST");
    expect(JSON.parse(String(post?.init.body))).toEqual({
      recipientId: FRIEND_ID,
      startsAt: "2026-10-10T10:00:00.000Z",
      endsAt: "2026-10-10T14:00:00.000Z",
      area: null,
      message: "ごはん",
      url: null,
      expiresIn: "until_start",
    });
  });

  // 時間帯のチップの選ばれた見た目（docs/specs/T-65-review-small-fixes.md「5.」）
  it("ここ暇の枠（19:00〜23:00）から開くと「夜」だけが選ばれた見た目。時刻を変えると外れ、チップを押すとそのチップが選ばれる", async () => {
    newPage(`?friend=${FRIEND_ID}&startsAt=2026-10-10T10:00:00.000Z&endsAt=2026-10-10T14:00:00.000Z`);
    renderApp();
    expect(await screen.findByText("あそぼ")).toBeVisible();
    const chip = (name: string) => screen.getByRole("button", { name });
    await waitFor(() => expect(chip("夜")).toHaveAttribute("aria-pressed", "true"));
    expect(chip("昼")).toHaveAttribute("aria-pressed", "false");
    expect(chip("夕方")).toHaveAttribute("aria-pressed", "false");
    fireEvent.change(screen.getByLabelText("終了"), { target: { value: "22:00" } });
    expect(chip("夜")).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(chip("昼"));
    expect(screen.getByLabelText("開始")).toHaveValue("11:00");
    expect(chip("昼")).toHaveAttribute("aria-pressed", "true");
    expect(chip("夜")).toHaveAttribute("aria-pressed", "false");
  });

  it("終了が 24:00 のプリセットも、押すと終了 00:00 になって選ばれた見た目", async () => {
    newPage(`?friend=${FRIEND_ID}`, {
      "/api/v1/me/presets": json({
        day: { start: "11:00", end: "15:00", label: "day" },
        evening: { start: "16:00", end: "19:00", label: "evening" },
        night: { start: "20:00", end: "24:00", label: "night" },
      }),
    });
    renderApp();
    const night = await screen.findByRole("button", { name: "夜" });
    await waitFor(() => expect(night).toHaveAttribute("aria-pressed", "false"));
    await userEvent.click(night);
    expect(screen.getByLabelText("終了")).toHaveValue("00:00");
    expect(night).toHaveAttribute("aria-pressed", "true");
  });

  it("プリセットを読み込むまでは読み込み中で、フォームを出さない（開始の初めの値に使うため。docs/specs/T-66-invites-and-form.md「6.」）", async () => {
    newPage(`?friend=${FRIEND_ID}&startsAt=2026-10-10T10:00:00.000Z&endsAt=2026-10-10T14:00:00.000Z`, {
      "/api/v1/me/presets": () => new Promise<Response>(() => {}),
    });
    renderApp();
    const sheet = await screen.findByRole("dialog", { name: "誘う" });
    expect(await within(sheet).findByRole("status", { name: "読み込み中" })).toBeVisible();
    expect(within(sheet).queryByRole("button", { name: "夜" })).toBeNull();
  });

  it("プリセットを読めないときは、今の初めの値（次の15分の区切りの1時間後から2時間）で開く", async () => {
    newPage(`?friend=${FRIEND_ID}`, { "/api/v1/me/presets": json({}, 500) });
    renderApp();
    expect(await screen.findByLabelText("開始")).toHaveValue("10:15");
    expect(screen.getByLabelText("終了")).toHaveValue("12:15");
  });

  it("送ると「送っています…」（押せない・灰色にしない）のあと、「✓ 送りました」を見せてから詳細へ置き換わる（シートは1つだけ。T-56 M-03）", async () => {
    stubReducedMotion(false);
    let respond: (r: Response) => void = () => {};
    newPage(`?friend=${FRIEND_ID}&startsAt=2026-10-10T10:00:00.000Z&endsAt=2026-10-10T14:00:00.000Z`, {
      "/api/v1/direct-invites": writesOnly(() => new Promise<Response>((resolve) => (respond = resolve))),
      [`/api/v1/direct-invites/${INVITE_ID}`]: json(invite({ direction: "sent" })),
    });
    renderApp();
    expect(await screen.findByText("あそぼ")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "誘う" }));
    const sending = await screen.findByRole("button", { name: "送っています…" });
    expect(sending).toBeEnabled();
    expect(sending).toHaveAttribute("aria-disabled", "true");
    expect(sending.className).toContain("bg-action");
    expect(sending.className).toContain("opacity-70");
    respond(new Response(JSON.stringify(invite({ direction: "sent" })), { status: 201, headers: { "Content-Type": "application/json" } }));
    expect(await screen.findByRole("button", { name: "送りました" })).toHaveTextContent("✓送りました");
    expect(window.location.pathname).toBe("/invites/new");
    await waitFor(() => expect(window.location.pathname).toBe(`/invites/${INVITE_ID}`));
    expect(await screen.findByRole("dialog", { name: "あきさんへの誘い" })).toBeVisible();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });

  it("「✓ 送りました」のあいだにシートを閉じたら、詳細へ移らない", async () => {
    stubReducedMotion(false);
    newPage(`?friend=${FRIEND_ID}&startsAt=2026-10-10T10:00:00.000Z&endsAt=2026-10-10T14:00:00.000Z`, {
      "/api/v1/direct-invites": json(invite({ direction: "sent" }), 201),
      "/api/v1/availabilities/everyone": json({ items: [], nextCursor: null }),
    });
    renderApp();
    expect(await screen.findByText("あそぼ")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "誘う" }));
    await screen.findByRole("button", { name: "送りました" });
    await userEvent.click(screen.getByRole("button", { name: "閉じる" }));
    // 閉じる動き（240＋50ms）と「✓ 送りました」の 500ms が過ぎても、詳細へは移らない
    await new Promise((r) => setTimeout(r, 700));
    expect(window.location.pathname).not.toBe(`/invites/${INVITE_ID}`);
    expect(window.location.pathname).not.toBe("/invites/new");
  });

  it("友達の詳細から開くと相手だけが入り、重ならない時間は「ここどう？」", async () => {
    newPage(`?friend=${FRIEND_ID}`);
    renderApp();
    expect(await screen.findByText("ここどう？")).toBeVisible();
    expect(screen.getByRole("radio", { name: "あき" })).toHaveAttribute("aria-checked", "true");
    // 初期値は今日の、今（東京 9:00）より後に始まる最初の時間帯プリセット（昼。docs/specs/T-66-invites-and-form.md「6.」）
    expect(screen.getByLabelText("開始")).toHaveValue("11:00");
    expect(screen.getByRole("button", { name: "今日" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "昼" })).toHaveAttribute("aria-pressed", "true");
  });

  it.each([
    [429, "今日はたくさん誘ったので、少し時間をおいてください"],
    [409, "同じ時間の誘いをもう送っています"],
    [404, "この友達には送れませんでした"],
    [400, "送れませんでした。これからの時間で、15分単位、30分以上24時間以内にしてください。文字数も確かめてください"],
  ])("送れなかったとき（%i）は静かな文言を出す", async (status, text) => {
    newPage(`?friend=${FRIEND_ID}`, { "/api/v1/direct-invites": json({}, status) });
    renderApp();
    await screen.findByText("ここどう？");
    await userEvent.click(screen.getByRole("button", { name: "誘う" }));
    const message = await screen.findByText(text);
    expect(message.className).not.toMatch(/red|rose/);
  });
});

describe("誘いの詳細と返答", () => {
  const detail = (routes: Parameters<typeof mockFetch>[0]) => {
    window.history.replaceState(null, "", `/invites/${INVITE_ID}`);
    return mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/direct-invites": empty,
      "/api/v1/meetups": empty,
      ...routes,
    });
  };

  it("内容とリンクのドメイン（punycode）を出し、「行く」で成立を表示する", async () => {
    const { calls } = detail({
      [`/api/v1/direct-invites/${INVITE_ID}`]: [json(invite()), json(invite({ status: "confirmed", meetupId: MEETUP_ID }))],
      [`/api/v1/direct-invites/${INVITE_ID}/responses`]: json(invite({ status: "confirmed", meetupId: MEETUP_ID })),
    });
    renderApp();
    // 詳細は後ろに誘いタブを出したシートで開く（docs/specs/T-11-design.md）
    const sheet = await screen.findByRole("dialog", { name: "あきさんからの誘い" });
    expect(within(sheet).getByRole("heading", { name: "あき" })).toBeVisible();
    expect(within(sheet).getByText("あそぼ")).toBeVisible();
    expect(within(sheet).getByText("10/10（土） 19:00〜23:00")).toBeVisible();
    expect(screen.getByRole("link", { name: "xn--pple-43d.com" })).toHaveAttribute("rel", "noopener noreferrer nofollow");
    await userEvent.click(screen.getByRole("button", { name: "行く" }));
    expect(await within(sheet).findByText("決まった")).toBeVisible();
    expect(await screen.findByRole("link", { name: "決まった予定を見る" })).toHaveAttribute("href", `/meetups/${MEETUP_ID}`);
    const post = calls.find((c) => c.url.endsWith("/responses"));
    expect(JSON.parse(String(post?.init.body))).toEqual({ response: "accept" });
  });

  it("返答は押したらすぐ表示を変え、失敗したら戻して静かな文言を出す", async () => {
    let fail: (r: Response) => void = () => {};
    detail({
      [`/api/v1/direct-invites/${INVITE_ID}`]: json(invite()),
      [`/api/v1/direct-invites/${INVITE_ID}/responses`]: () => new Promise<Response>((resolve) => (fail = resolve)),
    });
    const user = fakeTimersAt("2026-10-10T00:00:00Z");
    renderApp();
    await user.click(await screen.findByRole("button", { name: "今回は難しい" }));
    expect(await screen.findByText("今回は難しいと返しました")).toBeVisible();
    expect(screen.queryByRole("button", { name: "行く" })).toBeNull();
    // 「今回は難しい」は5秒待ってから送る（docs/specs/T-106-undo-decline.md）
    await passDeferredSend();
    fail(new Response(null, { status: 503 }));
    expect(await screen.findByText("送れませんでした。もう一度お試しください")).toBeVisible();
    expect(await screen.findByRole("button", { name: "行く" })).toBeVisible();
  });

  it("別の時間なら：代わりの時間を送る（T-67「1.」）", async () => {
    const { calls } = detail({
      [`/api/v1/direct-invites/${INVITE_ID}`]: json(invite()),
      [`/api/v1/direct-invites/${INVITE_ID}/responses`]: json(invite({ status: "counter_proposed" })),
    });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "別の時間なら" }));
    const start = screen.getByLabelText("開始");
    await userEvent.clear(start);
    await userEvent.type(start, "20:00");
    await userEvent.click(screen.getByRole("button", { name: "この時間で返す" }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith("/responses"))).toBe(true));
    const post = calls.find((c) => c.url.endsWith("/responses"));
    expect(JSON.parse(String(post?.init.body))).toEqual({
      response: "counter",
      startsAt: "2026-10-10T11:00:00.000Z",
      endsAt: "2026-10-10T14:00:00.000Z",
    });
  });

  it("送信者には、返ってきた別の時間に「決める」「見送る」を出す", async () => {
    detail({
      [`/api/v1/direct-invites/${INVITE_ID}`]: json(
        invite({
          direction: "sent",
          status: "counter_proposed",
          counterProposal: { startsAt: "2026-10-10T11:00:00.000Z", endsAt: "2026-10-10T14:00:00.000Z" },
        }),
      ),
    });
    renderApp();
    expect(await screen.findByText("別の時間が届いています", { exact: true })).toBeVisible();
    // 決める時間（代わりの時間）を大きく、最初の時間を小さく出し、決めるボタンにも時刻を入れる（T-46）
    expect(screen.getByText("10/10（土） 20:00〜23:00")).toBeVisible();
    expect(screen.getByText("最初の時間 19:00〜23:00")).toBeVisible();
    expect(screen.getByRole("button", { name: "20:00〜で決める" })).toBeVisible();
    // 見出しの2行め（種類）も1行で切り詰める（T-46）
    expect(screen.getByText("あそぼ")).toHaveClass("truncate");
    expect(screen.getByRole("button", { name: "見送る" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "行く" })).toBeNull();
  });

  // 初めての人が止まるところ（docs/specs/T-67-first-time-copy.md「1.」「6.」「8.」）
  it("受け取った誘いの返事は「行く」「今回は難しい」「別の時間なら」。押すと「別の時間を返す」と「この時間で返す」（T-67「1.」）", async () => {
    detail({ [`/api/v1/direct-invites/${INVITE_ID}`]: json(invite()) });
    renderApp();
    const other = await screen.findByRole("button", { name: "別の時間なら" });
    expect(screen.getByRole("button", { name: "行く" })).toBeVisible();
    expect(screen.getByRole("button", { name: "今回は難しい" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "この時間なら" })).toBeNull();
    await userEvent.click(other);
    expect(screen.getByText("別の時間を返す")).toBeVisible();
    expect(screen.getByRole("button", { name: "この時間で返す" })).toBeVisible();
  });

  it.each([
    { kind: "asobo", note: "あなたのここ暇の時間です", other: "ここ暇の外の時間です" },
    { kind: "kokodou", note: "ここ暇の外の時間です", other: "あなたのここ暇の時間です" },
  ])("受け取った「$kind」の詳細の日時の下に「$note」（T-67「6.」）", async ({ kind, note, other }) => {
    detail({ [`/api/v1/direct-invites/${INVITE_ID}`]: json(invite({ kind })) });
    renderApp();
    const line = await screen.findByText(note);
    expect(line).toHaveClass("text-s", "text-ink-muted");
    // 日時のすぐ下
    expect(line.previousElementSibling).toHaveTextContent("10/10（土） 19:00〜23:00");
    expect(screen.queryByText(other)).toBeNull();
  });

  it("送った誘いには種類の説明を出さない。返事待ちのときだけ「返事が来たら、お知らせします」（T-67「6.」「8.」）", async () => {
    detail({
      [`/api/v1/direct-invites/${INVITE_ID}`]: json(invite({ direction: "sent" })),
    });
    renderApp();
    const line = await screen.findByText("返事が来たら、お知らせします");
    expect(line).toHaveClass("text-s", "text-ink-muted");
    expect(line.previousElementSibling).toHaveTextContent("10/10（土） 19:00〜23:00");
    expect(screen.queryByText("あなたのここ暇の時間です")).toBeNull();
    expect(screen.queryByText("ここ暇の外の時間です")).toBeNull();
  });

  it.each(["counter_proposed", "declined", "expired", "skipped"])(
    "送った誘いが %s なら「返事が来たら、お知らせします」を出さない（T-67「8.」）",
    async (status) => {
      detail({
        [`/api/v1/direct-invites/${INVITE_ID}`]: json(
          invite({
            direction: "sent",
            status,
            counterProposal: status === "counter_proposed" ? { startsAt: "2026-10-10T11:00:00.000Z", endsAt: "2026-10-10T14:00:00.000Z" } : null,
          }),
        ),
      });
      renderApp();
      await screen.findByRole("heading", { name: "あきさんへ" });
      expect(screen.queryByText("返事が来たら、お知らせします")).toBeNull();
    },
  );

  it("受け取った誘いの返事待ちにも「返事が来たら、お知らせします」は出さない（T-67「8.」）", async () => {
    detail({ [`/api/v1/direct-invites/${INVITE_ID}`]: json(invite()) });
    renderApp();
    await screen.findByText("あなたのここ暇の時間です");
    expect(screen.queryByText("返事が来たら、お知らせします")).toBeNull();
  });
});

describe("誘いタブと成立した予定", () => {
  // 空の状態の絵は、下のタブの「誘い」と同じ絵を56pxで（docs/specs/T-67-first-time-copy.md「12.」）
  it.each([
    { tab: "received", title: "まだ誘いは届いていません" },
    { tab: "sent", title: "まだ誘っていません" },
    { tab: "meetups", title: "これからの決まった予定はありません" },
  ])("$tab の一覧が空なら「$title」と「誘い」の絵（T-67「12.」）", async ({ tab, title }) => {
    window.history.replaceState(null, "", `/invites?tab=${tab}`);
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/direct-invites": empty,
      "/api/v1/broadcasts": empty,
      "/api/v1/meetups": empty,
    });
    renderApp();
    const icon = (await screen.findByText(title)).parentElement?.querySelector("svg");
    expect(icon).toHaveAttribute("width", "56");
    expect(icon?.innerHTML).toContain("m4 7 8 6 8-6");
  });

  it("送信の一覧に状態を静かに出す", async () => {
    window.history.replaceState(null, "", "/invites?tab=sent");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/direct-invites": json({ items: [invite({ direction: "sent", status: "declined" })], nextCursor: null }),
    });
    renderApp();
    const list = await screen.findByRole("list", { name: "送信した誘い" });
    expect(await within(list).findByText("今回は難しいみたい")).toBeVisible();
    expect(within(list).getByText("あきさんへ")).toBeVisible();
    expect(within(list).getByText("あそぼ")).toBeVisible();
  });

  it("別の時間が返った送信の誘いのカード：バッジは状態の語だけ、代わりの時間を大きく、最初の時間を小さく（T-46）", async () => {
    window.history.replaceState(null, "", "/invites?tab=sent");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/direct-invites": json({
        items: [
          invite({
            direction: "sent",
            kind: "kokodou",
            status: "counter_proposed",
            counterProposal: { startsAt: "2026-10-10T11:00:00.000Z", endsAt: "2026-10-10T14:00:00.000Z" },
          }),
        ],
        nextCursor: null,
      }),
    });
    renderApp();
    const list = await screen.findByRole("list", { name: "送信した誘い" });
    const badge = await within(list).findByText("別の時間が届いています", { exact: true });
    expect(badge).toHaveAttribute("data-tone", "lamp");
    expect(within(list).getByText("10/10（土） 20:00〜23:00")).toBeVisible();
    expect(within(list).getByText("最初の時間 19:00〜23:00")).toBeVisible();
    expect(within(list).queryByText(/別の時間が届いています：/)).toBeNull();
    // 宛先の名前と種類は1行で切り詰める（バッジに押されて縦に並ばない）
    expect(within(list).getByText("あきさんへ")).toHaveClass("truncate");
    expect(within(list).getByText("ここどう？")).toHaveClass("truncate");
  });

  it("やっぱり難しい：押したらすぐキャンセルを表示する", async () => {
    window.history.replaceState(null, "", `/meetups/${MEETUP_ID}`);
    const meetup = {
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
    };
    const { calls } = mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      [`/api/v1/meetups/${MEETUP_ID}`]: [json(meetup), json({ ...meetup, status: "cancelled" })],
      [`/api/v1/meetups/${MEETUP_ID}/cancel`]: json({ ...meetup, status: "cancelled" }),
      "/api/v1/meetups": empty,
      "/api/v1/direct-invites": empty,
    });
    const user = fakeTimersAt("2026-10-10T00:00:00Z");
    renderApp();
    await user.click(await screen.findByRole("button", { name: "やっぱり難しい" }));
    expect(await screen.findByText("やっぱり難しくなりました")).toBeVisible();
    // 送るのは5秒後（docs/specs/T-106-undo-decline.md）
    expect(calls.some((c) => c.url.endsWith("/cancel"))).toBe(false);
    await passDeferredSend();
    await waitFor(() => expect(calls.some((c) => c.url.endsWith("/cancel"))).toBe(true));
  });
});

describe("誘いタブの切り替えと詳細の見出し（docs/specs/T-56-motion.md「M-08」「V-1」）", () => {
  it("白い板は1枚で、?tab= に合わせた番号の位置に滑る。URL と aria-current は今のまま", async () => {
    window.history.replaceState(null, "", "/invites?tab=sent");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/direct-invites": empty,
      "/api/v1/broadcasts": empty,
      "/api/v1/meetups": empty,
    });
    renderApp();
    await waitForShellGone();
    const segments = await screen.findByRole("navigation", { name: "誘いの一覧" });
    const plates = within(segments).getAllByTestId("segment-plate");
    expect(plates).toHaveLength(1);
    const plate = plates[0] as HTMLElement;
    expect(plate).toHaveAttribute("aria-hidden", "true");
    expect(plate.style.transform).toBe("translateX(calc(1 * (100% + 0.25rem)))");
    expect(plate.className).toMatch(/transition-transform duration-\(--duration-base\) ease-out/);
    // 項目のリンクには白い板の色・影を付けない（板は1枚だけ）
    for (const link of within(segments).getAllByRole("link")) expect(link.className).not.toMatch(/bg-surface|shadow-card/);
    expect(within(segments).getByRole("link", { name: "送信" })).toHaveAttribute("aria-current", "page");
    await userEvent.click(within(segments).getByRole("link", { name: "決まった" }));
    expect(window.location.search).toBe("?tab=meetups");
    await waitFor(() => expect(plate.style.transform).toBe("translateX(calc(3 * (100% + 0.25rem)))"));
    expect(within(segments).getByRole("link", { name: "決まった" })).toHaveAttribute("aria-current", "page");
    expect(within(segments).getByRole("link", { name: "送信" })).not.toHaveAttribute("aria-current");
  });

  it("切り替えた中身はフェードで入る（FadeIn。止まった形が最終形）", async () => {
    window.history.replaceState(null, "", "/invites?tab=sent");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/direct-invites": json({ items: [invite({ direction: "sent" })], nextCursor: null }),
    });
    renderApp();
    const list = await screen.findByRole("list", { name: "送信した誘い" });
    expect(list.parentElement).toHaveClass("kh-fade");
    expect(list.parentElement?.className).not.toMatch(/opacity-0/);
  });

  it("受信の誘いの詳細：バッジは名前の行ではなく、種類の文字の行に置く", async () => {
    window.history.replaceState(null, "", `/invites/${INVITE_ID}`);
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/direct-invites": empty,
      "/api/v1/meetups": empty,
      [`/api/v1/direct-invites/${INVITE_ID}`]: json(invite()),
    });
    renderApp();
    const sheet = await screen.findByRole("dialog", { name: "あきさんからの誘い" });
    const name = within(sheet).getByRole("heading", { name: "あき" });
    const kind = within(sheet).getByText("あそぼ");
    const badge = within(sheet).getByText("届いています");
    // 種類の文字とバッジが同じ行（名前の下）。名前の行の並び（アバター・名前と種類・…）にはバッジを置かない
    expect(badge.parentElement).toBe(kind.parentElement);
    expect(kind.parentElement?.parentElement).toBe(name.parentElement);
    const firstRow = name.parentElement?.parentElement as HTMLElement;
    expect([...firstRow.children]).not.toContain(badge);
  });
});

// 学生の時間帯（docs/specs/T-41-student-presets.md「振る舞い 4.」）
describe("誘いの作成のプリセットのボタン（T-41）", () => {
  it("ボタンの文字は今の各行の名前で、押すとその行の時刻が入る", async () => {
    window.history.replaceState(null, "", "/invites/new");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/friends": json({ items: [], nextCursor: null }),
      "/api/v1/me/presets": json({
        day: { start: "12:00", end: "13:00", label: "lunch_break" },
        evening: { start: "16:15", end: "19:00", label: "after_4th_period" },
        night: { start: "19:00", end: "23:00", label: "night" },
      }),
    });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "4限のあと" }));
    expect(screen.getByLabelText("開始")).toHaveValue("16:15");
    expect(screen.getByLabelText("終了")).toHaveValue("19:00");
    expect(screen.getByRole("button", { name: "昼休み" })).toBeVisible();
    expect(screen.getByRole("button", { name: "夜" })).toBeVisible();
  });
});
