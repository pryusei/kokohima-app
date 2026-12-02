import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RING_MAX_MEMBERS } from "@kokohima/shared";
import { tokenStore } from "../auth/tokenStore";
import { json, mockFetch, renderApp, tokenBody } from "../test/helpers";

// 輪のリンク（docs/specs/T-38-ring-link.md「テスト計画」のフロント）

const RING_ID = "33333333-3333-4333-8333-333333333333";
const REF_B = "44444444-4444-4444-8444-444444444444";
const REF_C = "55555555-5555-4555-8555-555555555555";
const OWNER_REF = "66666666-6666-4666-8666-666666666666";
const me = (displayName: string | null) => ({ id: "6f1c1f9e-6c2a-4c55-9b7e-2d1f0b0c4a11", displayName, avatarUrl: null });
const lookup = (over: Record<string, unknown> = {}) => ({
  ringId: RING_ID,
  name: "地元の5人",
  owner: { displayName: "あき", avatarUrl: null },
  members: [
    { ref: REF_B, displayName: "べに", avatarUrl: null },
    { ref: REF_C, displayName: "ちか", avatarUrl: null },
  ],
  alreadyMember: false,
  ...over,
});
const joined = json({ ring: { id: RING_ID, name: "地元の5人" }, newFriends: [], alreadyMember: false }, 201);
const empty = json({ items: [], nextCursor: null });
const problem = (status: number) => json({ type: "about:blank", title: "x", status, code: "x", requestId: "r" }, status);

beforeEach(() => {
  tokenStore.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const signedIn = (extra: Record<string, ReturnType<typeof json>> = {}) => ({
  "/api/v1/auth/refresh": json(tokenBody()),
  "/api/v1/me": json(me("ゆう")),
  "/api/v1/friends": empty,
  "/api/v1/invite-links": empty,
  "/api/v1/rings": empty,
  ...extra,
});

describe("輪のリンクの受け口", () => {
  it("未ログインでも /login に移さず、名前の画面も出さず、トークンを URL から消してストレージに置かない", async () => {
    window.history.replaceState(null, "", "/ring#t=secret-ring-token");
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const { calls } = mockFetch({ "/api/v1/auth/refresh": json({}, 401), "/api/v1/rings/lookup": json(lookup()) });
    renderApp();
    expect(await screen.findByRole("heading", { name: "地元の5人" })).toBeVisible();
    expect(screen.getByText("あきさんの輪")).toBeVisible();
    expect(window.location.pathname).toBe("/ring");
    expect(window.location.hash).toBe("");
    expect(setItem).not.toHaveBeenCalled();
    const req = calls.find((c) => c.url === "/api/v1/rings/lookup");
    expect(JSON.parse(String(req?.init.body))).toEqual({ token: "secret-ring-token" });
    expect(new Headers(req?.init.headers).get("Authorization")).toBeNull();
    expect(await screen.findByRole("link", { name: "Googleでログイン" })).toHaveAttribute("href", "/api/v1/auth/google/start?returnTo=%2Fring");
    expect(screen.queryByText("表示名を決めてください")).toBeNull();
  });

  it("作った人の行はチェックなし、輪の人はすべてチェックつき。スイッチの下に名前とアイコンが見える1行。オフにすると一覧が隠れる", async () => {
    window.history.replaceState(null, "", "/ring#t=t");
    mockFetch(signedIn({ "/api/v1/rings/lookup": json(lookup()) }));
    renderApp();
    const owner = await screen.findByRole("list", { name: "作った人" });
    expect(within(owner).getByText("あき")).toBeVisible();
    expect(within(owner).queryByRole("checkbox")).toBeNull();
    const list = screen.getByRole("list", { name: "輪の人" });
    const boxes = within(list).getAllByRole("checkbox");
    expect(boxes).toHaveLength(2);
    for (const b of boxes) expect(b).toBeChecked();
    expect(screen.getByText("オンで入ると、このリンクを開いた人に、あなたの名前とアイコンが見えます。")).toBeVisible();
    expect(screen.getByText("友達になった人には、あなたのここ暇が見えます。あとで友達ごとに見せないにできます。")).toBeVisible();
    await userEvent.click(screen.getByRole("switch", { name: /この輪の人と友達になる/ }));
    expect(screen.queryByRole("list", { name: "輪の人" })).toBeNull();
    expect(screen.getByText("あきさんとだけ友達になります。")).toBeVisible();
  });

  it("join にはチェックの付いた ref だけを送り、入ったら友達タブへ", async () => {
    window.history.replaceState(null, "", "/ring#t=t");
    const { calls } = mockFetch(signedIn({ "/api/v1/rings/lookup": json(lookup()), "/api/v1/rings/join": joined }));
    renderApp();
    const list = await screen.findByRole("list", { name: "輪の人" });
    await userEvent.click(within(list).getByRole("checkbox", { name: /べに/ }));
    await userEvent.click(screen.getByRole("button", { name: "輪に入る" }));
    await waitFor(() => expect(window.location.pathname).toBe("/friends"));
    const req = calls.find((c) => c.url === "/api/v1/rings/join");
    expect(JSON.parse(String(req?.init.body))).toEqual({ ringId: RING_ID, connectWithMembers: true, memberRefs: [REF_C] });
    // ログインしていれば lookup にアクセストークンを付ける
    const lk = calls.find((c) => c.url === "/api/v1/rings/lookup");
    expect(new Headers(lk?.init.headers).get("Authorization")).toBe("Bearer access-1");
  });

  it("スイッチをオフにして入ると connectWithMembers = false で ref を送らない", async () => {
    window.history.replaceState(null, "", "/ring#t=t");
    const { calls } = mockFetch(signedIn({ "/api/v1/rings/lookup": json(lookup()), "/api/v1/rings/join": joined }));
    renderApp();
    await userEvent.click(await screen.findByRole("switch", { name: /この輪の人と友達になる/ }));
    await userEvent.click(screen.getByRole("button", { name: "輪に入る" }));
    await waitFor(() => expect(window.location.pathname).toBe("/friends"));
    const req = calls.find((c) => c.url === "/api/v1/rings/join");
    expect(JSON.parse(String(req?.init.body))).toEqual({ ringId: RING_ID, connectWithMembers: false, memberRefs: [] });
  });

  it("members が空でもスイッチとその下の1行を出し、オンのまま入れる", async () => {
    window.history.replaceState(null, "", "/ring#t=t");
    const { calls } = mockFetch(signedIn({ "/api/v1/rings/lookup": json(lookup({ members: [] })), "/api/v1/rings/join": joined }));
    renderApp();
    const sw = await screen.findByRole("switch", { name: /この輪の人と友達になる/ });
    expect(sw).toBeChecked();
    expect(screen.getByText("オンで入ると、このリンクを開いた人に、あなたの名前とアイコンが見えます。")).toBeVisible();
    expect(screen.getByText("まだ輪の人はいません。このあと入る人がチェックを付けたまま入ると、その人と友達になります。")).toBeVisible();
    expect(screen.queryByRole("list", { name: "輪の人" })).toBeNull();
    await userEvent.click(await screen.findByRole("button", { name: "輪に入る" }));
    await waitFor(() => expect(window.location.pathname).toBe("/friends"));
    const req = calls.find((c) => c.url === "/api/v1/rings/join");
    expect(JSON.parse(String(req?.init.body))).toEqual({ ringId: RING_ID, connectWithMembers: true, memberRefs: [] });
  });

  it("members が空でもオフにでき、オフなら作った人とだけ友達になると出て connectWithMembers = false で入る", async () => {
    window.history.replaceState(null, "", "/ring#t=t");
    const { calls } = mockFetch(signedIn({ "/api/v1/rings/lookup": json(lookup({ members: [] })), "/api/v1/rings/join": joined }));
    renderApp();
    await userEvent.click(await screen.findByRole("switch", { name: /この輪の人と友達になる/ }));
    expect(screen.getByText("あきさんとだけ友達になります。")).toBeVisible();
    await userEvent.click(await screen.findByRole("button", { name: "輪に入る" }));
    await waitFor(() => expect(window.location.pathname).toBe("/friends"));
    const req = calls.find((c) => c.url === "/api/v1/rings/join");
    expect(JSON.parse(String(req?.init.body))).toEqual({ ringId: RING_ID, connectWithMembers: false, memberRefs: [] });
  });

  it("名前がなければ欄が出て、PATCH /me → join の順に呼び、入ったら /welcome", async () => {
    window.history.replaceState(null, "", "/ring#t=t");
    const { calls } = mockFetch({
      ...signedIn({ "/api/v1/rings/lookup": json(lookup()), "/api/v1/rings/join": joined }),
      "/api/v1/me": [json(me(null)), json(me("なな"))],
    });
    renderApp();
    await userEvent.type(await screen.findByLabelText("あなたの表示名"), "なな");
    await userEvent.click(screen.getByRole("button", { name: "これで輪に入る" }));
    await waitFor(() => expect(window.location.pathname).toBe("/welcome"));
    const order = calls.map((c) => `${c.init.method ?? "GET"} ${c.url}`).filter((c) => c.startsWith("PATCH") || c.includes("/rings/join"));
    expect(order).toEqual(["PATCH /api/v1/me", "POST /api/v1/rings/join"]);
  });

  it("名前の保存に失敗したら join を呼ばない", async () => {
    window.history.replaceState(null, "", "/ring#t=t");
    const { calls } = mockFetch({
      ...signedIn({ "/api/v1/rings/lookup": json(lookup()), "/api/v1/rings/join": joined }),
      "/api/v1/me": [json(me(null)), problem(400)],
    });
    renderApp();
    await userEvent.type(await screen.findByLabelText("あなたの表示名"), "なな");
    await userEvent.click(screen.getByRole("button", { name: "これで輪に入る" }));
    expect(await screen.findByText("保存できませんでした。1〜20文字で入力してください。")).toBeVisible();
    expect(calls.some((c) => c.url === "/api/v1/rings/join")).toBe(false);
  });

  it("alreadyMember なら、スイッチとボタンの代わりに「もうこの輪に入っています」と輪の画面へのリンク", async () => {
    window.history.replaceState(null, "", "/ring#t=t");
    mockFetch(signedIn({ "/api/v1/rings/lookup": json(lookup({ alreadyMember: true, members: [] })) }));
    renderApp();
    expect(await screen.findByText(/もうこの輪に入っています/)).toBeVisible();
    expect(screen.getByRole("link", { name: "輪の画面へ" })).toHaveAttribute("href", `/rings/${RING_ID}`);
    expect(screen.queryByRole("button", { name: "輪に入る" })).toBeNull();
  });

  it("使えないリンク・入れなかった・通信エラーは静かな文言（赤を使わない）", async () => {
    window.history.replaceState(null, "", "/ring#t=t");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401), "/api/v1/rings/lookup": problem(404) });
    const first = renderApp();
    const text = await screen.findByText("このリンクは使えません。作った人に新しいリンクをもらってください。");
    expect(text.className).not.toMatch(/red|rose|danger/);
    first.unmount();

    window.history.replaceState(null, "", "/ring#t=t");
    mockFetch(signedIn({ "/api/v1/rings/lookup": json(lookup()), "/api/v1/rings/join": problem(404) }));
    const second = renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "輪に入る" }));
    expect(await screen.findByText("入れませんでした。リンクをもう一度開いてください。")).toBeVisible();
    second.unmount();

    window.history.replaceState(null, "", "/ring#t=t");
    mockFetch({
      ...signedIn({ "/api/v1/rings/lookup": json(lookup()) }),
      "/api/v1/rings/join": () => Promise.reject(new TypeError("offline")),
    });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "輪に入る" }));
    expect(await screen.findByRole("link", { name: "友達タブ" })).toHaveAttribute("href", "/friends");
  });

  it("LINE の中のブラウザでは、未ログインのときに「ブラウザで開き直す」が /ring?openExternalBrowser=1#t= になる", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone) Line/14.0.0");
    window.history.replaceState(null, "", "/ring#t=abc");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401), "/api/v1/rings/lookup": json(lookup()) });
    renderApp();
    await screen.findByRole("heading", { name: "地元の5人" });
    const links = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(links).toContain("/ring?openExternalBrowser=1#t=abc");
  });

  it("X の中のブラウザでは、未ログインのときに X の帯を出し、開き直しのボタンは出さない（T-82）", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Twitter for iPhone/10.70",
    );
    window.history.replaceState(null, "", "/ring#t=abc");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401), "/api/v1/rings/lookup": json(lookup()) });
    renderApp();
    await screen.findByRole("heading", { name: "地元の5人" });
    const notice = await screen.findByRole("region", { name: "ブラウザで開き直す" });
    expect(notice).toHaveTextContent("Xの中で開いています。Googleでログインするときは、ブラウザで開き直してください。");
    expect(screen.queryByRole("link", { name: "ブラウザで開き直す" })).toBeNull();
    expect(notice.className).not.toMatch(/red|rose|error|warn/);
  });
});

describe("輪のリンクのシート", () => {
  it("名前・期限・説明の1行。作ったら欄と「リンクを作る」が隠れ、「共有する」が主のボタン。LINEで送るは本文と openExternalBrowser=1", async () => {
    window.history.replaceState(null, "", "/friends");
    const { calls } = mockFetch({
      ...signedIn(),
      "/api/v1/rings": [
        empty,
        json({ id: RING_ID, name: "地元", url: "https://app.test/ring#t=tok", expiresAt: "2026-12-01T00:00:00.000Z", createdAt: "2026-11-28T00:00:00.000Z" }, 201),
        empty,
      ],
    });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "輪のリンクを作る" }));
    const dialog = await screen.findByRole("dialog", { name: "輪のリンクを作る" });
    expect(within(dialog).getByText("リンクを持つ人に、輪の名前と、入っている人の名前とアイコンが見えます。")).toBeVisible();
    expect(within(dialog).getByRole("button", { name: "3日" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.type(within(dialog).getByLabelText("輪の名前"), "地元");
    await userEvent.click(within(dialog).getByRole("button", { name: "7日" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "リンクを作る" }));
    expect(await within(dialog).findByRole("button", { name: "共有する" })).toBeVisible();
    expect(within(dialog).queryByLabelText("輪の名前")).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "リンクを作る" })).toBeNull();
    expect(within(dialog).getByRole("button", { name: "コピー" })).toBeVisible();
    expect(within(dialog).getByText("このURLはこの画面でしか表示できません。今のうちに輪の人に送ってください。")).toBeVisible();
    const line = within(dialog).getByRole("link", { name: "LINEで送る" }).getAttribute("href") ?? "";
    const text = new URL(line).searchParams.get("text");
    expect(text).toBe("ここ暇の輪に入ってね\nhttps://app.test/ring?openExternalBrowser=1#t=tok");
    const post = calls.find((c) => c.url === "/api/v1/rings" && c.init.method === "POST");
    expect(JSON.parse(String(post?.init.body))).toEqual({ name: "地元", expiresInDays: 7 });
  });

  it("429 は「たくさん作ったので、少し時間をおいてください。」を静かに出す", async () => {
    window.history.replaceState(null, "", "/friends");
    mockFetch({ ...signedIn(), "/api/v1/rings": [empty, problem(429), empty] });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "輪のリンクを作る" }));
    const dialog = await screen.findByRole("dialog", { name: "輪のリンクを作る" });
    await userEvent.type(within(dialog).getByLabelText("輪の名前"), "地元");
    await userEvent.click(within(dialog).getByRole("button", { name: "リンクを作る" }));
    const msg = await within(dialog).findByText("たくさん作ったので、少し時間をおいてください。");
    expect(msg.className).not.toMatch(/red|rose|danger/);
  });
});

const ring = (over: Record<string, unknown> = {}) => ({
  id: RING_ID,
  name: "地元の5人",
  isOwner: true,
  ownerName: "ゆう",
  expiresAt: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString(),
  revokedAt: null,
  joinedAt: "2026-11-28T00:00:00.000Z",
  ...over,
});
const memberList = json({
  items: [
    { ref: OWNER_REF, displayName: "ゆう", avatarUrl: null, isOwner: true, joinedAt: "2026-11-28T00:00:00.000Z" },
    { ref: REF_B, displayName: "べに", avatarUrl: null, isOwner: false, joinedAt: "2026-11-28T01:00:00.000Z" },
  ],
  nextCursor: null,
});

describe("友達タブの節「輪」と輪の画面", () => {
  it("入っている輪があるときだけ節「輪」が出て、作った輪には印。押すと輪の画面", async () => {
    window.history.replaceState(null, "", "/friends");
    mockFetch({
      ...signedIn({ "/api/v1/rings": json({ items: [ring(), ring({ id: "77777777-7777-4777-8777-777777777777", name: "部活", isOwner: false, ownerName: "あき" })], nextCursor: null }) }),
      "/api/v1/rings/33333333-3333-4333-8333-333333333333/members": memberList,
    });
    renderApp();
    const list = await screen.findByRole("list", { name: "輪" });
    expect(within(list).getAllByText("作った輪")).toHaveLength(1);
    await userEvent.click(within(list).getByRole("link", { name: /地元の5人/ }));
    await waitFor(() => expect(window.location.pathname).toBe(`/rings/${RING_ID}`));
  });

  it("入っている輪がなければ節「輪」は出ない", async () => {
    window.history.replaceState(null, "", "/friends");
    mockFetch(signedIn());
    renderApp();
    await screen.findByRole("button", { name: "輪のリンクを作る" });
    expect(screen.queryByRole("list", { name: "輪" })).toBeNull();
  });

  it("作った人：一覧と外すの確認。リンクが使えるあいだに外すと「外しました。」と名前とアイコンが見える1行と「リンクも止める」が出て、押すと revoke", async () => {
    window.history.replaceState(null, "", `/rings/${RING_ID}`);
    const { calls } = mockFetch({
      ...signedIn({ "/api/v1/rings": json({ items: [ring()], nextCursor: null }) }),
      [`/api/v1/rings/${RING_ID}/members`]: memberList,
      [`/api/v1/rings/${RING_ID}/members/${REF_B}/remove`]: () => new Response(null, { status: 204 }),
      [`/api/v1/rings/${RING_ID}/revoke`]: () => new Response(null, { status: 204 }),
    });
    renderApp();
    expect(await screen.findByText(/まで入れます$/)).toBeVisible();
    const list = await screen.findByRole("list", { name: "輪の人" });
    expect(within(list).getByText("作った人")).toBeVisible();
    expect(within(list).getAllByRole("button", { name: /外す/ })).toHaveLength(1);
    await userEvent.click(within(list).getByRole("button", { name: "べにを外す" }));
    expect(screen.getByText("べにさんを輪から外しますか。この輪でできたべにさんとの友達もなくなります。誰にも知らせません。")).toBeVisible();
    await userEvent.click(within(list).getByRole("button", { name: "外す" }));
    expect(await screen.findByText("外しました。")).toBeVisible();
    expect(screen.getByText("リンクを持っている人は、ログインせずに開くと輪の人の名前とアイコンを見られます。")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "リンクも止める" }));
    await waitFor(() => expect(calls.some((c) => c.url === `/api/v1/rings/${RING_ID}/revoke`)).toBe(true));
    expect(await screen.findByText("止めました。")).toBeVisible();
  });

  it("止めた・期限切れの輪では「もう入れません」で、外しても「リンクも止める」は出ない", async () => {
    window.history.replaceState(null, "", `/rings/${RING_ID}`);
    mockFetch({
      ...signedIn({ "/api/v1/rings": json({ items: [ring({ revokedAt: "2026-11-28T02:00:00.000Z" })], nextCursor: null }) }),
      [`/api/v1/rings/${RING_ID}/members`]: memberList,
      [`/api/v1/rings/${RING_ID}/members/${REF_B}/remove`]: () => new Response(null, { status: 204 }),
    });
    renderApp();
    expect(await screen.findByText("もう入れません")).toBeVisible();
    expect(screen.queryByRole("button", { name: "リンクを止める" })).toBeNull();
    const list = await screen.findByRole("list", { name: "輪の人" });
    await userEvent.click(within(list).getByRole("button", { name: "べにを外す" }));
    await userEvent.click(within(list).getByRole("button", { name: "外す" }));
    expect(await screen.findByText("外しました。")).toBeVisible();
    expect(screen.queryByRole("button", { name: "リンクも止める" })).toBeNull();
  });

  it("10人に達したかは一覧の行数で決めない（期限内で止めていなければ「〇〇まで入れます」）", async () => {
    window.history.replaceState(null, "", `/rings/${RING_ID}`);
    const items = Array.from({ length: RING_MAX_MEMBERS }, (_, i) => ({
      ref: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      displayName: i === 0 ? "ゆう" : `人${i}`,
      avatarUrl: null,
      isOwner: i === 0,
      joinedAt: "2026-11-28T00:00:00.000Z",
    }));
    mockFetch({
      ...signedIn({ "/api/v1/rings": json({ items: [ring()], nextCursor: null }) }),
      [`/api/v1/rings/${RING_ID}/members`]: json({ items, nextCursor: null }),
    });
    renderApp();
    expect(await screen.findByText(/まで入れます$/)).toBeVisible();
    expect(screen.queryByText("もう入れません")).toBeNull();
  });

  it("作った人：リンクを止めるの確認", async () => {
    window.history.replaceState(null, "", `/rings/${RING_ID}`);
    const { calls } = mockFetch({
      ...signedIn({ "/api/v1/rings": json({ items: [ring()], nextCursor: null }) }),
      [`/api/v1/rings/${RING_ID}/members`]: memberList,
      [`/api/v1/rings/${RING_ID}/revoke`]: () => new Response(null, { status: 204 }),
    });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "リンクを止める" }));
    expect(screen.getByText("もう誰もこのリンクで入れなくなります。")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "止める" }));
    expect(await screen.findByText("止めました。")).toBeVisible();
    expect(calls.some((c) => c.url === `/api/v1/rings/${RING_ID}/revoke`)).toBe(true);
  });

  it("入った人：作った人の名前と「輪から抜ける」の確認。一覧は出さない", async () => {
    window.history.replaceState(null, "", `/rings/${RING_ID}`);
    const { calls } = mockFetch({
      ...signedIn({ "/api/v1/rings": json({ items: [ring({ isOwner: false, ownerName: "あき" })], nextCursor: null }) }),
      [`/api/v1/rings/${RING_ID}/leave`]: () => new Response(null, { status: 204 }),
    });
    renderApp();
    expect(await screen.findByText("あきさんの輪")).toBeVisible();
    expect(screen.queryByRole("list", { name: "輪の人" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "輪から抜ける" }));
    expect(
      screen.getByText("抜けても友達はそのままです。このあと入る人とは友達になりません。誰にも知らせません。輪が消えるまで、作った人の一覧には残ります。"),
    ).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "抜ける" }));
    await waitFor(() => expect(calls.some((c) => c.url === `/api/v1/rings/${RING_ID}/leave`)).toBe(true));
    await waitFor(() => expect(window.location.pathname).toBe("/friends"));
    expect(await screen.findByText("抜けました。")).toBeVisible();
    expect(calls.some((c) => c.url.includes("/members"))).toBe(false);
  });
});
