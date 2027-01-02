import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { json, mockFetch, renderApp, tokenBody, type Route } from "../test/helpers";

// グループ（docs/specs/T-68-ring-group.md「テスト計画」の画面）。時計は 2026-10-10T00:00:00Z（東京は土曜 09:00）

type Routes = Record<string, Route | Route[]>;

const RING_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_RING = "77777777-7777-4777-8777-777777777777";
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ref = (n: number) => `11111111-1111-4111-8111-${String(n).padStart(12, "0")}`;
const empty = json({ items: [], nextCursor: null });
const noContent = () => new Response(null, { status: 204 });
const problem = (status: number) => json({ type: "about:blank", title: "x", status, code: "not_found", requestId: "r" }, status);
const presets = json({
  day: { start: "11:00", end: "15:00", label: "day" },
  evening: { start: "16:00", end: "19:00", label: "evening" },
  night: { start: "19:00", end: "23:00", label: "night" },
});
const friend = (n: number, name: string) => ({
  id: uuid(n),
  displayName: name,
  avatarUrl: null,
  sharesMyAvailability: true,
  friendsSince: "2026-10-07T00:00:00.000Z",
});
const listItem = (id: string, name: string, isOwner = false) => ({
  id,
  name,
  isOwner,
  ownerName: isOwner ? "ゆう" : "あき",
  expiresAt: "2026-10-12T00:00:00.000Z",
  revokedAt: null,
  joinedAt: "2026-10-09T00:00:00.000Z",
});
const detail = (over: Record<string, unknown> = {}) => ({
  id: RING_ID,
  name: "地元の5人",
  isOwner: false,
  owner: { displayName: "あき", avatarUrl: null },
  link: null,
  ...over,
});
const member = (n: number, name: string, over: Record<string, unknown> = {}) => ({
  ref: ref(n),
  displayName: name,
  avatarUrl: null,
  isOwner: false,
  joinedAt: null,
  friendId: uuid(n),
  sharesMyAvailability: true,
  ...over,
});
/** べに（友達でない）・あき（作った人・友達）・ちか（友達・見せない） */
const membersForMember = json({
  items: [
    member(1, "あき", { isOwner: true }),
    member(2, "べに", { friendId: null, sharesMyAvailability: null }),
    member(3, "ちか", { sharesMyAvailability: false }),
  ],
  nextCursor: null,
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

const signedIn = (over: Routes = {}): Routes => ({
  "/api/v1/auth/refresh": json(tokenBody()),
  "/api/v1/me": json({ id: uuid(999), displayName: "ゆう", avatarUrl: null }),
  "/api/v1/friends": json({ items: [friend(1, "あき"), friend(3, "ちか"), friend(4, "そと")], nextCursor: null }),
  "/api/v1/invite-links": empty,
  "/api/v1/rings": json({ items: [listItem(RING_ID, "地元の5人")], nextCursor: null }),
  ...over,
});

const openRing = (over: Routes = {}) => {
  window.history.replaceState(null, "", `/rings/${RING_ID}`);
  return mockFetch(signedIn({ [`/api/v1/rings/${RING_ID}`]: json(detail()), [`/api/v1/rings/${RING_ID}/members`]: membersForMember, ...over }));
};

describe("グループの画面（入っている人）", () => {
  it("名前と作った人。友達の行だけ詳細へのリンクと「見せる」のスイッチ、友達でない行は名前だけ（印を出さない）", async () => {
    openRing();
    renderApp();
    expect(await screen.findByRole("heading", { name: "地元の5人" })).toBeVisible();
    expect(screen.getByText("あきさんのグループ")).toBeVisible();
    expect(screen.getByText("友達でない人には、名前とアイコンだけが見えます。ここ暇は友達にだけ見えます。右のスイッチで、自分の暇を見せるかを選べます。")).toBeVisible();
    const list = await screen.findByRole("list", { name: "グループの人" });
    expect(within(list).getByRole("link", { name: "あき" })).toHaveAttribute("href", `/friends/${uuid(1)}`);
    expect(within(list).getByText("作った人")).toBeVisible();
    expect(within(list).queryByRole("link", { name: "べに" })).toBeNull();
    expect(within(list).getByText("べに")).toBeVisible();
    expect(within(list).queryByText(/友達でない/)).toBeNull();
    expect(within(list).getAllByRole("switch")).toHaveLength(2);
    expect(within(list).getByRole("switch", { name: "ちかに自分の暇を見せる" })).not.toBeChecked();
    expect(within(list).queryByRole("button", { name: /外す/ })).toBeNull();
    // 作った人だけの操作は出ない
    expect(screen.queryByRole("button", { name: "名前を変える" })).toBeNull();
    expect(screen.queryByText("グループのリンク")).toBeNull();
    expect(screen.queryByRole("button", { name: "グループをなくす" })).toBeNull();
  });

  it("画面の題はグループの名前を入れず「グループ｜ここ暇」。名前のリンクと「このグループのここ暇を見る」は44px", async () => {
    openRing();
    renderApp();
    await screen.findByRole("heading", { name: "地元の5人" });
    expect(document.title).toBe("グループ｜ここ暇");
    const list = await screen.findByRole("list", { name: "グループの人" });
    expect(within(list).getByRole("link", { name: "あき" }).className).toContain("min-h-11");
    expect(screen.getByRole("link", { name: "このグループのここ暇を見る" }).className).toContain("min-h-11");
  });

  it("友達が2人以上なら「このグループで募る」（?ring=）。「このグループのここ暇を見る」は /?ring=", async () => {
    openRing();
    renderApp();
    expect(await screen.findByRole("link", { name: "このグループで募る" })).toHaveAttribute("href", `/broadcasts/new?ring=${RING_ID}`);
    expect(screen.getByRole("link", { name: "このグループのここ暇を見る" })).toHaveAttribute("href", `/?ring=${RING_ID}`);
  });

  it("友達が2人に満たなければ「このグループで募る」を出さない", async () => {
    openRing({
      [`/api/v1/rings/${RING_ID}/members`]: json({ items: [member(1, "あき", { isOwner: true }), member(2, "べに", { friendId: null, sharesMyAvailability: null })], nextCursor: null }),
    });
    renderApp();
    await screen.findByRole("list", { name: "グループの人" });
    expect(screen.queryByRole("link", { name: "このグループで募る" })).toBeNull();
    expect(screen.getByRole("link", { name: "このグループのここ暇を見る" })).toBeVisible();
  });

  it("スイッチは今の PATCH /friends/{id} を送る", async () => {
    const { calls } = openRing({ [`/api/v1/friends/${uuid(3)}`]: json({}) });
    renderApp();
    await userEvent.click(await screen.findByRole("switch", { name: "ちかに自分の暇を見せる" }));
    await waitFor(() => {
      const req = calls.find((c) => c.url === `/api/v1/friends/${uuid(3)}` && c.init.method === "PATCH");
      expect(JSON.parse(String(req?.init.body))).toEqual({ sharesMyAvailability: true });
    });
  });

  it("グループから抜けるの確認の文が「30日のあいだ」になり、抜けると友達タブへ", async () => {
    const { calls } = openRing({ [`/api/v1/rings/${RING_ID}/leave`]: noContent });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "グループから抜ける" }));
    expect(screen.getByText("抜けても友達はそのままです。このあと入る人とは友達になりません。誰にも知らせません。30日のあいだ、作った人の一覧に残ります。")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "抜ける" }));
    await waitFor(() => expect(calls.some((c) => c.url === `/api/v1/rings/${RING_ID}/leave`)).toBe(true));
    await waitFor(() => expect(window.location.pathname).toBe("/friends"));
  });

  it("入っていない・消えた（404）なら「このグループは見つかりません」", async () => {
    openRing({ [`/api/v1/rings/${RING_ID}`]: problem(404), [`/api/v1/rings/${RING_ID}/members`]: problem(404) });
    renderApp();
    expect(await screen.findByText("このグループは見つかりません")).toBeVisible();
  });
});

describe("グループの画面（作った人）", () => {
  const ownerDetail = (link: { expiresAt: string; active: boolean }) => detail({ isOwner: true, owner: { displayName: "ゆう", avatarUrl: null }, link });
  const ownerMembers = json({
    items: [member(2, "べに", { joinedAt: "2026-10-09T01:00:00.000Z" }), member(3, "ちか", { joinedAt: "2026-10-09T02:00:00.000Z" })],
    nextCursor: null,
  });
  const openOwner = (link = { expiresAt: "2026-10-12T00:00:00.000Z", active: true }, over: Routes = {}) =>
    openRing({ [`/api/v1/rings/${RING_ID}`]: json(ownerDetail(link)), [`/api/v1/rings/${RING_ID}/members`]: ownerMembers, ...over });

  it("名前を変えると PATCH を送り、見出しが変わって、保存のボタンが「✓ 保存しました」になる", async () => {
    const renamed = ownerDetail({ expiresAt: "2026-10-12T00:00:00.000Z", active: true });
    const { calls } = openOwner(undefined, {
      [`/api/v1/rings/${RING_ID}`]: (req) => (req.init.method === "PATCH" ? json({ ...renamed, name: "いつもの4人" })() : json(renamed)()),
    });
    renderApp();
    expect(await screen.findByText("ゆうさんのグループ")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "名前を変える" }));
    const input = screen.getByLabelText("グループの名前");
    await userEvent.clear(input);
    await userEvent.type(input, "いつもの4人");
    await userEvent.click(screen.getByRole("button", { name: "保存する" }));
    expect(await screen.findByRole("heading", { name: "いつもの4人" })).toBeVisible();
    // 保存できたことはボタンそのもので伝える（T-54）
    expect(screen.getByRole("button", { name: /保存しました/ })).toBeVisible();
    const req = calls.find((c) => c.init.method === "PATCH");
    expect(JSON.parse(String(req?.init.body))).toEqual({ name: "いつもの4人" });
  });

  it("リンクが使えるとき：期限と「リンクを止める」。新しいリンクのシートは名前の欄なしで「前のリンクは使えなくなります。」、作ると共有の画面", async () => {
    const { calls } = openOwner(undefined, {
      [`/api/v1/rings/${RING_ID}/link`]: json({ url: "https://app.test/group#t=new", expiresAt: "2026-10-13T00:00:00.000Z" }, 201),
    });
    renderApp();
    expect(await screen.findByText("10/12（月）まで入れます")).toBeVisible();
    expect(screen.getByRole("button", { name: "リンクを止める" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "新しいリンクを作る" }));
    const dialog = await screen.findByRole("dialog", { name: "新しいリンクを作る" });
    expect(within(dialog).queryByLabelText("グループの名前")).toBeNull();
    expect(within(dialog).getByText("前のリンクは使えなくなります。入っている人はそのままです。")).toBeVisible();
    await userEvent.click(within(dialog).getByRole("button", { name: "7日" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "リンクを作る" }));
    expect(await within(dialog).findByRole("button", { name: "共有する" })).toBeVisible();
    expect(within(dialog).getByLabelText("グループのリンクのURL")).toHaveValue("https://app.test/group#t=new");
    const req = calls.find((c) => c.url === `/api/v1/rings/${RING_ID}/link`);
    expect(JSON.parse(String(req?.init.body))).toEqual({ expiresInDays: 7 });
  });

  it("リンクが使えないとき：「今はこのリンクで入れません」で、止めるはなく、新しいリンクのシートに前のリンクの1行は出ない", async () => {
    openOwner({ expiresAt: "2026-10-09T00:00:00.000Z", active: false });
    renderApp();
    expect(await screen.findByText("今はこのリンクで入れません")).toBeVisible();
    expect(screen.getByText("入っている人は、そのままグループに残ります。")).toBeVisible();
    expect(screen.queryByRole("button", { name: "リンクを止める" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "新しいリンクを作る" }));
    const dialog = await screen.findByRole("dialog", { name: "新しいリンクを作る" });
    expect(within(dialog).queryByText(/前のリンクは使えなくなります/)).toBeNull();
  });

  it("10人のときは「10人になったので、もう入れません」", async () => {
    const nine = Array.from({ length: 9 }, (_, i) => member(10 + i, `人${i}`, { joinedAt: "2026-10-09T01:00:00.000Z" }));
    openOwner({ expiresAt: "2026-10-12T00:00:00.000Z", active: false }, { [`/api/v1/rings/${RING_ID}/members`]: json({ items: nine, nextCursor: null }) });
    renderApp();
    expect(await screen.findByText("10人になったので、もう入れません")).toBeVisible();
  });

  it("新しいリンクの429は静かに出す", async () => {
    openOwner(undefined, { [`/api/v1/rings/${RING_ID}/link`]: problem(429) });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "新しいリンクを作る" }));
    const dialog = await screen.findByRole("dialog", { name: "新しいリンクを作る" });
    await userEvent.click(within(dialog).getByRole("button", { name: "リンクを作る" }));
    const msg = await within(dialog).findByText("たくさん作ったので、少し時間をおいてください。");
    expect(msg.className).not.toMatch(/red|rose|danger/);
  });

  it("外すの確認。リンクが使えるあいだに外すと「外しました。」と「リンクも止める」", async () => {
    const { calls } = openOwner(undefined, {
      [`/api/v1/rings/${RING_ID}/members/${ref(2)}/remove`]: noContent,
      [`/api/v1/rings/${RING_ID}/revoke`]: noContent,
    });
    renderApp();
    const list = await screen.findByRole("list", { name: "グループの人" });
    await userEvent.click(within(list).getByRole("button", { name: "べにを外す" }));
    expect(screen.getByText("べにさんをグループから外しますか。このグループでできたべにさんとの友達もなくなります。誰にも知らせません。")).toBeVisible();
    await userEvent.click(within(list).getByRole("button", { name: "外す" }));
    expect(await screen.findByText("外しました。")).toBeVisible();
    expect(screen.getByText("リンクを持っている人は、ログインせずに開くとグループの人の名前とアイコンを見られます。")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "リンクも止める" }));
    await waitFor(() => expect(calls.some((c) => c.url === `/api/v1/rings/${RING_ID}/revoke`)).toBe(true));
  });

  it("10人で止まっていたリンクは、外すと席が空いて使えるようになるので、リンクの状態を読み直して「リンクも止める」を出す", async () => {
    const full = ownerDetail({ expiresAt: "2026-10-12T00:00:00.000Z", active: false });
    const reopened = ownerDetail({ expiresAt: "2026-10-12T00:00:00.000Z", active: true });
    const { calls } = openOwner(undefined, {
      [`/api/v1/rings/${RING_ID}`]: [json(full), json(reopened)],
      [`/api/v1/rings/${RING_ID}/members/${ref(2)}/remove`]: noContent,
    });
    renderApp();
    expect(await screen.findByText(/もう入れません|今はこのリンクで入れません/)).toBeVisible();
    const list = await screen.findByRole("list", { name: "グループの人" });
    await userEvent.click(within(list).getByRole("button", { name: "べにを外す" }));
    await userEvent.click(within(list).getByRole("button", { name: "外す" }));
    expect(await screen.findByText("外しました。")).toBeVisible();
    expect(await screen.findByRole("button", { name: "リンクも止める" })).toBeVisible();
    expect(calls.filter((c) => c.url === `/api/v1/rings/${RING_ID}` && (c.init.method ?? "GET") === "GET")).toHaveLength(2);
  });

  it("グループをなくすの確認。なくすと DELETE を送り、友達タブへ移って「グループをなくしました。」", async () => {
    const { calls } = openOwner(undefined, {
      [`/api/v1/rings/${RING_ID}`]: (req) => (req.init.method === "DELETE" ? noContent() : json(ownerDetail({ expiresAt: "2026-10-12T00:00:00.000Z", active: true }))()),
    });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "グループをなくす" }));
    expect(screen.getByText("地元の5人をなくしますか。このグループでできた友達はそのままです。誰にも知らせません。")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "なくす" }));
    await waitFor(() => expect(calls.some((c) => c.url === `/api/v1/rings/${RING_ID}` && c.init.method === "DELETE")).toBe(true));
    await waitFor(() => expect(window.location.pathname).toBe("/friends"));
    expect(await screen.findByText("グループをなくしました。")).toBeVisible();
  });
});

const slot = (n: number, name: string) => ({
  friend: { id: uuid(n), displayName: name, avatarUrl: null },
  startsAt: "2026-10-10T10:00:00.000Z",
  endsAt: "2026-10-10T14:00:00.000Z",
  label: "night",
  overlapsMine: false,
});

describe("グループの一覧（友達タブの節）", () => {
  it("続きがあれば最後まで読む（50件より多くても、古いグループを落とさない）", async () => {
    window.history.replaceState(null, "", "/friends");
    const { calls } = mockFetch(
      signedIn({
        "/api/v1/rings": (req) =>
          req.url.includes("cursor=")
            ? json({ items: [listItem(OTHER_RING, "ゼミの4人")], nextCursor: null })()
            : json({ items: [listItem(RING_ID, "地元の5人")], nextCursor: "next-page" })(),
      }),
    );
    renderApp();
    const list = await screen.findByRole("list", { name: "グループ" });
    expect(await within(list).findByRole("link", { name: /ゼミの4人/ })).toBeVisible();
    expect(within(list).getByRole("link", { name: /地元の5人/ })).toBeVisible();
    expect(calls.some((c) => c.url.startsWith("/api/v1/rings?") && c.url.includes("cursor=next-page"))).toBe(true);
  });
});

describe("「みんな」のグループのチップ", () => {
  const everyone = (search: string, over: Routes = {}) => {
    window.history.replaceState(null, "", `/${search}`);
    return mockFetch(
      signedIn({
        "/api/v1/rings": json({ items: [listItem(RING_ID, "地元の5人"), listItem(OTHER_RING, "ゼミの4人", true)], nextCursor: null }),
        "/api/v1/friend-availabilities": (req) =>
          json({ items: req.url.includes("ringId=") ? [slot(1, "あき")] : [slot(1, "あき"), slot(4, "そと")], nextCursor: null })(),
        [`/api/v1/rings/${RING_ID}/members`]: membersForMember,
        "/api/v1/friend-wishes": empty,
        "/api/v1/availabilities": empty,
        ...over,
      }),
    );
  };

  it("入っているグループがあれば「みんな」とグループのチップ。押すと ?ring= になり、ringId で読み、顔の列もグループの友達だけ", async () => {
    const { calls } = everyone("");
    renderApp();
    const group = await screen.findByRole("group", { name: "グループで絞る" });
    expect(within(group).getByRole("button", { name: "みんな" })).toHaveAttribute("aria-pressed", "true");
    expect(within(group).getAllByRole("button").map((b) => b.textContent)).toEqual(["みんな", "地元の5人", "ゼミの4人"]);
    expect((await screen.findAllByText("そと")).length).toBeGreaterThan(0);
    await userEvent.click(within(group).getByRole("button", { name: "地元の5人" }));
    await waitFor(() => expect(window.location.search).toBe(`?ring=${RING_ID}`));
    await waitFor(() => expect(calls.some((c) => c.url.startsWith("/api/v1/friend-availabilities?") && c.url.includes(`ringId=${RING_ID}`))).toBe(true));
    expect(within(group).getByRole("button", { name: "地元の5人" })).toHaveAttribute("aria-pressed", "true");
    const faces = await screen.findByRole("region", { name: "誰を誘う？" });
    await waitFor(() => expect(within(faces).getAllByRole("link")).toHaveLength(2));
    // 読み上げの名前で確かめる（docs/specs/T-47-a11y.md「4.」）
    const faceLinks = within(faces).getAllByRole("link");
    ["あきを誘う", "ちかを誘う"].forEach((name, i) => expect(faceLinks[i]).toHaveAccessibleName(name));
    expect(screen.getByRole("link", { name: "暇な人いる？と募る" })).toHaveAttribute("href", `/broadcasts/new?ring=${RING_ID}`);
  });

  it("絞った一覧が空なら「このグループの友達のここ暇はまだありません」", async () => {
    everyone(`?ring=${RING_ID}`, { "/api/v1/friend-availabilities": empty });
    renderApp();
    expect(await screen.findByText("このグループの友達のここ暇はまだありません")).toBeVisible();
  });

  it("グループが消えた・外された（404）なら「みんな」に戻す", async () => {
    everyone(`?ring=${RING_ID}`, {
      "/api/v1/friend-availabilities": (req) => (req.url.includes("ringId=") ? problem(404)() : json({ items: [slot(4, "そと")], nextCursor: null })()),
    });
    renderApp();
    await waitFor(() => expect(window.location.search).toBe(""));
    expect((await screen.findAllByText("そと")).length).toBeGreaterThan(0);
  });

  it("入っているグループがなければチップの列を出さない", async () => {
    everyone("", { "/api/v1/rings": empty });
    renderApp();
    await screen.findByRole("region", { name: "誰を誘う？" });
    expect(screen.queryByRole("group", { name: "グループで絞る" })).toBeNull();
  });
});

describe("募集の宛先のグループのチップ", () => {
  const newBroadcast = (search: string) => {
    window.history.replaceState(null, "", `/broadcasts/new${search}`);
    return mockFetch(
      signedIn({
        "/api/v1/friends": json({ items: [friend(1, "あき"), friend(3, "ちか"), friend(4, "そと"), friend(5, "ひと")], nextCursor: null }),
        "/api/v1/rings": json({ items: [listItem(RING_ID, "地元の5人"), listItem(OTHER_RING, "ゼミの4人", true)], nextCursor: null }),
        [`/api/v1/rings/${RING_ID}/members`]: membersForMember,
        // ゼミの4人の友達はそと1人だけ
        [`/api/v1/rings/${OTHER_RING}/members`]: json({ items: [member(4, "そと"), member(6, "しらない", { friendId: null, sharesMyAvailability: null })], nextCursor: null }),
        "/api/v1/me/presets": presets,
        "/api/v1/friend-availabilities": empty,
        "/api/v1/friend-wishes": empty,
        "/api/v1/availabilities": empty,
      }),
    );
  };
  const checked = (list: HTMLElement) =>
    within(list)
      .getAllByRole("checkbox")
      .filter((c) => (c as HTMLInputElement).checked)
      .map((c) => c.closest("label")?.textContent);

  it("?ring= で開くと、そのグループの友達だけを選んだ状態。チップは押された見た目", async () => {
    newBroadcast(`?ring=${RING_ID}`);
    renderApp();
    expect(await screen.findByText("2人")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "宛先を変える" }));
    const list = screen.getByRole("list", { name: "宛先" });
    expect(checked(list)).toEqual(["あき", "ちか"]);
    const chips = screen.getByRole("group", { name: "グループでまとめて選ぶ" });
    expect(within(chips).getByRole("button", { name: "地元の5人" })).toHaveAttribute("aria-pressed", "true");
  });

  it("チップを押すとグループの友達をまとめて外し、もう一度押すとまとめて足す。友達が2人に満たないグループは押せない", async () => {
    newBroadcast("");
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "宛先を変える" }));
    const list = screen.getByRole("list", { name: "宛先" });
    // ?ring がなければ今のとおり全員
    expect(checked(list)).toEqual(["あき", "ちか", "そと", "ひと"]);
    const chips = await screen.findByRole("group", { name: "グループでまとめて選ぶ" });
    const jimoto = within(chips).getByRole("button", { name: "地元の5人" });
    expect(jimoto).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(jimoto);
    expect(checked(list)).toEqual(["そと", "ひと"]);
    expect(jimoto).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(jimoto);
    expect(checked(list)).toEqual(["あき", "ちか", "そと", "ひと"]);
    expect(within(chips).getByRole("button", { name: "ゼミの4人" })).toBeDisabled();
    expect(screen.getByText("ゼミの4人：このグループの友達が2人以上いると選べます")).toBeVisible();
  });
});
