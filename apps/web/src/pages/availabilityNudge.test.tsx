import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import {
  AVAILABILITY_NUDGE_DISMISSED_KEY,
  AVAILABILITY_NUDGE_SNOOZE_MS,
  clearAvailabilityNudgeDismissed,
  isAvailabilityNudgeSnoozed,
  markAvailabilityNudgeDismissed,
} from "../availability/availabilityNudgeDismissed";
import { firstWeekCount } from "../availability/week";
import { json, mockFetch, renderApp, tokenBody, waitForShellGone, type Route } from "../test/helpers";

// 自分のここ暇が0件の人への「みんな」の1行（docs/specs/T-111-zero-availability-nudge.md）
// 時計は 2026-10-10T00:00:00Z（東京は土曜 09:00）。今日から7日は 10/10〜10/16

const NOW = Date.parse("2026-10-10T00:00:00Z");
const ME_ID = "6f1c1f9e-6c2a-4c55-9b7e-2d1f0b0c4a11";
const TEXT = "今週のあなたのここ暇は0件";
const empty = json({ items: [], nextCursor: null });
const friend = {
  id: "00000000-0000-4000-8000-000000000001",
  displayName: "あき",
  avatarUrl: null,
  sharesMyAvailability: true,
  friendsSince: "2026-10-07T00:00:00.000Z",
};
const manual = (startsAt: string, endsAt: string) => ({
  source: "manual",
  id: "33333333-3333-4333-8333-333333333333",
  date: null,
  startsAt,
  endsAt,
  label: null,
  presetLabel: null,
  freeNow: false,
});
const repeated = {
  source: "recurrence",
  id: "44444444-4444-4444-8444-444444444444",
  date: "2026-10-13",
  startsAt: "2026-10-13T10:00:00.000Z",
  endsAt: "2026-10-13T14:00:00.000Z",
  label: "night",
  presetLabel: "night",
  freeNow: false,
};
const mine = (...items: unknown[]) => json({ items, nextCursor: null });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  tokenStore.clear();
  window.localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

/** 「みんな」を開く。/api/v1/availabilities は自分のここ暇の一覧 */
function everyoneTab(over: Record<string, Route | Route[]> = {}) {
  window.history.replaceState(null, "", "/");
  return mockFetch({
    "/api/v1/auth/refresh": json(tokenBody()),
    "/api/v1/me": json({ id: ME_ID, displayName: "ゆう", avatarUrl: null }),
    "/api/v1/notifications/unread-count": json({ count: 0 }),
    "/api/v1/friends": json({ items: [friend], nextCursor: null }),
    "/api/v1/friend-availabilities": empty,
    "/api/v1/friend-wishes": empty,
    "/api/v1/availabilities": empty,
    "/api/v1/rings": empty,
    ...over,
  });
}

/** 「みんな」が描き終わるまで待つ（今ひまのボタンが押せるようになったら、自分の一覧も読み終わっている） */
async function openEveryone() {
  renderApp();
  await waitForShellGone();
  await screen.findByRole("region", { name: "誰を誘う？" });
  const lamp = await within(await screen.findByRole("region", { name: "今ひま" })).findByRole("button", { name: /今から3時間ひま/ });
  await waitFor(() => expect(lamp).toBeEnabled());
}

const nudge = () => screen.queryByRole("region", { name: "今週のここ暇" });

describe("出る条件", () => {
  it("今日から7日の自分のここ暇が0件：「みんな」の上に1行と「入れる」「閉じる」を出す。赤やエラー色は使わない", async () => {
    everyoneTab();
    await openEveryone();
    const row = await screen.findByRole("region", { name: "今週のここ暇" });
    expect(within(row).getByText(TEXT)).toBeVisible();
    expect(within(row).getByText("入れておくと、友達から誘われやすくなります")).toBeVisible();
    expect(within(row).getByRole("link", { name: "ここ暇を入れる" })).toHaveAttribute("href", "/availability");
    expect(within(row).getByRole("button", { name: "ここ暇の案内を閉じる" })).toBeVisible();
    expect(row.className).toContain("bg-surface-sunken");
    expect(row.outerHTML).not.toMatch(/red|rose|error|danger/);
    // 見出しのすぐ下（今ひま・「誰を誘う？」より上）
    for (const name of ["今ひま", "誰を誘う？"]) {
      const below = screen.getByRole("region", { name });
      expect(row.compareDocumentPosition(below) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it("友達が0人の「みんな」でも出す", async () => {
    everyoneTab({ "/api/v1/friends": empty });
    renderApp();
    await screen.findByText("まずは1人だけ、暇を共有してみよう");
    expect(await screen.findByRole("region", { name: "今週のここ暇" })).toBeVisible();
  });

  it("自分で入れたここ暇が1件あれば出さない", async () => {
    everyoneTab({ "/api/v1/availabilities": mine(manual("2026-10-12T10:00:00.000Z", "2026-10-12T14:00:00.000Z")) });
    await openEveryone();
    expect(nudge()).toBeNull();
  });

  it("くり返しで出るここ暇だけでも、あれば出さない", async () => {
    everyoneTab({ "/api/v1/availabilities": mine(repeated) });
    await openEveryone();
    expect(nudge()).toBeNull();
  });

  it("7日めの終わり（10/16 23:59 に始まる枠）までは数え、8日め（10/17 0:00 から）の枠だけなら出す", async () => {
    everyoneTab({ "/api/v1/availabilities": mine(manual("2026-10-16T15:00:00.000Z", "2026-10-16T18:00:00.000Z")) });
    await openEveryone();
    expect(await screen.findByRole("region", { name: "今週のここ暇" })).toBeVisible();
  });

  it("自分のここ暇の一覧が読めないときは出さない", async () => {
    everyoneTab({
      "/api/v1/availabilities": json({ type: "about:blank", title: "x", status: 500, code: "internal_error", requestId: "r" }, 500),
    });
    renderApp();
    await screen.findByRole("region", { name: "誰を誘う？" });
    await new Promise((r) => setTimeout(r, 0));
    expect(nudge()).toBeNull();
  });

  it("今ひまを灯して自分のここ暇が1件になったら、1行を消す", async () => {
    const created = { ...manual("2026-10-10T00:15:00.000Z", "2026-10-10T03:15:00.000Z"), freeNow: true };
    let lit = false;
    everyoneTab({
      "/api/v1/availabilities": ({ init }) => {
        if (init.method === "POST") {
          lit = true;
          return json(created, 201)();
        }
        return lit ? mine(created)() : empty();
      },
    });
    await openEveryone();
    await screen.findByRole("region", { name: "今週のここ暇" });
    await userEvent.click(screen.getByRole("button", { name: /今から3時間ひま/ }));
    await waitFor(() => expect(nudge()).toBeNull());
  });
});

describe("入れる", () => {
  it("押すとここ暇タブ（暇を入れる画面）へ移る。閉じたことにはしない", async () => {
    everyoneTab({
      "/api/v1/me/presets": json({
        day: { start: "11:00", end: "15:00", label: "day" },
        evening: { start: "16:00", end: "19:00", label: "evening" },
        night: { start: "19:00", end: "23:00", label: "night" },
      }),
      "/api/v1/recurrence-rules": empty,
      "/api/v1/calendar/connections": json({ google: { status: "none", connectedAt: null } }),
      "/api/v1/wishes": empty,
      "/api/v1/wish-suggestions/quota": json({ limit: 0, remaining: 0 }),
    });
    await openEveryone();
    const row = await screen.findByRole("region", { name: "今週のここ暇" });
    await userEvent.click(within(row).getByRole("link", { name: "ここ暇を入れる" }));
    expect(await screen.findByRole("heading", { name: "ここ暇", level: 1 })).toBeVisible();
    expect(window.location.pathname).toBe("/availability");
    expect(window.localStorage.getItem(AVAILABILITY_NUDGE_DISMISSED_KEY)).toBeNull();
  });
});

describe("閉じる（7日出さない）", () => {
  it("閉じると消え、閉じた時刻だけを端末に置く。フォーカスは画面の見出しへ", async () => {
    everyoneTab();
    await openEveryone();
    const row = await screen.findByRole("region", { name: "今週のここ暇" });
    await userEvent.click(within(row).getByRole("button", { name: "ここ暇の案内を閉じる" }));
    await waitFor(() => expect(nudge()).toBeNull());
    expect(window.localStorage.getItem(AVAILABILITY_NUDGE_DISMISSED_KEY)).toBe(String(NOW));
    expect(screen.getByRole("heading", { name: "みんな", level: 1 })).toHaveFocus();
  });

  it("閉じて7日たっていなければ出さない", async () => {
    window.localStorage.setItem(AVAILABILITY_NUDGE_DISMISSED_KEY, String(NOW - AVAILABILITY_NUDGE_SNOOZE_MS + 60_000));
    everyoneTab();
    await openEveryone();
    expect(nudge()).toBeNull();
  });

  it("閉じて7日たてば、また出す", async () => {
    window.localStorage.setItem(AVAILABILITY_NUDGE_DISMISSED_KEY, String(NOW - AVAILABILITY_NUDGE_SNOOZE_MS));
    everyoneTab();
    await openEveryone();
    expect(await screen.findByRole("region", { name: "今週のここ暇" })).toBeVisible();
  });

  it("端末のストレージが使えなくても、画面は壊れない（出して、閉じられる）", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    everyoneTab();
    await openEveryone();
    const row = await screen.findByRole("region", { name: "今週のここ暇" });
    await userEvent.click(within(row).getByRole("button", { name: "ここ暇の案内を閉じる" }));
    await waitFor(() => expect(nudge()).toBeNull());
    expect(screen.getByRole("region", { name: "誰を誘う？" })).toBeVisible();
  });
});

describe("数え方（ここ暇タブの最初の7日と同じ）", () => {
  it("開始の日付で数え、今日より前に始まった枠は今日に入れる。くり返しの分も数える", () => {
    const today = "2026-10-10";
    expect(firstWeekCount([], today)).toBe(0);
    // 昨日の夜から今日にかけての枠（API は今日の0:00より後に終わる枠を返す）
    expect(firstWeekCount([manual("2026-10-09T13:00:00.000Z", "2026-10-09T16:00:00.000Z")], today)).toBe(1);
    expect(firstWeekCount([repeated], today)).toBe(1);
    // 10/16 23:00（東京）に始まる枠は7日め。10/17 0:00 に始まる枠は8日め
    expect(firstWeekCount([manual("2026-10-16T14:00:00.000Z", "2026-10-16T15:00:00.000Z")], today)).toBe(1);
    expect(firstWeekCount([manual("2026-10-16T15:00:00.000Z", "2026-10-16T18:00:00.000Z")], today)).toBe(0);
  });
});

describe("閉じた時刻の記録（端末のストレージ）", () => {
  it("7日ちょうどで切れる。時刻でない値・今より後の時刻は、閉じていないとして扱う", () => {
    expect(isAvailabilityNudgeSnoozed(NOW)).toBe(false);
    markAvailabilityNudgeDismissed(NOW);
    expect(isAvailabilityNudgeSnoozed(NOW)).toBe(true);
    expect(isAvailabilityNudgeSnoozed(NOW + AVAILABILITY_NUDGE_SNOOZE_MS - 1)).toBe(true);
    expect(isAvailabilityNudgeSnoozed(NOW + AVAILABILITY_NUDGE_SNOOZE_MS)).toBe(false);
    window.localStorage.setItem(AVAILABILITY_NUDGE_DISMISSED_KEY, "not-a-time");
    expect(isAvailabilityNudgeSnoozed(NOW)).toBe(false);
    window.localStorage.setItem(AVAILABILITY_NUDGE_DISMISSED_KEY, String(NOW + 60_000));
    expect(isAvailabilityNudgeSnoozed(NOW)).toBe(false);
    clearAvailabilityNudgeDismissed();
    expect(window.localStorage.getItem(AVAILABILITY_NUDGE_DISMISSED_KEY)).toBeNull();
  });

  it("ストレージが使えなくても投げない", () => {
    for (const method of ["getItem", "setItem", "removeItem"] as const) {
      vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new Error("denied");
      });
    }
    expect(isAvailabilityNudgeSnoozed(NOW)).toBe(false);
    expect(() => markAvailabilityNudgeDismissed(NOW)).not.toThrow();
    expect(() => clearAvailabilityNudgeDismissed()).not.toThrow();
  });

  it("ログアウトで消す", async () => {
    markAvailabilityNudgeDismissed(NOW);
    window.history.replaceState(null, "", "/settings/account");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/me": json({ id: ME_ID, displayName: "ゆう", avatarUrl: null }),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/auth/logout": () => new Response(null, { status: 204 }),
    });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "ログアウト" }));
    await waitFor(() => expect(window.localStorage.getItem(AVAILABILITY_NUDGE_DISMISSED_KEY)).toBeNull());
  });

  it("アプリを閉じている間にログインが切れていたら、起動したときに消す", async () => {
    markAvailabilityNudgeDismissed(NOW);
    window.history.replaceState(null, "", "/");
    mockFetch({ "/api/v1/auth/refresh": () => new Response(null, { status: 401 }) });
    renderApp();
    await waitFor(() => expect(window.localStorage.getItem(AVAILABILITY_NUDGE_DISMISSED_KEY)).toBeNull());
  });

  it("プライバシー ポリシーの 10. に、閉じた日時をブラウザのストレージに置くことを書く", async () => {
    window.history.replaceState(null, "", "/privacy");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    expect(
      await screen.findByText(
        "自分のここ暇が0件のときの案内を閉じたら、7日のあいだ出さないために、閉じた日時を、ブラウザのストレージに置きます。運営には送りません。ログアウトと退会で消します。",
      ),
    ).toBeVisible();
  });
});
