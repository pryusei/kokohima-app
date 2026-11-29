import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { markMeetMomentSeen } from "../invitations/meetMomentSeen";
import { statusText } from "../invitations/format";
import { EmptyState } from "../ui/feedback";
import { TabIcon } from "../ui/Navigation";
import { json, mockFetch, renderApp, tokenBody } from "../test/helpers";

// 初めての人が「使い方わかんない」で止まるところの文言と説明（docs/specs/T-67-first-time-copy.md「テスト計画」）。
// ここ暇タブ（「2.」「9.」）は availabilityWeek.test.tsx、誘いの詳細（「1.」「6.」「8.」）は invites.test.tsx、
// 募集（「8.」）は broadcasts.test.tsx、友達になった直後（「7.」）は welcome.test.tsx、今ひま（「5.」）は freeNow.test.tsx、
// 空の状態の各画面（「12.」）は everyone・invites・friends・safety の各テスト、プライバシー ポリシー（「1.」）は legal.test.tsx。
// 時計は 2026-10-10T00:00:00Z（東京は土曜 09:00）

const MEETUP_ID = "55555555-5555-4555-8555-555555555555";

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
  window.localStorage.clear();
});

describe("「この時間なら」を「別の時間なら」にする（「1.」）", () => {
  const sources = import.meta.glob<string>(["../**/*.{ts,tsx}", "!../**/*.test.{ts,tsx}", "!../test/**"], {
    query: "?raw",
    import: "default",
    eager: true,
  });
  /** コメント（/* *\/・JSX の {/* *\/}・行の //）を除いた本文。URL の「https://」は行のコメントとみなさない */
  const withoutComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
  // ログインの画面の一言「この時間なら、誘っていいよ。」は、ここ暇そのものの説明で、返事の名前ではない
  const TAGLINE = "この時間なら、誘っていいよ。";

  it("画面の文言（apps/web/src のコメントとテストを除くソース、紹介のページ）に「この時間なら」が残っていない", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(50);
    const found = Object.entries(sources)
      .filter(([, code]) => withoutComments(code).replaceAll(TAGLINE, "").includes("この時間なら"))
      .map(([path]) => path);
    expect(found).toEqual([]);
    const landing = readFileSync(join(import.meta.dirname, "../../landing.html"), "utf8");
    expect(landing.replace(/<!--[\s\S]*?-->/g, "")).not.toContain("この時間なら");
    expect(landing).toContain('<div class="lp-reply">別の時間なら<em>別の時間を出す</em></div>');
  });

  it("状態の文言：送った側は「別の時間が届いています」、受け取った側は「別の時間を返しました」", () => {
    const counterProposal = { startsAt: "2026-10-10T11:00:00Z", endsAt: "2026-10-10T14:00:00Z" };
    expect(statusText({ status: "counter_proposed", direction: "sent", counterProposal })).toBe("別の時間が届いています");
    expect(statusText({ status: "counter_proposed", direction: "received", counterProposal: null })).toBe("別の時間を返しました");
  });
});

describe("カレンダー連携の説明（「3.」）", () => {
  it("上の説明の先頭に、つなぐと何が起きるかの1文。続く2文は今のまま", async () => {
    window.history.replaceState(null, "", "/settings/calendar");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/calendar/connections": json({ google: { status: "none", connectedAt: null } }),
    });
    renderApp();
    expect(await screen.findByText("連携していません")).toBeVisible();
    const lead = screen.getByText(/^つなぐと、/);
    expect(lead.textContent?.trim()).toBe(
      "つなぐと、予定が入った時間のここ暇は自動で取り消され、空いている時間がここ暇の候補に出ます。読むのは空き／埋まりだけで、予定のタイトル・場所・参加者は読みません。決まった予定は、予定の画面から自分で追加できます。",
    );
  });
});

describe("決まった予定の次にすること（「4.」）", () => {
  const NOTE = "細かいことは、いつもの LINE などで決めてください";
  const meetup = (over: Record<string, unknown> = {}) => ({
    id: MEETUP_ID,
    startsAt: "2026-10-11T10:00:00.000Z",
    endsAt: "2026-10-11T14:00:00.000Z",
    status: "confirmed",
    participants: [{ id: "22222222-2222-4222-8222-222222222222", displayName: "あき", avatarUrl: null, withdrawn: false }],
    area: "渋谷",
    message: null,
    url: null,
    linkPreview: null,
    directInviteId: null,
    broadcastId: null,
    createdAt: "2026-10-10T00:00:00.000Z",
    ...over,
  });
  const open = (body: ReturnType<typeof meetup>) => {
    // 成立の演出は見たことにして、ふつうの詳細を開く（T-43）
    markMeetMomentSeen(MEETUP_ID);
    window.history.replaceState(null, "", `/meetups/${MEETUP_ID}`);
    mockFetch({ "/api/v1/auth/refresh": json(tokenBody()), [`/api/v1/meetups/${MEETUP_ID}`]: json(body) });
    renderApp();
  };

  it("これからの予定には、参加する人の下に案内を1行出す", async () => {
    open(meetup());
    const note = await screen.findByText(NOTE);
    const participants = screen.getByText("参加する人").parentElement as HTMLElement;
    expect(participants.nextElementSibling).toBe(note);
    expect(note.className).not.toMatch(/red|rose|error/);
    // 「LINEで送る」は足さない（決めたこと1）
    expect(screen.queryByRole("button", { name: /LINE/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /LINE/ })).toBeNull();
  });

  it("取り消された予定には出さない", async () => {
    open(meetup({ status: "cancelled" }));
    expect(await screen.findByText("やっぱり難しくなりました")).toBeVisible();
    expect(screen.queryByText(NOTE)).toBeNull();
  });

  it("終わった予定には出さない（始まっている予定には出す）", async () => {
    open(meetup({ startsAt: "2026-10-09T10:00:00.000Z", endsAt: "2026-10-09T14:00:00.000Z" }));
    expect(await screen.findByText("参加する人")).toBeVisible();
    expect(screen.queryByText(NOTE)).toBeNull();
  });

  it("始まっていて、まだ終わっていない予定には出す", async () => {
    open(meetup({ startsAt: "2026-10-09T23:00:00.000Z", endsAt: "2026-10-10T02:00:00.000Z" }));
    expect(await screen.findByText(NOTE)).toBeVisible();
  });
});

describe("招待を開いた人の「ここ暇って？」（「10.」）", () => {
  const about = () => screen.findByRole("link", { name: "ここ暇って？" });

  it("未ログインの招待の画面：ログインのボタンの下に、紹介のページ（/）を新しいタブで開くリンク", async () => {
    window.history.replaceState(null, "", "/invite#t=secret-invite-token");
    mockFetch({
      "/api/v1/auth/refresh": json({}, 401),
      "/api/v1/invite-links/lookup": json({ linkId: "11111111-1111-4111-8111-111111111111", inviter: { displayName: "あき", avatarUrl: null } }),
    });
    renderApp();
    const link = await about();
    expect(link).toHaveAttribute("href", "/");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    const login = screen.getByRole("link", { name: "Googleでログイン" });
    expect(login.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("ログイン済みの招待の画面には出さない", async () => {
    window.history.replaceState(null, "", "/invite#t=x");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/invite-links/lookup": json({ linkId: "11111111-1111-4111-8111-111111111111", inviter: { displayName: "あき", avatarUrl: null } }),
      "/api/v1/me": json({ id: "6f1c1f9e-6c2a-4c55-9b7e-2d1f0b0c4a11", displayName: "ゆう", avatarUrl: null }),
    });
    renderApp();
    expect(await screen.findByRole("button", { name: "友達になる" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "ここ暇って？" })).toBeNull();
  });

  it("輪のリンク（/ring）の未ログインの受け口にも、ログインのボタンの下に同じリンク", async () => {
    window.history.replaceState(null, "", "/ring#t=secret-ring-token");
    mockFetch({
      "/api/v1/auth/refresh": json({}, 401),
      "/api/v1/rings/lookup": json({
        ringId: "33333333-3333-4333-8333-333333333333",
        name: "地元の5人",
        owner: { displayName: "あき", avatarUrl: null },
        members: [],
        alreadyMember: false,
      }),
    });
    renderApp();
    const link = await about();
    expect(link).toHaveAttribute("href", "/");
    expect(link).toHaveAttribute("target", "_blank");
    const login = screen.getByRole("link", { name: "Googleでログイン" });
    expect(login.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("通知の設定の説明（「11.」）", () => {
  it("「予定」「カレンダー」のスイッチにだけ説明の1行。誘い・募集・友達は名前だけ", async () => {
    window.history.replaceState(null, "", "/settings/notifications");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/me/notification-preferences": json({ invites: true, broadcasts: true, meetups: true, friends: true, calendar: true, lockScreen: "hidden" }),
    });
    renderApp();
    const meetups = await screen.findByRole("switch", { name: /^予定/ });
    const row = (s: HTMLElement) => s.closest("label") as HTMLElement;
    expect(within(row(meetups)).getByText("決まった予定が取り消されたときなど")).toHaveClass("text-s", "text-ink-muted");
    const calendar = screen.getByRole("switch", { name: /^カレンダー/ });
    expect(within(row(calendar)).getByText("カレンダーの予定で、ここ暇が取り消されたときなど")).toHaveClass("text-s", "text-ink-muted");
    for (const name of ["誘い", "募集", "友達"]) {
      expect(row(screen.getByRole("switch", { name })).textContent).toBe(name);
    }
  });
});

describe("空の状態の絵（「12.」）", () => {
  it("icon を渡さなければ今までの図形、null なら絵も図形も出さず文だけ", () => {
    const { container, rerender } = render(<EmptyState title="空" />);
    expect(container.querySelector('[aria-hidden="true"]')).not.toBeNull();
    rerender(<EmptyState title="空" icon={null} />);
    expect(container.querySelector('[aria-hidden="true"]')).toBeNull();
    expect(screen.getByText("空")).toBeVisible();
  });

  it("TabIcon は下のタブの今いない版と同じ線を、指定の大きさで出す", () => {
    const { container } = render(<TabIcon tab="/invites" size={56} />);
    const svg = container.querySelector("svg");
    expect(svg).toHaveAttribute("width", "56");
    expect(svg).toHaveAttribute("height", "56");
    expect(svg).toHaveAttribute("aria-hidden", "true");
    expect(svg?.getAttribute("fill")).toBe("none");
    expect(svg?.innerHTML).toContain("m4 7 8 6 8-6");
  });
});
