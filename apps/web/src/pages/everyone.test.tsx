import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { keys } from "../api/keys";
import { tokenStore } from "../auth/tokenStore";
import { json, mockFetch, renderApp, tokenBody, type Route } from "../test/helpers";

// 「ここどう？」の入口と、友達の有無で分けた空の状態（docs/specs/T-34-kokodou-entry.md）
// 時計は 2026-10-10T00:00:00Z（東京は土曜 09:00）

type Routes = Record<string, Route | Route[]>;

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const empty = json({ items: [], nextCursor: null });
const presets = json({
  day: { start: "11:00", end: "15:00", label: "day" },
  evening: { start: "16:00", end: "19:00", label: "evening" },
  night: { start: "19:00", end: "23:00", label: "night" },
});
const friend = (n: number, name: string | null) => ({
  id: uuid(n),
  displayName: name,
  avatarUrl: null,
  sharesMyAvailability: true,
  friendsSince: "2026-10-07T00:00:00.000Z",
});
const slot = (n: number, name: string) => ({
  friend: { id: uuid(n), displayName: name, avatarUrl: null },
  startsAt: "2026-10-10T10:00:00.000Z",
  endsAt: "2026-10-10T14:00:00.000Z",
  label: "night",
  overlapsMine: false,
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

const everyoneTab = (over: Routes = {}) => {
  window.history.replaceState(null, "", "/");
  return mockFetch({
    "/api/v1/auth/refresh": json(tokenBody()),
    "/api/v1/friends": json({ items: [friend(1, "あき"), friend(2, "はる")], nextCursor: null }),
    "/api/v1/friend-availabilities": empty,
    "/api/v1/friend-wishes": empty,
    "/api/v1/availabilities": empty,
    ...over,
  });
};

const INVITE_URL = "http://localhost:5173/invite#t=abc";
/** 招待リンク：GET は空の一覧、POST は作れたリンク */
const inviteLinks: Route = (req) =>
  req.init.method === "POST"
    ? json({ id: uuid(800), url: INVITE_URL, expiresAt: "2026-10-13T00:00:00.000Z", maxUses: 5, uses: 0, createdAt: "2026-10-10T00:00:00.000Z" }, 201)()
    : empty();

const whoToInvite = () => screen.findByRole("region", { name: "誰を誘う？" });

describe("誰を誘う？（顔の列）", () => {
  it("友達全員を、友達の一覧の並びのまま出す（続きのページも読む）。押すとその友達を入れた誘いの作成へ", async () => {
    const { calls } = everyoneTab({
      "/api/v1/friends": [
        json({ items: [friend(1, "あき"), friend(2, null)], nextCursor: "c1" }),
        json({ items: [friend(3, "なつ")], nextCursor: null }),
      ],
    });
    renderApp();
    const row = await whoToInvite();
    await waitFor(() => expect(within(row).getAllByRole("link")).toHaveLength(3));
    const links = within(row).getAllByRole("link");
    // 読み上げの名前で確かめる（アイコンの頭文字が aria-hidden から外れると名前に混ざる。docs/specs/T-47-a11y.md「4.」）
    ["あきを誘う", "名前未設定の友達を誘う", "なつを誘う"].forEach((name, i) => expect(links[i]).toHaveAccessibleName(name));
    expect(links.map((l) => l.getAttribute("href"))).toEqual([1, 2, 3].map((n) => `/invites/new?friend=${uuid(n)}`));
    expect(calls.some((c) => c.url === "/api/v1/friends?limit=50&cursor=c1")).toBe(true);
    // 顔の列は横にスクロールする
    expect(within(row).getByRole("list").className).toContain("overflow-x-auto");
  });

  it("見せない相手（ここ暇が届かない）と、ここ暇がない相手、ここ暇がある相手を、顔の列では同じ形で出す", async () => {
    // あき：ここ暇が見えている。はる：見せないにされている（API の結果に出ない）。なつ：ここ暇がない（同じく出ない）
    everyoneTab({
      "/api/v1/friends": json({ items: [friend(1, "あき"), friend(2, "はる"), friend(3, "なつ")], nextCursor: null }),
      "/api/v1/friend-availabilities": json({ items: [slot(1, "あき")], nextCursor: null }),
    });
    renderApp();
    await screen.findByText("夜 19:00〜23:00");
    const row = await whoToInvite();
    const items = within(row).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    // 名前を除いた形（要素・属性・クラス）が同じ。ここ暇の有無の印も、並べ替えもない
    const shape = (li: HTMLElement, n: number, name: string) => li.innerHTML.replaceAll(uuid(n), "ID").replaceAll(name, "NAME").replaceAll(name.charAt(0), "頭文字");
    const [a, h, n] = items as [HTMLElement, HTMLElement, HTMLElement];
    expect(shape(h, 2, "はる")).toBe(shape(n, 3, "なつ"));
    expect(shape(a, 1, "あき")).toBe(shape(n, 3, "なつ"));
    const faces = within(row).getAllByRole("link");
    expect(faces).toHaveLength(3);
    ["あきを誘う", "はるを誘う", "なつを誘う"].forEach((name, i) => expect(faces[i]).toHaveAccessibleName(name));
  });

  it("顔を押すと誘いの作成が相手を入れて開き、相手のここ暇と重ならなければ「ここどう？」になる", async () => {
    everyoneTab({
      "/api/v1/me/presets": presets,
      [`/api/v1/friends/${uuid(2)}/availabilities`]: empty,
    });
    renderApp();
    const row = await whoToInvite();
    await userEvent.click(await within(row).findByRole("link", { name: "はるを誘う" }));
    expect(window.location.pathname).toBe("/invites/new");
    expect(window.location.search).toBe(`?friend=${uuid(2)}`);
    const sheet = await screen.findByRole("dialog", { name: "誘う" });
    await waitFor(() => expect(within(sheet).getByRole("radio", { name: "はる" })).toHaveAttribute("aria-checked", "true"));
    expect(await within(sheet).findByText("ここどう？", { exact: true })).toBeVisible();
    expect(within(sheet).getByText("相手のここ暇とは重なっていません")).toBeVisible();
  });

  it("友達の一覧を読めなければ、静かに「友達を読み込めませんでした」と「もう一度」。募るボタンは出したまま", async () => {
    everyoneTab({
      "/api/v1/friends": [json({ type: "about:blank", title: "Internal Server Error", status: 500 }, 500), json({ items: [friend(1, "あき")], nextCursor: null })],
    });
    renderApp();
    const text = await screen.findByText("友達を読み込めませんでした");
    expect(text.className).not.toMatch(/red|rose|danger/);
    expect(screen.getByRole("link", { name: "暇な人いる？と募る" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "もう一度" }));
    expect(await within(await whoToInvite()).findByRole("link", { name: "あきを誘う" })).toBeVisible();
  });
});

describe("空の状態（友達の有無で分ける）", () => {
  it("友達の一覧を読めず、ここ暇もない：顔の列がないので「上の顔から…」の説明は出さない", async () => {
    everyoneTab({
      "/api/v1/friends": json({ type: "about:blank", title: "Internal Server Error", status: 500 }, 500),
    });
    renderApp();
    expect(await screen.findByText("友達を読み込めませんでした")).toBeVisible();
    expect(await screen.findByText("まだ友達のここ暇はありません")).toBeVisible();
    expect(screen.queryByRole("region", { name: "誰を誘う？" })).toBeNull();
    expect(screen.queryByText("ここ暇がなくても、上の顔から「ここどう？」と誘えます")).toBeNull();
  });

  it("友達がいて、見えているここ暇がない：顔の列と募るボタンと「まだ友達のここ暇はありません」。招待のボタンは出さない", async () => {
    everyoneTab();
    renderApp();
    expect(await screen.findByText("まだ友達のここ暇はありません")).toBeVisible();
    expect(within(await whoToInvite()).getByRole("link", { name: "あきを誘う" })).toBeVisible();
    expect(screen.getByText("ここ暇がなくても、上の顔から「ここどう？」と誘えます")).toBeVisible();
    expect(screen.getByRole("link", { name: "暇な人いる？と募る" })).toHaveAttribute("href", "/broadcasts/new");
    expect(screen.queryByRole("button", { name: "友達を招待する" })).toBeNull();
    expect(screen.queryByText("まだ友達はいません")).toBeNull();
  });

  it("友達が0人：R2 の見出しと説明、主のボタン「友達にリンクを送る（LINEなど）」、その下の文字のリンク「ここどう？とリンクで誘う」だけ（T-93 決めたこと6）。主のボタンで発行のシートが開く", async () => {
    everyoneTab({
      "/api/v1/friends": empty,
      "/api/v1/invite-links": inviteLinks,
      "/api/v1/me": json({ id: uuid(900), displayName: "わたし", avatarUrl: null }),
    });
    renderApp();
    expect(await screen.findByText("まずは1人だけ、暇を共有してみよう")).toBeVisible();
    expect(screen.getByText("まだ誰もいません。よく遊ぶ友達にリンクを送っておくと、暇が重なった時だけ静かにわかります。")).toBeVisible();
    expect(screen.queryByText("まだ友達はいません")).toBeNull();
    // 空の状態の絵は、下のタブの「みんな」と同じ絵を56pxで（docs/specs/T-67-first-time-copy.md「12.」）
    const icon = screen.getByText("まずは1人だけ、暇を共有してみよう").parentElement?.querySelector("svg");
    expect(icon).toHaveAttribute("width", "56");
    expect(icon?.innerHTML).toContain("M3.5 19c.8-3 3-4.5 5.5-4.5s4.7 1.5 5.5 4.5M14.5 15.2c2.6-.5 4.8.8 5.8 3.8");
    expect(screen.queryByRole("region", { name: "誰を誘う？" })).toBeNull();
    expect(screen.queryByRole("link", { name: "暇な人いる？と募る" })).toBeNull();
    expect(screen.queryByText("まだ友達のここ暇はありません")).toBeNull();
    const main = screen.getByRole("main");
    // 自分のここ暇が0件のときの1行（docs/specs/T-111-zero-availability-nudge.md）の「入れる」「閉じる」は数えない
    const outsideNudge = (els: HTMLElement[]) => els.filter((el) => !el.closest('[aria-label="今週のここ暇"]'));
    expect(outsideNudge(within(main).getAllByRole("button"))).toHaveLength(1);
    const links = outsideNudge(within(main).getAllByRole("link"));
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAccessibleName("ここどう？とリンクで誘う");
    expect(links[0]).toHaveAttribute("href", "/invites/new?link=1");
    // 文字のリンク（ボタンの形にしない）
    expect(links[0]?.className).toMatch(/\btext-link underline\b/);

    await userEvent.click(screen.getByRole("button", { name: "友達にリンクを送る（LINEなど）" }));
    const sheet = await screen.findByRole("dialog", { name: "招待リンクを作る" });
    // 開くと既定で1本作り、URL を出す（docs/specs/T-65-review-small-fixes.md「4.」）
    expect(await within(sheet).findByLabelText("招待リンクのURL")).toHaveValue(INVITE_URL);
  });

  it("友達が0人でシートを開いたまま友達が1人になっても、シートは開いたままで、招待リンクを2本目は作らない（T-65「4.」）", async () => {
    // POST のたびに別の URL を返す（作り直されたら URL が替わって分かるように）
    let made = 0;
    const countingLinks: Route = (req) => {
      if (req.init.method !== "POST") return empty();
      made += 1;
      return json(
        { id: uuid(800 + made), url: `${INVITE_URL}${made}`, expiresAt: "2026-10-13T00:00:00.000Z", maxUses: 5, uses: 0, createdAt: "2026-10-10T00:00:00.000Z" },
        201,
      )();
    };
    everyoneTab({
      // 1回目は0人、取り直し（LINE から戻ったときの取り直しなど）では1人
      "/api/v1/friends": [empty, json({ items: [friend(1, "あき")], nextCursor: null })],
      "/api/v1/invite-links": countingLinks,
      "/api/v1/me": json({ id: uuid(900), displayName: "わたし", avatarUrl: null }),
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderApp(client);
    await userEvent.click(await screen.findByRole("button", { name: "友達にリンクを送る（LINEなど）" }));
    const sheet = await screen.findByRole("dialog", { name: "招待リンクを作る" });
    expect(await within(sheet).findByLabelText("招待リンクのURL")).toHaveValue(`${INVITE_URL}1`);

    await client.invalidateQueries({ queryKey: keys.friends.everyone() });
    expect(within(await whoToInvite()).getByRole("link", { name: "あきを誘う" })).toBeVisible();

    const still = screen.getByRole("dialog", { name: "招待リンクを作る" });
    expect(within(still).getByLabelText("招待リンクのURL")).toHaveValue(`${INVITE_URL}1`);
    expect(made).toBe(1);
  });
});

// 友達が1人のときの「みんな」（docs/specs/T-65-review-small-fixes.md「2.」）
describe("募るボタンの場所（友達の人数で分ける）", () => {
  it("友達が1人：「暇な人いる？と募る」を出さず「友達を招待する」。押すと招待リンクのシートが開く。顔の列と今ひまは今のまま", async () => {
    everyoneTab({
      "/api/v1/friends": json({ items: [friend(1, "あき")], nextCursor: null }),
      "/api/v1/invite-links": inviteLinks,
      "/api/v1/me": json({ id: uuid(900), displayName: "わたし", avatarUrl: null }),
    });
    renderApp();
    expect(within(await whoToInvite()).getByRole("link", { name: "あきを誘う" })).toBeVisible();
    const invite = await screen.findByRole("button", { name: "友達を招待する" });
    expect(invite.className).toContain("bg-action");
    expect(invite.className).toContain("w-full");
    expect(screen.queryByRole("link", { name: "暇な人いる？と募る" })).toBeNull();
    expect(screen.getByRole("region", { name: "今ひま" })).toBeVisible();
    await userEvent.click(invite);
    const sheet = await screen.findByRole("dialog", { name: "招待リンクを作る" });
    expect(await within(sheet).findByLabelText("招待リンクのURL")).toHaveValue(INVITE_URL);
  });

  it("友達が2人以上：募るボタンだけ（「友達を招待する」は出さない）", async () => {
    everyoneTab();
    renderApp();
    expect(await screen.findByRole("link", { name: "暇な人いる？と募る" })).toHaveAttribute("href", "/broadcasts/new");
    expect(screen.queryByRole("button", { name: "友達を招待する" })).toBeNull();
  });

  it("友達の一覧を読み込み中は、どちらも出さない", async () => {
    everyoneTab({ "/api/v1/friends": () => new Promise<Response>(() => {}) });
    renderApp();
    expect(await screen.findByRole("region", { name: "今ひま" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "暇な人いる？と募る" })).toBeNull();
    expect(screen.queryByRole("button", { name: "友達を招待する" })).toBeNull();
  });

  it("友達の一覧を読めないときは、募るボタンを出す", async () => {
    everyoneTab({ "/api/v1/friends": json({ type: "about:blank", title: "Internal Server Error", status: 500 }, 500) });
    renderApp();
    expect(await screen.findByText("友達を読み込めませんでした")).toBeVisible();
    expect(screen.getByRole("link", { name: "暇な人いる？と募る" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "友達を招待する" })).toBeNull();
    // 読めないことを0人として扱わない（#348 R2 の受け入れ基準）
    expect(screen.queryByText("まずは1人だけ、暇を共有してみよう")).toBeNull();
  });
});

describe("友達の詳細", () => {
  it("誘いの作成への入口は「誘う」（重なれば「あそぼ」、重ならなければ「ここどう？」になるため）", async () => {
    window.history.replaceState(null, "", `/friends/${uuid(1)}`);
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      [`/api/v1/friends/${uuid(1)}`]: json(friend(1, "あき")),
      [`/api/v1/friends/${uuid(1)}/availabilities`]: empty,
      [`/api/v1/friends/${uuid(1)}/wishes`]: empty,
      "/api/v1/friends": json({ items: [friend(1, "あき")], nextCursor: null }),
    });
    renderApp();
    const sheet = await screen.findByRole("dialog", { name: "あき" });
    expect(await within(sheet).findByRole("link", { name: "誘う" })).toHaveAttribute("href", `/invites/new?friend=${uuid(1)}`);
    expect(within(sheet).queryByRole("link", { name: "ここどう？と誘う" })).toBeNull();
  });
});

describe("みんなタブの動き（docs/specs/T-56-motion.md「M-06」「M-10」「M-11」「M-17」）", () => {
  it("日付の見出しは上に貼り付く（sticky）。友達の側の行には出入りの動き（Collapse）を付けない", async () => {
    everyoneTab({ "/api/v1/friend-availabilities": json({ items: [slot(1, "あき")], nextCursor: null }) });
    renderApp();
    const list = await screen.findByRole("region", { name: "みんなのここ暇" });
    const heading = within(list).getByRole("heading", { level: 2 });
    // スマホでは貼り付いたヘッダー（52px）の下、PC では一番上（docs/specs/T-66-invites-and-form.md「9.」）
    expect(heading).toHaveClass("sticky", "top-[52px]", "lg:top-0");
    expect(within(list).getAllByRole("listitem").length).toBeGreaterThan(0);
    expect(list.querySelector(".kh-collapse")).toBeNull();
  });

  it("ここ暇の読み込み中は、日付の帯と丸いチップの形の骨組み", async () => {
    everyoneTab({ "/api/v1/friend-availabilities": () => new Promise<Response>(() => {}) });
    renderApp();
    await waitFor(() => expect(document.querySelector('[role="status"][data-variant="chips"]')).not.toBeNull());
  });

  it("「誰を誘う？」の顔は、押している間に縮む（scale .95・press）", async () => {
    everyoneTab();
    renderApp();
    const face = within(await whoToInvite()).getByRole("link", { name: "あきを誘う" });
    expect(face).toHaveClass("active:scale-[.95]", "duration-(--duration-press)", "transition-transform");
  });
});

// 学生の時間帯（docs/specs/T-41-student-presets.md「振る舞い 4.」）
describe("友達の枠の名前（T-41）", () => {
  it("友達の枠は「名前 時刻」（放課後 15:30〜18:00）。名前のない枠は時刻だけ", async () => {
    everyoneTab({
      "/api/v1/friend-availabilities": json({
        items: [
          { ...slot(1, "あき"), startsAt: "2026-10-10T06:30:00.000Z", endsAt: "2026-10-10T09:00:00.000Z", label: null, presetLabel: "after_school" },
          { ...slot(2, "はる"), startsAt: "2026-10-10T10:00:00.000Z", endsAt: "2026-10-10T12:00:00.000Z", label: null, presetLabel: null },
        ],
        nextCursor: null,
      }),
    });
    renderApp();
    expect(await screen.findByText("放課後 15:30〜18:00")).toBeVisible();
    expect(screen.getByText("19:00〜21:00")).toBeVisible();
  });
});
