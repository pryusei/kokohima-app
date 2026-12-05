import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { markMeetMomentSeen } from "../invitations/meetMomentSeen";
import { meetupShareText } from "../invitations/meetupShareText";
import { json, mockFetch, renderApp, tokenBody } from "../test/helpers";

// 決まった予定を LINE で送る（docs/specs/T-116-meetup-share-line.md「テスト計画」）。時計は 2026-10-10T00:00:00Z（日本時間 10/10（土） 9:00）

const MEETUP_ID = "55555555-5555-4555-8555-555555555555";
const LINE = "予定をLINEで送る";
const SHARE = "https://line.me/R/share?text=";

const meetupBody = (over: Record<string, unknown> = {}) => ({
  id: MEETUP_ID,
  startsAt: "2026-10-11T10:00:00.000Z",
  endsAt: "2026-10-11T14:00:00.000Z",
  status: "confirmed",
  participants: [{ id: "22222222-2222-4222-8222-222222222222", displayName: "あき", avatarUrl: null, withdrawn: false }],
  area: "渋谷",
  message: "ひみつのひとこと",
  url: "https://example.test/shop",
  linkPreview: null,
  directInviteId: "33333333-3333-4333-8333-333333333333",
  broadcastId: null,
  createdAt: "2026-10-10T00:00:00.000Z",
  ...over,
});

/** 成立の演出は見たことにして、ふつうの詳細を開く（T-43） */
function openMeetup(meetup = meetupBody()) {
  markMeetMomentSeen(MEETUP_ID);
  window.history.replaceState(null, "", `/meetups/${MEETUP_ID}`);
  return mockFetch({ "/api/v1/auth/refresh": json(tokenBody()), [`/api/v1/meetups/${MEETUP_ID}`]: json(meetup) });
}

const bodyOf = (link: HTMLElement) => {
  const href = link.getAttribute("href") ?? "";
  expect(href.startsWith(SHARE)).toBe(true);
  return decodeURIComponent(href.slice(SHARE.length));
};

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
  Reflect.deleteProperty(navigator, "share");
  window.localStorage.clear();
});

describe("meetupShareText（本文）", () => {
  it("日時と「決まった！どこ集合にする？」。エリアがあれば「〇〇で」を挟む", () => {
    const range = { startsAt: "2026-10-11T10:00:00.000Z", endsAt: "2026-10-11T14:00:00.000Z" };
    expect(meetupShareText({ ...range, area: null })).toBe("10/11（日） 19:00〜23:00 決まった！どこ集合にする？");
    expect(meetupShareText({ ...range, area: "渋谷" })).toBe("10/11（日） 19:00〜23:00 渋谷で決まった！どこ集合にする？");
    // 空白だけのエリアは無いものとして扱う
    expect(meetupShareText({ ...range, area: "  " })).toBe("10/11（日） 19:00〜23:00 決まった！どこ集合にする？");
  });

  it("日付をまたぐ予定は、画面と同じ日時の書き方（formatRange）", () => {
    expect(meetupShareText({ startsAt: "2026-10-11T13:00:00.000Z", endsAt: "2026-10-11T15:00:00.000Z", area: null })).toBe(
      "10/11（日） 22:00〜24:00 決まった！どこ集合にする？",
    );
  });
});

describe("決まった予定の「予定をLINEで送る」", () => {
  it("本文は日時とエリアだけ。URL・相手の名前・ひとこと・リンクは入れない。新しいタブで line.me の共有を開く", async () => {
    openMeetup();
    renderApp();
    const line = await screen.findByRole("link", { name: LINE });
    expect(line).toHaveAttribute("target", "_blank");
    expect(line).toHaveAttribute("rel", "noopener noreferrer");
    const text = bodyOf(line);
    expect(text).toBe("10/11（日） 19:00〜23:00 渋谷で決まった！どこ集合にする？");
    expect(text).not.toMatch(/https?:|\/meetups\/|openExternalBrowser|example\.test/);
    expect(text).not.toContain("あき");
    expect(text).not.toContain("ひみつ");
  });

  it("エリアがない予定は日時だけ", async () => {
    openMeetup(meetupBody({ area: null }));
    renderApp();
    expect(bodyOf(await screen.findByRole("link", { name: LINE }))).toBe("10/11（日） 19:00〜23:00 決まった！どこ集合にする？");
  });

  it("「カレンダーに追加」のすぐ上に、副ボタンで置く。「共有する」は文字だけ。URL の注意書きは出さない。赤やエラー色を使わない", async () => {
    openMeetup();
    renderApp();
    const line = await screen.findByRole("link", { name: LINE });
    const share = screen.getByRole("button", { name: "共有する" });
    const calendar = screen.getByRole("button", { name: "カレンダーに追加" });
    expect(line.compareDocumentPosition(share) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(share.compareDocumentPosition(calendar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(line.className).toContain("border-line-strong");
    expect(line.className).not.toContain("bg-action");
    expect(share.className).not.toContain("bg-action");
    expect(screen.queryByText(/この画面でしか表示できません/)).toBeNull();
    expect(`${line.className} ${share.className}`).not.toMatch(/red|rose|danger|error/);
  });

  it("「共有する」は Web Share API に本文だけを渡す。使えなければ本文を写す", async () => {
    const shareFn = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "share", { value: shareFn, configurable: true });
    openMeetup();
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "共有する" }));
    expect(shareFn).toHaveBeenCalledWith({ text: "10/11（日） 19:00〜23:00 渋谷で決まった！どこ集合にする？" });

    Reflect.deleteProperty(navigator, "share");
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator) as Navigator, { clipboard: { writeText } }));
    await userEvent.click(screen.getByRole("button", { name: "共有する" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("10/11（日） 19:00〜23:00 渋谷で決まった！どこ集合にする？"));
  });

  it("始まったあとも、終わるまでは出す", async () => {
    vi.setSystemTime(new Date("2026-10-11T11:00:00Z"));
    openMeetup();
    renderApp();
    expect(await screen.findByRole("link", { name: LINE })).toBeVisible();
    // 開始後は「やっぱり難しい」を出さない（今のまま）
    expect(screen.queryByRole("button", { name: "やっぱり難しい" })).toBeNull();
  });

  it("取り消された予定には出さない", async () => {
    openMeetup(meetupBody({ status: "cancelled" }));
    renderApp();
    expect(await screen.findByText("やっぱり難しくなりました")).toBeVisible();
    expect(screen.queryByRole("link", { name: LINE })).toBeNull();
    expect(screen.queryByRole("button", { name: "共有する" })).toBeNull();
  });

  it("終わった予定には出さない", async () => {
    vi.setSystemTime(new Date("2026-10-11T14:00:00Z"));
    openMeetup();
    renderApp();
    expect(await screen.findByText(/19:00〜23:00/)).toBeVisible();
    expect(screen.queryByRole("link", { name: LINE })).toBeNull();
    expect(screen.queryByRole("button", { name: "共有する" })).toBeNull();
  });

  it("予定を書き換えない：見るだけで、押しても API に何も送らない", async () => {
    const { calls } = openMeetup();
    Object.defineProperty(navigator, "share", { value: vi.fn(() => Promise.resolve()), configurable: true });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "共有する" }));
    expect(calls.filter((c) => (c.init.method ?? "GET") !== "GET" && c.url !== "/api/v1/auth/refresh")).toEqual([]);
  });
});
