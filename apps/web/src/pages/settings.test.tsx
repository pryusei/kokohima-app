import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { json, mockFetch, renderApp, tokenBody } from "../test/helpers";

// 設定（docs/specs/T-11-design.md「画面のつながり」）：トップ・時間帯プリセット・アカウント

const presets = { day: { start: "11:00", end: "15:00", label: "day" }, evening: { start: "16:00", end: "19:00", label: "evening" }, night: { start: "19:00", end: "23:00", label: "night" } };
const me = (displayName: string | null) => ({ id: "6f1c1f9e-6c2a-4c55-9b7e-2d1f0b0c4a11", displayName, avatarUrl: null });

beforeEach(() => tokenStore.clear());
afterEach(() => vi.unstubAllGlobals());

describe("設定", () => {
  it("友達タブの「設定」からトップを開き、各設定への入口を出す", async () => {
    window.history.replaceState(null, "", "/friends");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/friends": json({ items: [], nextCursor: null }),
      "/api/v1/invite-links": json({ items: [], nextCursor: null }),
      "/api/v1/me": json(me("ゆう")),
      "/api/v1/calendar/connections": json({ google: { status: "connected", connectedAt: "2026-10-01T00:00:00.000Z" } }),
    });
    renderApp();
    await userEvent.click(await screen.findByRole("link", { name: /設定/ }));
    expect(await screen.findByRole("heading", { name: "設定", level: 1 })).toBeVisible();
    expect(await screen.findByText("ゆう")).toBeVisible();
    expect(screen.getByRole("link", { name: /カレンダー連携/ })).toHaveAttribute("href", "/settings/calendar");
    expect(await screen.findByText("Google 連携中")).toBeVisible();
    expect(screen.getByRole("link", { name: /時間帯プリセット/ })).toHaveAttribute("href", "/settings/presets");
    expect(screen.getByRole("link", { name: /お知らせの設定/ })).toHaveAttribute("href", "/settings/notifications");
    expect(screen.getByRole("link", { name: /^アカウント/ })).toHaveAttribute("href", "/settings/account");
    expect(screen.getByRole("link", { name: /アプリとして使う/ })).toHaveAttribute("href", "/settings/install");
  });

  it("「アプリとして使う」：設定から開き、追加の案内を出す（T-25）", async () => {
    window.history.replaceState(null, "", "/settings/install");
    mockFetch({ "/api/v1/auth/refresh": json(tokenBody()), "/api/v1/notifications/unread-count": json({ count: 0 }) });
    renderApp();
    expect(await screen.findByRole("heading", { name: "アプリとして使う", level: 1 })).toBeVisible();
    expect(screen.getByText(/ホーム画面に追加/)).toBeVisible();
  });

  it("時間帯プリセット：境界を変えて保存する（ここ暇タブから移した）", async () => {
    window.history.replaceState(null, "", "/settings/presets");
    const changed = { ...presets, night: { start: "20:00", end: "23:00", label: "night" } };
    const { calls } = mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/me/presets": [json(presets), json(changed)],
    });
    renderApp();
    const start = await screen.findByLabelText("3つめの時間帯の開始");
    // 変えるまでは押せない（T-54）
    expect(screen.getByRole("button", { name: "時間帯を保存" })).toBeDisabled();
    await userEvent.clear(start);
    await userEvent.type(start, "20:00");
    await userEvent.click(screen.getByRole("button", { name: "時間帯を保存" }));
    // ボタンそのものが「✓ 保存しました」になる。読み上げはボタンの外の status
    expect(await screen.findByRole("button", { name: "保存しました" })).toBeDisabled();
    expect(screen.getByText("保存しました", { selector: "[role=status]" })).toBeInTheDocument();
    const put = calls.find((c) => c.init.method === "PUT");
    expect(JSON.parse(String(put?.init.body))).toEqual(changed);
  });

  describe("保存のボタンが約2秒で元に戻る（T-54）", () => {
    beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
    afterEach(() => vi.useRealTimers());

    it("時間帯プリセット：元に戻ると、保存した値が今の値なので押せない", async () => {
      window.history.replaceState(null, "", "/settings/presets");
      const changed = { ...presets, night: { start: "20:00", end: "23:00", label: "night" } };
      mockFetch({ "/api/v1/auth/refresh": json(tokenBody()), "/api/v1/me/presets": [json(presets), json(changed)] });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderApp();
      const start = await screen.findByLabelText("3つめの時間帯の開始");
      await user.clear(start);
      await user.type(start, "20:00");
      await user.click(screen.getByRole("button", { name: "時間帯を保存" }));
      expect(await screen.findByRole("button", { name: "保存しました" })).toBeVisible();
      act(() => vi.advanceTimersByTime(2000));
      expect(screen.getByRole("button", { name: "時間帯を保存" })).toBeDisabled();
      expect(screen.queryByText("保存しました")).toBeNull();
    });

    it("表示名：元に戻ると押せない。また変えると押せる", async () => {
      window.history.replaceState(null, "", "/settings/account");
      mockFetch({ "/api/v1/auth/refresh": json(tokenBody()), "/api/v1/me": [json(me("ゆう")), json(me("ゆうき"))] });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderApp();
      const section = (await screen.findByRole("heading", { name: "表示名" })).closest("section") as HTMLElement;
      const input = await within(section).findByLabelText("表示名");
      await user.clear(input);
      await user.type(input, "ゆうき");
      await user.click(within(section).getByRole("button", { name: "保存する" }));
      expect(await within(section).findByRole("button", { name: "保存しました" })).toBeVisible();
      act(() => vi.advanceTimersByTime(2000));
      expect(within(section).getByRole("button", { name: "保存する" })).toBeDisabled();
      await user.type(input, "ち");
      expect(within(section).getByRole("button", { name: "保存する" })).toBeEnabled();
    });
  });

  it("アカウント：表示名を変える（友達タブから移した）", async () => {
    window.history.replaceState(null, "", "/settings/account");
    const { calls } = mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/me": [json(me("ゆう")), json(me("ゆうき"))],
    });
    renderApp();
    const section = (await screen.findByRole("heading", { name: "表示名" })).closest("section") as HTMLElement;
    const input = await within(section).findByLabelText("表示名");
    expect(input).toHaveValue("ゆう");
    // 今の名前のまま・前後に空白を足しただけ・空白だけのあいだは押せない（T-54、T-31）
    const button = within(section).getByRole("button", { name: "保存する" });
    expect(button).toBeDisabled();
    await userEvent.type(input, "  ");
    expect(button).toBeDisabled();
    await userEvent.clear(input);
    await userEvent.type(input, "   ");
    expect(button).toBeDisabled();
    await userEvent.clear(input);
    await userEvent.type(input, "ゆうき");
    expect(button).toBeEnabled();
    await userEvent.click(button);
    await waitFor(() => expect(calls.some((c) => c.url === "/api/v1/me" && c.init.method === "PATCH")).toBe(true));
    const patch = calls.find((c) => c.init.method === "PATCH");
    expect(JSON.parse(String(patch?.init.body))).toEqual({ displayName: "ゆうき" });
    // 保存してもフォームは作り直されず、ボタンが「✓ 保存しました」になり、入力した値が残る
    const saved = await within(section).findByRole("button", { name: "保存しました" });
    expect(saved).toBeDisabled();
    // 「✓ 保存しました」は操作の墨色（成立の青緑は成立だけ。T-56 M-03）
    expect(saved.className).toContain("text-action");
    expect(saved.className).not.toContain("bg-meet-soft");
    expect(within(section).getByText("保存しました", { selector: "[role=status]" })).toBeInTheDocument();
    expect(within(section).getByLabelText("表示名")).toHaveValue("ゆうき");
  });

  describe("アカウント：新しい端末のログインのお知らせから開いたとき（docs/specs/T-11-design.md「画面のつながり」）", () => {
    const NOTICE = "新しい端末でのログインのお知らせから開きました。心当たりがなければ、「すべての端末からログアウト」を押してください。";
    let scrolled: HTMLElement[] = [];
    let scrollArgs: unknown[] = [];
    beforeEach(() => {
      scrolled = [];
      scrollArgs = [];
      Element.prototype.scrollIntoView = vi.fn(function (this: HTMLElement, arg?: unknown) {
        scrolled.push(this);
        scrollArgs.push(arg);
      });
    });
    afterEach(() => {
      Reflect.deleteProperty(Element.prototype, "scrollIntoView");
    });
    const open = (url: string) => {
      window.history.replaceState(null, "", url);
      mockFetch({ "/api/v1/auth/refresh": json(tokenBody()), "/api/v1/me": json(me("ゆう")) });
      renderApp();
    };

    it("?from=new_login なら、ログアウトの節に説明を出し、その節へスクロールする。フォーカスは動かさない", async () => {
      open("/settings/account?from=new_login");
      const section = (await screen.findByRole("heading", { name: "ログアウト" })).closest("section") as HTMLElement;
      expect(within(section).getByText(NOTICE)).toBeVisible();
      await waitFor(() => expect(scrolled).toEqual([section]));
      expect(section).not.toContainElement(document.activeElement as HTMLElement);
      // 説明は静かな文で、警告の色を使わない
      expect(within(section).getByText(NOTICE).className).not.toMatch(/red|rose|error|danger|warn/);
    });

    it("スクロールの動きは prefersReducedMotion() で決まる：matchMedia がなければ auto、動きを止めない設定なら smooth（docs/specs/T-56-motion.md「0-3.」）", async () => {
      open("/settings/account?from=new_login");
      await waitFor(() => expect(scrollArgs).toEqual([{ block: "start", behavior: "auto" }]));
    });

    it("動きを止めない設定では smooth でスクロールする", async () => {
      vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} }));
      open("/settings/account?from=new_login");
      await waitFor(() => expect(scrollArgs).toEqual([{ block: "start", behavior: "smooth" }]));
    });

    it.each(["/settings/account", "/settings/account?from=other"])("%s では説明を出さず、スクロールしない", async (url) => {
      open(url);
      await screen.findByRole("heading", { name: "ログアウト" });
      expect(screen.queryByText(NOTICE)).toBeNull();
      expect(scrolled).toEqual([]);
    });
  });
});

// 学生の時間帯（docs/specs/T-41-student-presets.md「振る舞い 1.」）
describe("時間帯プリセットの名前と組（T-41）", () => {
  const university = {
    day: { start: "12:00", end: "13:00", label: "lunch_break" },
    evening: { start: "16:15", end: "19:00", label: "after_4th_period" },
    night: { start: "19:00", end: "23:00", label: "night" },
  };
  const openPresets = (responses = [json(presets), json(university)]) => {
    window.history.replaceState(null, "", "/settings/presets");
    const mock = mockFetch({ "/api/v1/auth/refresh": json(tokenBody()), "/api/v1/me/presets": responses });
    renderApp();
    return mock;
  };
  const nameSelect = (ordinal: string) => screen.findByRole("combobox", { name: `${ordinal}の時間帯の名前` });

  it("組を押すと3行が入れ替わり（まだ送らない）、保存で名前と時刻を送る。組の名前は送らない", async () => {
    const { calls } = openPresets();
    await nameSelect("1つめ");
    await userEvent.click(screen.getByRole("button", { name: "大学" }));
    expect(calls.some((c) => c.init.method === "PUT")).toBe(false);
    expect(await nameSelect("1つめ")).toHaveDisplayValue("昼休み");
    expect(await nameSelect("2つめ")).toHaveDisplayValue("4限のあと");
    expect(await nameSelect("3つめ")).toHaveDisplayValue("夜");
    expect(screen.getByLabelText("2つめの時間帯の開始")).toHaveValue("16:15");
    expect(screen.getByLabelText("2つめの時間帯の終了")).toHaveValue("19:00");
    await userEvent.click(screen.getByRole("button", { name: "時間帯を保存" }));
    expect(await screen.findByRole("button", { name: "保存しました" })).toBeDisabled();
    const put = calls.find((c) => c.init.method === "PUT");
    expect(JSON.parse(String(put?.init.body))).toEqual(university);
  });

  it("高校の組：昼・放課後・部活のあと", async () => {
    openPresets();
    await nameSelect("1つめ");
    await userEvent.click(screen.getByRole("button", { name: "高校" }));
    expect(await nameSelect("1つめ")).toHaveDisplayValue("昼");
    expect(await nameSelect("2つめ")).toHaveDisplayValue("放課後");
    expect(await nameSelect("3つめ")).toHaveDisplayValue("部活のあと");
    expect(screen.getByLabelText("2つめの時間帯の開始")).toHaveValue("15:30");
    expect(screen.getByLabelText("3つめの時間帯の終了")).toHaveValue("20:30");
  });

  it("名前を選ぶとその名前の時刻が入り、そのあと変えられる。名前だけ変えても保存のボタンを押せる", async () => {
    const { calls } = openPresets();
    const second = await nameSelect("2つめ");
    expect(screen.getByRole("button", { name: "時間帯を保存" })).toBeDisabled();
    await userEvent.selectOptions(second, "after_4th_period");
    expect(screen.getByLabelText("2つめの時間帯の開始")).toHaveValue("16:15");
    expect(screen.getByLabelText("2つめの時間帯の終了")).toHaveValue("19:00");
    expect(screen.getByRole("button", { name: "時間帯を保存" })).toBeEnabled();
    // 時刻を夕方のときと同じに戻しても、名前が違うので押せる
    const start = screen.getByLabelText("2つめの時間帯の開始");
    await userEvent.clear(start);
    await userEvent.type(start, "16:00");
    expect(screen.getByRole("button", { name: "時間帯を保存" })).toBeEnabled();
    await userEvent.click(screen.getByRole("button", { name: "時間帯を保存" }));
    await waitFor(() => expect(calls.some((c) => c.init.method === "PUT")).toBe(true));
    const put = calls.find((c) => c.init.method === "PUT");
    expect(JSON.parse(String(put?.init.body)).evening).toEqual({ start: "16:00", end: "19:00", label: "after_4th_period" });
  });

  it("他の行で使っている名前は、選択肢に出すが選べない", async () => {
    openPresets();
    const first = await nameSelect("1つめ");
    const option = (name: string) => within(first).getByRole("option", { name }) as HTMLOptionElement;
    expect(option("夕方").disabled).toBe(true);
    expect(option("夜").disabled).toBe(true);
    expect(option("昼").disabled).toBe(false);
    expect(option("バイトのあと").disabled).toBe(false);
    expect(within(first).getAllByRole("option")).toHaveLength(10);
  });

  it("各行は2段で、読み上げの名前は名前を変えても同じ。説明の1行を出す", async () => {
    openPresets();
    const second = await nameSelect("2つめ");
    await userEvent.selectOptions(second, "after_school");
    expect(await nameSelect("2つめ")).toHaveDisplayValue("放課後");
    expect(screen.getByLabelText("2つめの時間帯の開始")).toBeInTheDocument();
    expect(screen.getByLabelText("2つめの時間帯の終了")).toBeInTheDocument();
    expect(screen.getAllByTestId("preset-times")).toHaveLength(3);
    expect(screen.getByText("時間割は学校ごとに違うので、時刻は自分に合わせて変えてください。")).toBeVisible();
    expect(screen.getByText("変えても、すでにあるここ暇とくり返しの時刻と名前は変わりません。")).toBeVisible();
  });

  it("設定の一覧の右の値は今の3つの名前。読み込む前と読めないときは値を出さない", async () => {
    window.history.replaceState(null, "", "/settings");
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/me": json(me("ゆう")),
      "/api/v1/calendar/connections": json({ google: { status: "none", connectedAt: null } }),
      "/api/v1/me/presets": async () => {
        await gate;
        return json(university)();
      },
    });
    renderApp();
    const link = await screen.findByRole("link", { name: /時間帯プリセット/ });
    expect(link).not.toHaveTextContent("昼");
    release();
    await waitFor(() => expect(link).toHaveTextContent("昼休み・4限のあと・夜"));
  });

  it("設定の一覧：読めないときは値を出さない", async () => {
    window.history.replaceState(null, "", "/settings");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/me": json(me("ゆう")),
      "/api/v1/calendar/connections": json({ google: { status: "none", connectedAt: null } }),
      "/api/v1/me/presets": json({}, 500),
    });
    renderApp();
    const link = await screen.findByRole("link", { name: /時間帯プリセット/ });
    await waitFor(() => expect(screen.getByText("連携していません")).toBeVisible());
    expect(link).toHaveTextContent(/^時間帯プリセット›$/);
  });
});
