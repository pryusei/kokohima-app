import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { json, mockFetch, renderApp, tokenBody, type Route } from "../test/helpers";

// くり返しを曜日をまとめて入れる・週の帯の「毎週この時間にする」（docs/specs/T-109-recurrence-multi-weekday.md「テスト計画」）
// 時計は 2026-10-10T00:00:00Z（東京は土曜 09:00）。今日は 10/10（土）

const SLOT_ID = "33333333-3333-4333-8333-333333333333";
const RULE_ID = "44444444-4444-4444-8444-444444444444";
const empty = json({ items: [], nextCursor: null });
const presets = json({
  day: { start: "11:00", end: "15:00", label: "day" },
  evening: { start: "16:00", end: "19:00", label: "evening" },
  night: { start: "19:00", end: "23:00", label: "night" },
});

/** 作ったくり返しの応答（id は曜日ごとに変える） */
const ruleOf = (weekday: number) => ({
  id: `44444444-4444-4444-8444-44444444444${weekday}`,
  weekday,
  start: "19:00",
  end: "23:00",
  label: "night",
  presetLabel: "night",
  timezone: "Asia/Tokyo",
  exceptions: [],
  createdAt: "2026-10-10T00:00:00.000Z",
});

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

const tab = (over: Record<string, Route | Route[]> = {}) => {
  window.history.replaceState(null, "", "/availability");
  return mockFetch({
    "/api/v1/auth/refresh": json(tokenBody()),
    "/api/v1/me/presets": presets,
    "/api/v1/availabilities": empty,
    "/api/v1/recurrence-rules": empty,
    "/api/v1/calendar/connections": json({ google: { status: "none", connectedAt: null } }),
    "/api/v1/wishes": empty,
    "/api/v1/wish-suggestions/quota": json({ limit: 0, remaining: 0 }),
    ...over,
  });
};

type Calls = { url: string; init: RequestInit }[];
const sent = (calls: Calls, method: string, url: string) => calls.filter((c) => c.init.method === method && c.url === url);
const rulePosts = (calls: Calls) => sent(calls, "POST", "/api/v1/recurrence-rules");
const bodyOf = (call: Calls[number] | undefined) => JSON.parse(String(call?.init.body)) as unknown;
const keyOf = (call: Calls[number] | undefined) => new Headers(call?.init.headers).get("Idempotency-Key");

/** POST は曜日ごとに answer の答えを返し、GET は空の一覧 */
const rules = (answer: (weekday: number) => Response): Route => ({ init }) => {
  if (init.method !== "POST") return empty();
  const { weekday } = JSON.parse(String(init.body)) as { weekday: number };
  return answer(weekday);
};

async function openAdd() {
  renderApp();
  await userEvent.click(await screen.findByRole("button", { name: /^くり返し/ }));
  await userEvent.click(within(screen.getByRole("dialog", { name: "くり返し" })).getByRole("button", { name: "＋ くり返しを追加する" }));
  return screen.getByRole("dialog", { name: "くり返しを追加" });
}

const chip = (sheet: HTMLElement, name: string) => within(sheet).getByRole("button", { name });
const pressedDays = (sheet: HTMLElement) =>
  within(within(sheet).getByRole("group", { name: "曜日（いくつでも）" }))
    .queryAllByRole("button", { pressed: true })
    .map((b) => b.textContent);

describe("くり返しの追加：曜日をいくつでも選ぶ", () => {
  it("曜日は月〜日のチップと「平日」「土日」。最初は何も選ばず、送れない", async () => {
    tab();
    const sheet = await openAdd();
    const group = within(sheet).getByRole("group", { name: "曜日（いくつでも）" });
    expect(within(group).getAllByRole("button").map((b) => b.textContent)).toEqual(["月", "火", "水", "木", "金", "土", "日", "平日", "土日"]);
    expect(pressedDays(sheet)).toEqual([]);
    expect(within(sheet).getByRole("button", { name: "曜日を選んでください" })).toBeDisabled();
    // 1行の曜日のチップも押せる大きさ（高さ44px）
    expect(chip(sheet, "月").className).toMatch(/\bmin-h-11\b/);
  });

  it("「平日」で月〜金、「土日」を足すと毎日、もう一度「平日」で土日だけ。ボタンに選んだ曜日と時間帯", async () => {
    tab();
    const sheet = await openAdd();
    await userEvent.click(chip(sheet, "平日"));
    expect(pressedDays(sheet)).toEqual(["月", "火", "水", "木", "金", "平日"]);
    expect(within(sheet).getByRole("button", { name: "毎週 月〜金の夜をここ暇にする" })).toBeEnabled();
    await userEvent.click(chip(sheet, "土日"));
    expect(pressedDays(sheet)).toEqual(["月", "火", "水", "木", "金", "土", "日", "平日", "土日"]);
    await userEvent.click(chip(sheet, "平日"));
    expect(pressedDays(sheet)).toEqual(["土", "日", "土日"]);
    await userEvent.click(chip(sheet, "日"));
    await userEvent.click(chip(sheet, "水"));
    expect(pressedDays(sheet)).toEqual(["水", "土"]);
    await userEvent.selectOptions(within(sheet).getByLabelText("時間帯"), "custom");
    expect(within(sheet).getByRole("button", { name: "毎週 水・土の19:00〜23:00をここ暇にする" })).toBeVisible();
  });

  it("1回の送信で、選んだ曜日の数だけ月曜から順に送る。曜日ごとに別の Idempotency-Key。全部作れたら一覧に戻る", async () => {
    const { calls } = tab({ "/api/v1/recurrence-rules": rules((w) => json(ruleOf(w), 201)()) });
    const sheet = await openAdd();
    await userEvent.click(chip(sheet, "平日"));
    await userEvent.click(within(sheet).getByRole("button", { name: "毎週 月〜金の夜をここ暇にする" }));
    expect(await screen.findByRole("dialog", { name: "くり返し" })).toBeVisible();
    expect(rulePosts(calls).map(bodyOf)).toEqual([1, 2, 3, 4, 5].map((weekday) => ({ weekday, preset: "night" })));
    const keys = rulePosts(calls).map(keyOf);
    expect(keys.every((k) => /^[0-9a-f-]{36}$/.test(k ?? ""))).toBe(true);
    expect(new Set(keys).size).toBe(5);
  });

  it("時刻を指定すると、どの曜日も同じ開始・終了で送る", async () => {
    const { calls } = tab({ "/api/v1/recurrence-rules": rules((w) => json(ruleOf(w), 201)()) });
    const sheet = await openAdd();
    await userEvent.click(chip(sheet, "土日"));
    await userEvent.selectOptions(within(sheet).getByLabelText("時間帯"), "custom");
    await userEvent.click(within(sheet).getByRole("button", { name: "毎週 土・日の19:00〜23:00をここ暇にする" }));
    await screen.findByRole("dialog", { name: "くり返し" });
    expect(rulePosts(calls).map(bodyOf)).toEqual([
      { weekday: 6, start: "19:00", end: "23:00" },
      { weekday: 0, start: "19:00", end: "23:00" },
    ]);
  });

  it("一部の曜日が重なり・上限（409）なら、残りの曜日は作り、作れた曜日と作れなかった曜日を静かに出す。押し直すと残りだけ送る", async () => {
    let wedConflict = true;
    const { calls } = tab({
      "/api/v1/recurrence-rules": rules((w) =>
        w === 3 && wedConflict ? json({ type: "about:blank", title: "conflict", status: 409, code: "invalid_state" }, 409)() : json(ruleOf(w), 201)(),
      ),
    });
    const sheet = await openAdd();
    await userEvent.click(chip(sheet, "平日"));
    await userEvent.click(within(sheet).getByRole("button", { name: "毎週 月〜金の夜をここ暇にする" }));
    const message = await within(sheet).findByText(
      "月・火・木・金は毎週ここ暇にしました。水は作れませんでした。同じ曜日のくり返しと重なっているか、作れる数（20個）の上限です。",
    );
    expect(message).toHaveAttribute("role", "status");
    expect(message.className).toMatch(/text-ink-muted/);
    expect(message.className).not.toMatch(/red|rose|danger|error/);
    expect(rulePosts(calls)).toHaveLength(5);
    // 作れなかった曜日だけを選んだまま、シートに残る
    expect(pressedDays(sheet)).toEqual(["水"]);
    wedConflict = false;
    await userEvent.click(within(sheet).getByRole("button", { name: "毎週 水の夜をここ暇にする" }));
    expect(await screen.findByRole("dialog", { name: "くり返し" })).toBeVisible();
    expect(rulePosts(calls)).toHaveLength(6);
    expect(bodyOf(rulePosts(calls)[5])).toEqual({ weekday: 3, preset: "night" });
    // 4xx のあとは新しいキー
    expect(keyOf(rulePosts(calls)[5])).not.toBe(keyOf(rulePosts(calls)[2]));
  });

  it("5xx なら、そこで止めて残りを送らない。押し直すと、その曜日は同じ Idempotency-Key で、作れた曜日は送らない", async () => {
    let down = true;
    const { calls } = tab({
      "/api/v1/recurrence-rules": rules((w) => (w === 2 && down ? new Response(null, { status: 503 }) : json(ruleOf(w), 201)())),
    });
    const sheet = await openAdd();
    await userEvent.click(chip(sheet, "平日"));
    await userEvent.click(within(sheet).getByRole("button", { name: "毎週 月〜金の夜をここ暇にする" }));
    expect(
      await within(sheet).findByText("月は毎週ここ暇にしました。火〜金は作れませんでした。通信状態を確認して、もう一度お試しください。"),
    ).toBeVisible();
    expect(rulePosts(calls).map(bodyOf)).toEqual([
      { weekday: 1, preset: "night" },
      { weekday: 2, preset: "night" },
    ]);
    expect(pressedDays(sheet)).toEqual(["火", "水", "木", "金"]);
    down = false;
    await userEvent.click(within(sheet).getByRole("button", { name: "毎週 火〜金の夜をここ暇にする" }));
    await screen.findByRole("dialog", { name: "くり返し" });
    expect(rulePosts(calls).slice(2).map(bodyOf)).toEqual([2, 3, 4, 5].map((weekday) => ({ weekday, preset: "night" })));
    expect(keyOf(rulePosts(calls)[2])).toBe(keyOf(rulePosts(calls)[1]));
  });

  it("1つも作れなければ、今の文言のままシートに残る", async () => {
    const { calls } = tab({ "/api/v1/recurrence-rules": rules(() => json({}, 409)()) });
    const sheet = await openAdd();
    await userEvent.click(chip(sheet, "土"));
    await userEvent.click(within(sheet).getByRole("button", { name: "毎週 土の夜をここ暇にする" }));
    expect(await within(sheet).findByText("作れませんでした。同じ曜日のくり返しと重なっているか、作れる数（20個）の上限です。")).toBeVisible();
    expect(rulePosts(calls)).toHaveLength(1);
    expect(pressedDays(sheet)).toEqual(["土"]);
  });
});

describe("週の帯の「毎週この時間にする」", () => {
  const created = {
    source: "manual",
    id: SLOT_ID,
    date: null,
    startsAt: "2026-10-14T10:00:00.000Z",
    endsAt: "2026-10-14T14:00:00.000Z",
    label: "night",
    presetLabel: "night",
    freeNow: false,
  };
  const repeated = { ...created, source: "recurrence", id: RULE_ID, date: "2026-10-14" };
  /** 自分のここ暇の一覧を、送った操作に合わせて変える（読み直しで楽観的な見た目が消えないように） */
  function server(ruleAnswer: () => Response | Promise<Response> = () => json({ ...ruleOf(3), id: RULE_ID }, 201)()) {
    let items: unknown[] = [];
    const list = () => json({ items, nextCursor: null })();
    return tab({
      "/api/v1/availabilities": ({ init }) => {
        if (init.method !== "POST") return list();
        items = [...items, created];
        return json(created, 201)();
      },
      [`/api/v1/availabilities/${SLOT_ID}`]: () => {
        items = items.filter((i) => i !== created);
        return new Response(null, { status: 204 });
      },
      "/api/v1/recurrence-rules": async ({ init }) => {
        if (init.method !== "POST") return empty();
        const res = await ruleAnswer();
        if (res.status === 201) items = [...items, repeated];
        return res;
      },
      [`/api/v1/recurrence-rules/${RULE_ID}`]: () => {
        items = items.filter((i) => i !== repeated);
        return new Response(null, { status: 204 });
      },
    });
  }
  const cell = (prefix: string) => screen.findByRole("button", { name: (name) => name.startsWith(`${prefix} `) });
  const bandOf = async (text: string) => within((await screen.findByText(text)).parentElement as HTMLElement);

  it("空きのマスを押した一文に「毎週この時間にする」。押すとその曜日・時間帯でくり返しを作り、その日の手動の枠を消す。「取り消す」で元に戻す", async () => {
    const { calls } = server();
    renderApp();
    await userEvent.click(await cell("10/14（水） 夜"));
    const band = await bandOf("10/14（水） 夜をここ暇にしました");
    // 「取り消す」と並べ、「取り消す」を右端（いつもの場所）に置く
    expect(band.getAllByRole("button").map((b) => b.textContent)).toEqual(["毎週この時間にする", "取り消す"]);
    await userEvent.click(band.getByRole("button", { name: "毎週この時間にする" }));
    await waitFor(() => expect(rulePosts(calls)).toHaveLength(1));
    expect(bodyOf(rulePosts(calls)[0])).toEqual({ weekday: 3, preset: "night" });
    expect(keyOf(rulePosts(calls)[0])).toMatch(/^[0-9a-f-]{36}$/);
    await waitFor(() => expect(sent(calls, "DELETE", `/api/v1/availabilities/${SLOT_ID}`)).toHaveLength(1));
    const weekly = await bandOf("毎週水曜 夜をここ暇にしました");
    // マスはすぐくり返し（点線）になる
    await waitFor(async () => expect(await cell("10/14（水） 夜")).toHaveAccessibleName(/くり返しのここ暇 19:00〜23:00/));
    await userEvent.click(weekly.getByRole("button", { name: "取り消す" }));
    await waitFor(() => expect(sent(calls, "DELETE", `/api/v1/recurrence-rules/${RULE_ID}`)).toHaveLength(1));
    await waitFor(() => expect(sent(calls, "POST", "/api/v1/availabilities")).toHaveLength(2));
    expect(bodyOf(sent(calls, "POST", "/api/v1/availabilities")[1])).toEqual({ date: "2026-10-14", preset: "night" });
    expect(await screen.findByText("元に戻しました")).toBeVisible();
  });

  it("帯の操作は1つだけ一度だけ（「毎週この時間にする」を押すと「取り消す」も押せない）", async () => {
    const { calls } = server(() => new Promise<Response>(() => {}));
    renderApp();
    await userEvent.click(await cell("10/14（水） 夜"));
    const band = await bandOf("10/14（水） 夜をここ暇にしました");
    await userEvent.click(band.getByRole("button", { name: "毎週この時間にする" }));
    expect(band.getByRole("button", { name: "取り消す" })).toHaveAttribute("aria-disabled", "true");
    expect(band.getByRole("button", { name: "毎週この時間にする" })).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(band.getByRole("button", { name: "取り消す" }));
    await userEvent.click(band.getByRole("button", { name: "毎週この時間にする" }));
    expect(sent(calls, "DELETE", `/api/v1/availabilities/${SLOT_ID}`)).toHaveLength(0);
    expect(rulePosts(calls)).toHaveLength(1);
  });

  it("くり返しを作れなければ（409）、手動の枠を残して静かな一文", async () => {
    const { calls } = server(() => json({}, 409)());
    renderApp();
    await userEvent.click(await cell("10/14（水） 夜"));
    await userEvent.click((await bandOf("10/14（水） 夜をここ暇にしました")).getByRole("button", { name: "毎週この時間にする" }));
    const message = await screen.findByText("毎週にできませんでした。同じ曜日のくり返しと重なっているか、作れる数（20個）の上限です。");
    expect(message.closest("[data-testid=result-band]")?.innerHTML).not.toMatch(/red|rose/);
    expect(sent(calls, "DELETE", `/api/v1/availabilities/${SLOT_ID}`)).toHaveLength(0);
    expect(await cell("10/14（水） 夜")).toHaveAccessibleName(/ ここ暇 19:00〜23:00。押すと取り消す$/);
  });

  it("「時間を決めてここ暇にする」（T-67「9.」）の一文と、取り消しの一文には出さない", async () => {
    server();
    renderApp();
    await userEvent.click(await cell("10/14（水） 夜"));
    const band = await bandOf("10/14（水） 夜をここ暇にしました");
    await userEvent.click(band.getByRole("button", { name: "取り消す" }));
    expect(await screen.findByText("元に戻しました")).toBeVisible();
    expect(screen.queryByRole("button", { name: "毎週この時間にする" })).toBeNull();
    await userEvent.click(await screen.findByRole("button", { name: /^時間を決めてここ暇にする/ }));
    const sheet = screen.getByRole("dialog", { name: "時間を決めてここ暇にする" });
    await userEvent.click(within(sheet).getByRole("button", { name: "ここ暇にする" }));
    expect(await screen.findByText(/を入れました$/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "毎週この時間にする" })).toBeNull();
  });
});
