import type { Presets } from "@kokohima/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LoginButtons } from "../auth/LoginButtons";
import { tokenStore } from "../auth/tokenStore";
import { relativeDay } from "../availability/format";
import { PresetForm } from "../availability/PresetForm";
import { json, mockFetch, renderApp, tokenBody, waitForShellGone } from "../test/helpers";
import { Badge } from "../ui/Badge";
import { BottomSheet } from "../ui/BottomSheet";
import { InviteCard } from "../ui/InviteCard";

// 画面の崩れと、作り物っぽい見た目の直し（docs/specs/T-62-ui-polish.md「テスト計画」）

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

/** PC の幅（matchMedia の差し替え） */
const desktopWidth = (matches: boolean) =>
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({ matches, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );

const withClient = (ui: React.ReactNode) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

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

describe("U-15 今日・明日", () => {
  it("今日・明日だけ言葉を返し、明後日より先と過去は null", () => {
    expect(relativeDay("2026-10-10", "2026-10-10")).toBe("今日");
    expect(relativeDay("2026-10-11", "2026-10-10")).toBe("明日");
    expect(relativeDay("2026-10-12", "2026-10-10")).toBeNull();
    expect(relativeDay("2026-10-09", "2026-10-10")).toBeNull();
    // 月と年をまたぐ
    expect(relativeDay("2026-11-01", "2026-10-31")).toBe("明日");
    expect(relativeDay("2027-01-01", "2026-12-31")).toBe("明日");
  });
});

describe("みんな（U-08・U-10・U-15）", () => {
  const everyone = () => {
    window.history.replaceState(null, "", "/");
    const f = friend(1, "あき");
    return mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/me": json(me),
      "/api/v1/friends": json({ items: [f], nextCursor: null }),
      "/api/v1/friend-wishes": empty,
      "/api/v1/availabilities": empty,
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/friend-availabilities": json({
        items: [
          // 明日（10/11）の夜と、10/13 の昼
          { friend: f, startsAt: "2026-10-11T10:00:00.000Z", endsAt: "2026-10-11T14:00:00.000Z", label: "night", overlapsMine: false },
          { friend: f, startsAt: "2026-10-13T02:00:00.000Z", endsAt: "2026-10-13T06:00:00.000Z", label: "day", overlapsMine: false },
        ],
        nextCursor: null,
      }),
    });
  };

  it("東京の 23:59 と 0:00 で、帯の「今日」「明日」が切り替わる", async () => {
    // 10/10（土）23:59：10/11 の帯は「明日」
    vi.setSystemTime(new Date("2026-10-10T14:59:00Z"));
    everyone();
    const first = renderApp();
    expect(await screen.findByRole("heading", { name: "明日 10/11（日）" })).toBeVisible();
    first.unmount();
    // 10/11（日）0:00：同じ帯が「今日」になり、「明日」の帯はなくなる
    vi.setSystemTime(new Date("2026-10-10T15:00:00Z"));
    everyone();
    renderApp();
    expect(await screen.findByRole("heading", { name: "今日 10/11（日）" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: /^明日/ })).toBeNull();
  });

  it("明日の帯は「明日」を前に付け、それより先は日付だけ", async () => {
    everyone();
    renderApp();
    expect(await screen.findByRole("heading", { name: "明日 10/11（日）" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "10/13（火）" })).toBeVisible();
  });

  it("「この時間に誘う」は枠のある小さなボタンの見た目で、行き先は今のまま", async () => {
    everyone();
    renderApp();
    const [link] = await screen.findAllByRole("link", { name: "この時間に誘う" });
    expect(link).toHaveAttribute("href", expect.stringMatching(/^\/invites\/new\?friend=/));
    expect(link?.className).toMatch(/\bborder-line-strong\b/);
    expect(link?.className).toMatch(/\bmin-h-9\b/);
    expect(link?.className).not.toMatch(/\btext-action\b/);
    // 当たり領域は上下に4pxずつ広げて44px
    expect(link?.className).toMatch(/before:-inset-y-1/);
  });

  it("押す前の「今ひま」に消えている窓の絵を出し、読み上げには出さない", async () => {
    everyone();
    renderApp();
    const card = await screen.findByRole("region", { name: "今ひま" });
    const window_ = await within(card).findByTestId("unlit-window");
    expect(window_).toHaveAttribute("aria-hidden", "true");
    expect(within(card).getByRole("button", { name: /今から3時間ひま/ })).toBeVisible();
  });
});

describe("U-01 時間帯プリセット", () => {
  it("時間帯ごとに名前の段と時刻の段の2段で描き、入力欄の名前は行の順（T-41 で名前を選べるようにした）", () => {
    const initial: Presets = {
      day: { start: "11:00", end: "15:00", label: "day" },
      evening: { start: "16:00", end: "19:00", label: "evening" },
      night: { start: "19:00", end: "23:00", label: "night" },
    };
    withClient(<PresetForm initial={initial} />);
    const rows = screen.getAllByTestId("preset-times");
    expect(rows).toHaveLength(3);
    for (const [i, [ordinal, name]] of [["1つめ", "昼"], ["2つめ", "夕方"], ["3つめ", "夜"]].entries()) {
      const row = rows[i] as HTMLElement;
      expect(row.className).toMatch(/grid-cols-\[minmax\(0,1fr\)_auto_minmax\(0,1fr\)\]/);
      expect(within(row).getByLabelText(`${ordinal}の時間帯の開始`)).toBeInTheDocument();
      expect(within(row).getByLabelText(`${ordinal}の時間帯の終了`)).toBeInTheDocument();
      // 名前は時刻の段の外（上の段）の選択肢
      const select = row.parentElement?.querySelector(":scope > select") as HTMLSelectElement;
      expect(select).toHaveAccessibleName(`${ordinal}の時間帯の名前`);
      expect(select.selectedOptions[0]?.textContent).toBe(name);
    }
  });
});

describe("U-02 シートの外枠", () => {
  it("開くとシートにフォーカスが移り、外枠には輪を出さない指定がある", async () => {
    render(
      <BottomSheet title="試し" label="試し" onClose={() => {}}>
        <button type="button">中のボタン</button>
      </BottomSheet>,
    );
    const dialog = screen.getByRole("dialog", { name: "試し" });
    await waitFor(() => expect(dialog).toHaveFocus());
    expect(dialog.className).toMatch(/\bfocus-visible:outline-none\b/);
    // 中の部品には輪を消す指定がない
    expect(screen.getByRole("button", { name: "中のボタン" }).className).not.toMatch(/outline-none/);
  });
});

describe("U-09 バッジとカード", () => {
  it("返事待ちのバッジは灯りの淡い地で、枠線がない", () => {
    render(<Badge tone="pending">返事をしてください</Badge>);
    const badge = screen.getByText("返事をしてください");
    expect(badge.className).toMatch(/\bbg-lamp-soft\b/);
    expect(badge.className).not.toMatch(/\bborder\b/);
  });

  it("成立のカードに上端の帯がない", () => {
    render(<InviteCard to="/invites/x" avatarName="あき" title="あき" subtitle="ここどう？" when="10/11（日） 19:00〜23:00" status="成立" tone="meet" />);
    const card = screen.getByRole("link");
    expect(card.className).not.toMatch(/border-t-/);
    expect(card.className).toMatch(/\bshadow-card\b/);
  });
});

describe("友達タブ（U-05・U-13・U-17）", () => {
  const friends = (links: unknown[]) => {
    window.history.replaceState(null, "", "/friends");
    return mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/me": json(me),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/invite-links": json({ items: links, nextCursor: null }),
      "/api/v1/friends": json({ items: [friend(1, "あき"), friend(2, "そうた")], nextCursor: null }),
    });
  };
  const link = (n: number, uses: number) => ({
    id: uuid(n),
    expiresAt: "2026-12-02T05:00:00.000Z",
    maxUses: 5,
    uses,
    createdAt: "2026-11-25T05:00:00.000Z",
  });

  it("友達一覧は1人1行で、スイッチの読み上げの名前に相手の名前が入り、説明は一覧の上に1回だけ", async () => {
    friends([]);
    renderApp();
    expect(await screen.findByRole("switch", { name: "あきに自分の暇を見せる" })).toBeChecked();
    expect(screen.getByRole("switch", { name: "そうたに自分の暇を見せる" })).toBeChecked();
    // 見た目の文言としての「自分の暇を見せる」は人数分は並ばない
    expect(screen.getAllByText(/右のスイッチで、自分の暇を見せるかを選べます/)).toHaveLength(1);
    const list = screen.getByRole("list", { name: "友達一覧" });
    const row = within(list).getByRole("link", { name: "あき" }).closest("div") as HTMLElement;
    expect(within(row).getByRole("switch")).toBeInTheDocument();
  });

  it("「アカウント」の節がなく、設定はヘッダーの自分のアイコンから開ける（スマホの幅）", async () => {
    friends([]);
    renderApp();
    await screen.findByRole("list", { name: "友達一覧" });
    await waitForShellGone();
    expect(screen.queryByRole("heading", { name: "アカウント" })).toBeNull();
    const header = screen.getByRole("banner");
    expect(within(header).getByRole("link", { name: "設定" })).toHaveAttribute("href", "/settings");
  });

  it("PC の幅では、ヘッダーに自分のアイコンを出さない（左のナビの「設定」を使う）", async () => {
    desktopWidth(true);
    friends([]);
    renderApp();
    await screen.findByRole("list", { name: "友達一覧" });
    await waitForShellGone();
    expect(within(screen.getByRole("banner")).queryByRole("link", { name: "設定" })).toBeNull();
    expect(within(screen.getByRole("navigation", { name: "タブ" })).getByRole("link", { name: "設定" })).toHaveAttribute("href", "/settings");
  });

  it("招待リンクは「あと◯人使える」と「12/2（水）まで」の2行。端末の言語が英語でも同じ書き方", async () => {
    const toLocale = vi.spyOn(Date.prototype, "toLocaleDateString");
    friends([link(1, 1), link(2, 4)]);
    renderApp();
    expect(await screen.findByText("あと4人使える")).toBeVisible();
    expect(screen.getByText("あと1人使える")).toBeVisible();
    expect(screen.getAllByText("12/2（水）まで")).toHaveLength(2);
    expect(toLocale).not.toHaveBeenCalled();
    expect(screen.getAllByRole("button", { name: "無効にする" })[0]?.className).toMatch(/\bwhitespace-nowrap\b/);
  });
});

describe("U-11 お知らせの空の状態", () => {
  it("鐘の絵と、何が出るかの一文を出す", async () => {
    window.history.replaceState(null, "", "/notifications");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/me": json(me),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/notifications/read": () => new Response(null, { status: 204 }),
      "/api/v1/notifications": empty,
    });
    renderApp();
    const title = await screen.findByText("お知らせはありません");
    const box = title.parentElement as HTMLElement;
    expect(within(box).getByText("誘いや返事が届くと、ここに出ます")).toBeVisible();
    expect(box.querySelector('svg[aria-hidden="true"] path[d^="M6 16V11"]')).not.toBeNull();
  });
});

describe("U-12 行きたいの節", () => {
  it("「AIでお店を探す」に緑青（成立の色）を使わず、行きたいの空の状態に点線がない", async () => {
    window.history.replaceState(null, "", "/availability");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/me": json(me),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/me/presets": presets,
      "/api/v1/availabilities": empty,
      "/api/v1/recurrence-rules": empty,
      "/api/v1/calendar/connections": json({ google: { status: "none", connectedAt: null } }),
      "/api/v1/wishes": empty,
      "/api/v1/friends": json({ items: [friend(1, "あき")], nextCursor: null }),
      "/api/v1/wish-suggestions/quota": json({ remaining: 4, limit: 5 }),
    });
    renderApp();
    const suggest = await screen.findByRole("button", { name: "AIでお店を探す" });
    await waitFor(() => expect(suggest).toBeEnabled());
    const classes = [suggest, ...suggest.querySelectorAll("*")].map((el) => el.getAttribute("class") ?? "").join(" ");
    expect(classes).not.toMatch(/\b(?:bg|text)-(?:meet|on-meet|meet-soft|meet-ink)\b/);
    const emptyBox = (await screen.findByText("行きたいはまだありません")).parentElement as HTMLElement;
    expect(emptyBox.className).not.toMatch(/border-dashed/);
    expect(emptyBox.className).toMatch(/\bbg-surface-sunken\b/);
  });
});

describe("U-14 ログインのボタンのロゴ", () => {
  it("Google のボタンに「G」のロゴがあり、ボタンの名前は今のまま。地・枠・文字は決まりの色（google の variant）", () => {
    render(<LoginButtons returnTo="/" />);
    const google = screen.getByRole("link", { name: "Googleでログイン" });
    expect(google.className).toMatch(/\bbg-brand-google\b/);
    expect(google.className).toMatch(/\bborder-brand-google-line\b/);
    expect(google.className).toMatch(/\btext-on-brand-google\b/);
    const css = readFileSync(join(import.meta.dirname, "../index.css"), "utf8");
    const light = css.slice(0, css.indexOf("@media (prefers-color-scheme: dark)"));
    const dark = css.slice(css.indexOf("@media (prefers-color-scheme: dark)"), css.indexOf("@theme"));
    const value = (block: string, name: string) => new RegExp(`--kh-${name}:\\s*(#[0-9a-f]{6})`).exec(block)?.[1];
    // Google のサインインの決まりの明るい形・暗い形（https://developers.google.com/identity/branding-guidelines）
    expect(["brand-google", "brand-google-line", "on-brand-google"].map((n) => value(light, n))).toEqual(["#ffffff", "#747775", "#1f1f1f"]);
    expect(["brand-google", "brand-google-line", "on-brand-google"].map((n) => value(dark, n))).toEqual(["#131314", "#8e918f", "#e3e3e3"]);
    const logo = google.querySelector('svg[data-logo="google"]');
    expect(logo).toHaveAttribute("aria-hidden", "true");
    // 「G」の4色は決まりのまま
    expect([...(logo?.querySelectorAll("path") ?? [])].map((p) => p.getAttribute("fill"))).toEqual(["#EA4335", "#4285F4", "#FBBC05", "#34A853"]);
  });

  it("Apple のボタン（有効なとき）にロゴがあり、文字と同じ色で描く", async () => {
    vi.stubEnv("VITE_APPLE_LOGIN_ENABLED", "1");
    render(<LoginButtons returnTo="/" />);
    const apple = screen.getByRole("link", { name: "Appleでログイン" });
    expect(apple.querySelector('svg[data-logo="apple"]')).toHaveAttribute("fill", "currentColor");
    vi.unstubAllEnvs();
  });
});

describe("U-16 ここ暇のタブのアイコン", () => {
  it("窓の絵（角丸の四角に十字の格子）で、今いるときは塗りの版になる", async () => {
    window.history.replaceState(null, "", "/availability");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/me": json(me),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/me/presets": presets,
      "/api/v1/availabilities": empty,
      "/api/v1/recurrence-rules": empty,
      "/api/v1/calendar/connections": json({ google: { status: "none", connectedAt: null } }),
      "/api/v1/wishes": empty,
      "/api/v1/friends": empty,
      "/api/v1/wish-suggestions/quota": json({ remaining: 0, limit: 0 }),
    });
    renderApp();
    await waitForShellGone();
    const nav = screen.getByRole("navigation", { name: "タブ" });
    const tab = within(nav).getByRole("link", { name: "ここ暇" });
    const svg = tab.querySelector("svg");
    expect(svg).toHaveAttribute("data-filled");
    expect(svg?.querySelector("rect")).toHaveAttribute("width", "15");
    expect(svg?.querySelector("path")).toHaveAttribute("d", "M12 4.5v15M4.5 12h15");
  });
});
