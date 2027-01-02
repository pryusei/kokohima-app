import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { json, mockFetch, renderApp, tokenBody } from "../test/helpers";

// グループのリンクの受け口とシート（docs/specs/T-38-ring-link.md「テスト計画」のフロント。画面の言葉と /group は T-68）

const RING_ID = "33333333-3333-4333-8333-333333333333";
const REF_B = "44444444-4444-4444-8444-444444444444";
const REF_C = "55555555-5555-4555-8555-555555555555";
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

describe("グループのリンクの受け口", () => {
  it("未ログインでも /login に移さず、名前の画面も出さず、トークンを URL から消してストレージに置かない（前に作った /ring のリンクも開く）", async () => {
    window.history.replaceState(null, "", "/ring#t=secret-ring-token");
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const { calls } = mockFetch({ "/api/v1/auth/refresh": json({}, 401), "/api/v1/rings/lookup": json(lookup()) });
    renderApp();
    expect(await screen.findByRole("heading", { name: "地元の5人" })).toBeVisible();
    expect(screen.getByText("あきさんのグループ")).toBeVisible();
    expect(window.location.pathname).toBe("/ring");
    expect(window.location.hash).toBe("");
    expect(setItem).not.toHaveBeenCalled();
    const req = calls.find((c) => c.url === "/api/v1/rings/lookup");
    expect(JSON.parse(String(req?.init.body))).toEqual({ token: "secret-ring-token" });
    expect(new Headers(req?.init.headers).get("Authorization")).toBeNull();
    expect(await screen.findByRole("link", { name: "Googleではじめる" })).toHaveAttribute("href", "/api/v1/auth/google/start?returnTo=%2Fgroup");
    expect(screen.queryByText("表示名を決めてください")).toBeNull();
  });

  it("作った人の行はチェックなし、グループの人はすべてチェックつき。スイッチの下に名前とアイコンが見える1行。オフにすると一覧が隠れる", async () => {
    window.history.replaceState(null, "", "/group#t=t");
    mockFetch(signedIn({ "/api/v1/rings/lookup": json(lookup()) }));
    renderApp();
    const owner = await screen.findByRole("list", { name: "作った人" });
    expect(within(owner).getByText("あき")).toBeVisible();
    expect(within(owner).queryByRole("checkbox")).toBeNull();
    const list = screen.getByRole("list", { name: "グループの人" });
    const boxes = within(list).getAllByRole("checkbox");
    expect(boxes).toHaveLength(2);
    for (const b of boxes) expect(b).toBeChecked();
    expect(screen.getByText("オンで入ると、このリンクを開いた人に、あなたの名前とアイコンが見えます。")).toBeVisible();
    expect(screen.getByText("友達になった人には、あなたのここ暇が見えます。あとで友達ごとに見せないにできます。")).toBeVisible();
    await userEvent.click(screen.getByRole("switch", { name: /このグループの人と友達になる/ }));
    expect(screen.queryByRole("list", { name: "グループの人" })).toBeNull();
    expect(screen.getByText("あきさんとだけ友達になります。")).toBeVisible();
  });

  it("join にはチェックの付いた ref だけを送り、入ったら友達タブへ", async () => {
    window.history.replaceState(null, "", "/group#t=t");
    const { calls } = mockFetch(signedIn({ "/api/v1/rings/lookup": json(lookup()), "/api/v1/rings/join": joined }));
    renderApp();
    const list = await screen.findByRole("list", { name: "グループの人" });
    await userEvent.click(within(list).getByRole("checkbox", { name: /べに/ }));
    await userEvent.click(screen.getByRole("button", { name: "グループに入る" }));
    await waitFor(() => expect(window.location.pathname).toBe("/friends"));
    const req = calls.find((c) => c.url === "/api/v1/rings/join");
    expect(JSON.parse(String(req?.init.body))).toEqual({ ringId: RING_ID, connectWithMembers: true, memberRefs: [REF_C] });
    // ログインしていれば lookup にアクセストークンを付ける
    const lk = calls.find((c) => c.url === "/api/v1/rings/lookup");
    expect(new Headers(lk?.init.headers).get("Authorization")).toBe("Bearer access-1");
  });

  it("スイッチをオフにして入ると connectWithMembers = false で ref を送らない", async () => {
    window.history.replaceState(null, "", "/group#t=t");
    const { calls } = mockFetch(signedIn({ "/api/v1/rings/lookup": json(lookup()), "/api/v1/rings/join": joined }));
    renderApp();
    await userEvent.click(await screen.findByRole("switch", { name: /このグループの人と友達になる/ }));
    await userEvent.click(screen.getByRole("button", { name: "グループに入る" }));
    await waitFor(() => expect(window.location.pathname).toBe("/friends"));
    const req = calls.find((c) => c.url === "/api/v1/rings/join");
    expect(JSON.parse(String(req?.init.body))).toEqual({ ringId: RING_ID, connectWithMembers: false, memberRefs: [] });
  });

  it("members が空でもスイッチとその下の1行を出し、オンのまま入れる", async () => {
    window.history.replaceState(null, "", "/group#t=t");
    const { calls } = mockFetch(signedIn({ "/api/v1/rings/lookup": json(lookup({ members: [] })), "/api/v1/rings/join": joined }));
    renderApp();
    const sw = await screen.findByRole("switch", { name: /このグループの人と友達になる/ });
    expect(sw).toBeChecked();
    expect(screen.getByText("オンで入ると、このリンクを開いた人に、あなたの名前とアイコンが見えます。")).toBeVisible();
    expect(screen.getByText("まだグループの人はいません。このあと入る人がチェックを付けたまま入ると、その人と友達になります。")).toBeVisible();
    expect(screen.queryByRole("list", { name: "グループの人" })).toBeNull();
    await userEvent.click(await screen.findByRole("button", { name: "グループに入る" }));
    await waitFor(() => expect(window.location.pathname).toBe("/friends"));
    const req = calls.find((c) => c.url === "/api/v1/rings/join");
    expect(JSON.parse(String(req?.init.body))).toEqual({ ringId: RING_ID, connectWithMembers: true, memberRefs: [] });
  });

  it("members が空でもオフにでき、オフなら作った人とだけ友達になると出て connectWithMembers = false で入る", async () => {
    window.history.replaceState(null, "", "/group#t=t");
    const { calls } = mockFetch(signedIn({ "/api/v1/rings/lookup": json(lookup({ members: [] })), "/api/v1/rings/join": joined }));
    renderApp();
    await userEvent.click(await screen.findByRole("switch", { name: /このグループの人と友達になる/ }));
    expect(screen.getByText("あきさんとだけ友達になります。")).toBeVisible();
    await userEvent.click(await screen.findByRole("button", { name: "グループに入る" }));
    await waitFor(() => expect(window.location.pathname).toBe("/friends"));
    const req = calls.find((c) => c.url === "/api/v1/rings/join");
    expect(JSON.parse(String(req?.init.body))).toEqual({ ringId: RING_ID, connectWithMembers: false, memberRefs: [] });
  });

  it("名前がなければ欄が出て、PATCH /me → join の順に呼び、入ったら /welcome", async () => {
    window.history.replaceState(null, "", "/group#t=t");
    const { calls } = mockFetch({
      ...signedIn({ "/api/v1/rings/lookup": json(lookup()), "/api/v1/rings/join": joined }),
      "/api/v1/me": [json(me(null)), json(me("なな"))],
    });
    renderApp();
    await userEvent.type(await screen.findByLabelText("あなたの表示名"), "なな");
    await userEvent.click(screen.getByRole("button", { name: "これでグループに入る" }));
    await waitFor(() => expect(window.location.pathname).toBe("/welcome"));
    const order = calls.map((c) => `${c.init.method ?? "GET"} ${c.url}`).filter((c) => c.startsWith("PATCH") || c.includes("/rings/join"));
    expect(order).toEqual(["PATCH /api/v1/me", "POST /api/v1/rings/join"]);
  });

  it("名前の保存に失敗したら join を呼ばない", async () => {
    window.history.replaceState(null, "", "/group#t=t");
    const { calls } = mockFetch({
      ...signedIn({ "/api/v1/rings/lookup": json(lookup()), "/api/v1/rings/join": joined }),
      "/api/v1/me": [json(me(null)), problem(400)],
    });
    renderApp();
    await userEvent.type(await screen.findByLabelText("あなたの表示名"), "なな");
    await userEvent.click(screen.getByRole("button", { name: "これでグループに入る" }));
    expect(await screen.findByText("保存できませんでした。1〜20文字で入力してください。")).toBeVisible();
    expect(calls.some((c) => c.url === "/api/v1/rings/join")).toBe(false);
  });

  it("alreadyMember なら、スイッチとボタンの代わりに「もうこのグループに入っています」とグループの画面へのリンク", async () => {
    window.history.replaceState(null, "", "/group#t=t");
    mockFetch(signedIn({ "/api/v1/rings/lookup": json(lookup({ alreadyMember: true, members: [] })) }));
    renderApp();
    expect(await screen.findByText(/もうこのグループに入っています/)).toBeVisible();
    expect(screen.getByRole("link", { name: "グループの画面へ" })).toHaveAttribute("href", `/rings/${RING_ID}`);
    expect(screen.queryByRole("button", { name: "グループに入る" })).toBeNull();
  });

  it("使えないリンク・入れなかった・通信エラーは静かな文言（赤を使わない）", async () => {
    window.history.replaceState(null, "", "/group#t=t");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401), "/api/v1/rings/lookup": problem(404) });
    const first = renderApp();
    const text = await screen.findByText("このリンクは使えません。作った人に新しいリンクをもらってください。");
    expect(text.className).not.toMatch(/red|rose|danger/);
    first.unmount();

    window.history.replaceState(null, "", "/group#t=t");
    mockFetch(signedIn({ "/api/v1/rings/lookup": json(lookup()), "/api/v1/rings/join": problem(404) }));
    const second = renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "グループに入る" }));
    expect(await screen.findByText("入れませんでした。リンクをもう一度開いてください。")).toBeVisible();
    second.unmount();

    window.history.replaceState(null, "", "/group#t=t");
    mockFetch({
      ...signedIn({ "/api/v1/rings/lookup": json(lookup()) }),
      "/api/v1/rings/join": () => Promise.reject(new TypeError("offline")),
    });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "グループに入る" }));
    expect(await screen.findByRole("link", { name: "友達タブ" })).toHaveAttribute("href", "/friends");
  });

  it("LINE の中のブラウザでは、未ログインのときに「ブラウザで開き直す」が /group?openExternalBrowser=1#t= になる", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone) Line/14.0.0");
    window.history.replaceState(null, "", "/group#t=abc");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401), "/api/v1/rings/lookup": json(lookup()) });
    renderApp();
    await screen.findByRole("heading", { name: "地元の5人" });
    const links = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(links).toContain("/group?openExternalBrowser=1#t=abc");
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

describe("グループのリンクのシート", () => {
  it("名前・期限・説明の1行。作ったら欄と「リンクを作る」が隠れ、「共有する」が主のボタン。LINEで送るは本文と openExternalBrowser=1", async () => {
    window.history.replaceState(null, "", "/friends");
    const { calls } = mockFetch({
      ...signedIn(),
      "/api/v1/rings": [
        empty,
        json({ id: RING_ID, name: "地元", url: "https://app.test/group#t=tok", expiresAt: "2026-12-01T00:00:00.000Z", createdAt: "2026-11-28T00:00:00.000Z" }, 201),
        empty,
      ],
    });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "グループのリンクを作る" }));
    const dialog = await screen.findByRole("dialog", { name: "グループのリンクを作る" });
    expect(within(dialog).getByText("リンクを持つ人に、グループの名前と、入っている人の名前とアイコンが見えます。")).toBeVisible();
    expect(within(dialog).getByRole("button", { name: "3日" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.type(within(dialog).getByLabelText("グループの名前"), "地元");
    await userEvent.click(within(dialog).getByRole("button", { name: "7日" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "リンクを作る" }));
    expect(await within(dialog).findByRole("button", { name: "共有する" })).toBeVisible();
    expect(within(dialog).queryByLabelText("グループの名前")).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "リンクを作る" })).toBeNull();
    expect(within(dialog).getByRole("button", { name: "コピー" })).toBeVisible();
    // 選んだ期間と、閉じても作り直せること（docs/specs/T-94-invite-share-preview.md 決めたこと8）
    expect(within(dialog).getByText("7日間使えます。あとでグループの画面から作り直せます。")).toBeVisible();
    expect(within(dialog).queryByText(/この画面でしか表示できません/)).toBeNull();
    const line = within(dialog).getByRole("link", { name: "LINEで送る" }).getAttribute("href") ?? "";
    const text = new URL(line).searchParams.get("text");
    expect(text).toBe("暇な時間だけ見せ合えるアプリでグループ作った。予定の中身は見えないよ。ここから入れる↓\nhttps://app.test/group?openExternalBrowser=1#t=tok");
    // 「共有する」も同じ本文（docs/specs/T-94-invite-share-preview.md 決めたこと5）
    const share = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "share", { value: share, configurable: true });
    try {
      await userEvent.click(within(dialog).getByRole("button", { name: "共有する" }));
      expect(share).toHaveBeenCalledWith({ text: "暇な時間だけ見せ合えるアプリでグループ作った。予定の中身は見えないよ。ここから入れる↓", url: "https://app.test/group#t=tok" });
    } finally {
      Reflect.deleteProperty(navigator, "share");
    }
    const post = calls.find((c) => c.url === "/api/v1/rings" && c.init.method === "POST");
    expect(JSON.parse(String(post?.init.body))).toEqual({ name: "地元", expiresInDays: 7 });
  });

  it("429 は「たくさん作ったので、少し時間をおいてください。」を静かに出す", async () => {
    window.history.replaceState(null, "", "/friends");
    mockFetch({ ...signedIn(), "/api/v1/rings": [empty, problem(429), empty] });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "グループのリンクを作る" }));
    const dialog = await screen.findByRole("dialog", { name: "グループのリンクを作る" });
    await userEvent.type(within(dialog).getByLabelText("グループの名前"), "地元");
    await userEvent.click(within(dialog).getByRole("button", { name: "リンクを作る" }));
    const msg = await within(dialog).findByText("たくさん作ったので、少し時間をおいてください。");
    expect(msg.className).not.toMatch(/red|rose|danger/);
  });
});
