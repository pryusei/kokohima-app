import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keys } from "../api/keys";
import { App } from "../App";
import { AuthProvider } from "../auth/AuthProvider";
import { tokenStore } from "../auth/tokenStore";
import { json, mockFetch, renderApp, tokenBody } from "../test/helpers";

const LINK_ID = "11111111-1111-4111-8111-111111111111";
const me = (displayName: string | null) => ({ id: "6f1c1f9e-6c2a-4c55-9b7e-2d1f0b0c4a11", displayName, avatarUrl: null });
const friend = (over: Record<string, unknown> = {}) => ({
  id: "22222222-2222-4222-8222-222222222222",
  displayName: "あき",
  avatarUrl: null,
  sharesMyAvailability: true,
  friendsSince: "2026-10-07T00:00:00.000Z",
  ...over,
});
const lookupOk = json({ linkId: LINK_ID, inviter: { displayName: "あき", avatarUrl: null } });

beforeEach(() => {
  tokenStore.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("招待リンクの受け口", () => {
  it("回数の上限（429）は「混み合っています」を静かに出す", async () => {
    window.history.replaceState(null, "", "/invite#t=secret-invite-token");
    mockFetch({
      "/api/v1/auth/refresh": json({}, 401),
      "/api/v1/invite-links/lookup": json({ type: "about:blank", title: "x", status: 429, code: "rate_limited", requestId: "r" }, 429),
    });
    renderApp();
    const text = await screen.findByText("混み合っています。少し待ってから、もう一度開いてください。");
    expect(text.className).not.toMatch(/red|rose/);
  });

  it("未ログインでも /login へ移さずに描画し、トークンをURLから消してストレージに置かない", async () => {
    window.history.replaceState(null, "", "/invite#t=secret-invite-token");
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const { calls } = mockFetch({ "/api/v1/auth/refresh": json({}, 401), "/api/v1/invite-links/lookup": lookupOk });
    renderApp();
    expect(await screen.findByText("あきさんから、ここ暇の友達の招待が届いています。")).toBeVisible();
    expect(window.location.pathname).toBe("/invite");
    expect(window.location.hash).toBe("");
    expect(setItem).not.toHaveBeenCalled();
    const lookup = calls.find((c) => c.url === "/api/v1/invite-links/lookup");
    expect(JSON.parse(String(lookup?.init.body))).toEqual({ token: "secret-invite-token" });
    // ログインは「私もひま」を押してから、returnTo=/invite で始める（T-80・T-123）
    await userEvent.click(screen.getByRole("button", { name: "私もひま" }));
    expect(setItem).not.toHaveBeenCalled();
    expect(await screen.findByRole("link", { name: "Googleでログイン" })).toHaveAttribute(
      "href",
      "/api/v1/auth/google/start?returnTo=%2Finvite",
    );
  });

  it("ログイン後に戻ったら（フラグメントなし）、招待Cookieで発行者を表示してから「友達になる」を出す", async () => {
    window.history.replaceState(null, "", "/invite");
    const { calls } = mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/invite-links/lookup": lookupOk,
      "/api/v1/invite-links/accept": json({ friend: friend(), alreadyFriends: false }, 201),
      "/api/v1/friends": json({ items: [friend()], nextCursor: null }),
      "/api/v1/me": json(me("ゆう")),
      "/api/v1/invite-links": json({ items: [], nextCursor: null }),
    });
    renderApp();
    expect(await screen.findByText("あきさんから、ここ暇の友達の招待が届いています。")).toBeVisible();
    const lookup = calls.find((c) => c.url === "/api/v1/invite-links/lookup");
    expect(JSON.parse(String(lookup?.init.body))).toEqual({});
    await userEvent.click(await screen.findByRole("button", { name: "友達になる" }));
    await waitFor(() => expect(window.location.pathname).toBe("/friends"));
    const accept = calls.find((c) => c.url === "/api/v1/invite-links/accept");
    expect(JSON.parse(String(accept?.init.body))).toEqual({ linkId: LINK_ID });
  });

  it.each([
    [404, /友達になれませんでした。招待リンクをもう一度開いてください/],
    [409, /これはあなたが作ったリンクです/],
  ])("accept が %i なら静かな文言を出す", async (status, text) => {
    window.history.replaceState(null, "", "/invite");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/invite-links/lookup": lookupOk,
      "/api/v1/invite-links/accept": json({}, status),
      "/api/v1/me": json(me("ゆう")),
    });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "友達になる" }));
    expect(await screen.findByText(text)).toBeVisible();
  });

  it("accept が通信エラーなら再送せず、友達一覧への導線を出す", async () => {
    window.history.replaceState(null, "", "/invite");
    const { calls } = mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/invite-links/lookup": lookupOk,
      "/api/v1/invite-links/accept": () => Promise.reject(new TypeError("Failed to fetch")),
      "/api/v1/me": json(me("ゆう")),
    });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "友達になる" }));
    expect(await screen.findByRole("link", { name: "友達一覧" })).toHaveAttribute("href", "/friends");
    expect(calls.filter((c) => c.url === "/api/v1/invite-links/accept")).toHaveLength(1);
  });

  it("lookup が通信エラーなら、リンクを開き直すよう促す（友達一覧への導線は出さない）", async () => {
    window.history.replaceState(null, "", "/invite#t=x");
    mockFetch({
      "/api/v1/auth/refresh": json({}, 401),
      "/api/v1/invite-links/lookup": () => Promise.reject(new TypeError("Failed to fetch")),
    });
    renderApp();
    expect(await screen.findByText(/リンクをもう一度開いてください/)).toBeVisible();
    expect(screen.queryByRole("link", { name: "友達一覧" })).toBeNull();
  });

  describe("LINEのアプリ内ブラウザ（T-28）", () => {
    const LINE_UA = "Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/15.2.0";

    it("未ログインなら、トークン入りの「ブラウザで開き直す」を出し、ストレージに置かない", async () => {
      vi.spyOn(navigator, "userAgent", "get").mockReturnValue(LINE_UA);
      const setItem = vi.spyOn(Storage.prototype, "setItem");
      window.history.replaceState(null, "", "/invite?openExternalBrowser=1#t=secret-invite-token");
      mockFetch({ "/api/v1/auth/refresh": json({}, 401), "/api/v1/invite-links/lookup": lookupOk });
      renderApp();
      // 帯は、ログインのボタンと同じく「私もひま」を押してから出す（T-80「2.」・T-123）
      await screen.findByText("あきさんから、ここ暇の友達の招待が届いています。");
      expect(screen.queryByRole("link", { name: "ブラウザで開き直す" })).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "私もひま" }));
      const reopen = await screen.findByRole("link", { name: "ブラウザで開き直す" });
      expect(reopen).toHaveAttribute("href", "/invite?openExternalBrowser=1#t=secret-invite-token");
      expect(window.location.hash).toBe("");
      expect(window.location.search).toBe("");
      expect(setItem).not.toHaveBeenCalled();
      expect(screen.getByRole("region", { name: "ブラウザで開き直す" }).className).not.toMatch(/red|rose|error|warn/);
    });

    it("ログイン済みなら帯を出さない", async () => {
      vi.spyOn(navigator, "userAgent", "get").mockReturnValue(LINE_UA);
      window.history.replaceState(null, "", "/invite#t=x");
      mockFetch({ "/api/v1/auth/refresh": json(tokenBody()), "/api/v1/invite-links/lookup": lookupOk, "/api/v1/me": json(me("ゆう")) });
      renderApp();
      expect(await screen.findByRole("button", { name: "友達になる" })).toBeVisible();
      expect(screen.queryByRole("link", { name: "ブラウザで開き直す" })).toBeNull();
    });

    it("トークンがない（ログインから戻った）・使えないリンクなら帯を出さない", async () => {
      vi.spyOn(navigator, "userAgent", "get").mockReturnValue(LINE_UA);
      window.history.replaceState(null, "", "/invite");
      mockFetch({ "/api/v1/auth/refresh": json({}, 401), "/api/v1/invite-links/lookup": lookupOk });
      const { unmount } = renderApp();
      await userEvent.click(await screen.findByRole("button", { name: "私もひま" }));
      expect(await screen.findByRole("link", { name: "Googleでログイン" })).toBeVisible();
      expect(screen.queryByRole("link", { name: "ブラウザで開き直す" })).toBeNull();
      unmount();

      window.history.replaceState(null, "", "/invite#t=x");
      mockFetch({ "/api/v1/auth/refresh": json({}, 401), "/api/v1/invite-links/lookup": json({}, 404) });
      renderApp();
      expect(await screen.findByText(/このリンクは使えません/)).toBeVisible();
      expect(screen.queryByRole("link", { name: "ブラウザで開き直す" })).toBeNull();
    });

    it("LINE以外のブラウザでは帯を出さない", async () => {
      window.history.replaceState(null, "", "/invite#t=x");
      mockFetch({ "/api/v1/auth/refresh": json({}, 401), "/api/v1/invite-links/lookup": lookupOk });
      renderApp();
      await userEvent.click(await screen.findByRole("button", { name: "私もひま" }));
      expect(await screen.findByRole("link", { name: "Googleでログイン" })).toBeVisible();
      expect(screen.queryByRole("link", { name: "ブラウザで開き直す" })).toBeNull();
    });
  });

  describe("X のアプリ内ブラウザ（T-82）", () => {
    const X_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Twitter for iPhone/10.70";

    it("未ログインで「私もひま」を押すと、X の帯を出し、開き直しのボタンは出さない", async () => {
      vi.spyOn(navigator, "userAgent", "get").mockReturnValue(X_UA);
      window.history.replaceState(null, "", "/invite#t=x");
      mockFetch({ "/api/v1/auth/refresh": json({}, 401), "/api/v1/invite-links/lookup": lookupOk });
      renderApp();
      await userEvent.click(await screen.findByRole("button", { name: "私もひま" }));
      const notice = await screen.findByRole("region", { name: "ブラウザで開き直す" });
      expect(notice).toHaveTextContent("Xの中で開いています。Googleでログインするときは、ブラウザで開き直してください。");
      expect(screen.queryByRole("link", { name: "ブラウザで開き直す" })).toBeNull();
      expect(notice.className).not.toMatch(/red|rose|error|warn/);
    });
  });

  describe("名前の画面と兼ねた「友達になる」（T-31）", () => {
    it("名前がなければ、欄と「これで友達になる」を出し、押すと PATCH /me → accept の順に呼んで /welcome へ移る", async () => {
      window.history.replaceState(null, "", "/invite");
      const { calls } = mockFetch({
        "/api/v1/auth/refresh": json(tokenBody()),
        "/api/v1/invite-links/lookup": lookupOk,
        "/api/v1/me": [json(me(null)), json(me("ゆう"))],
        "/api/v1/invite-links/accept": json({ friend: friend(), alreadyFriends: false }, 201),
        "/api/v1/me/presets": json({ day: { start: "11:00", end: "15:00", label: "day" }, evening: { start: "16:00", end: "19:00", label: "evening" }, night: { start: "19:00", end: "23:00", label: "night" } }),
      });
      renderApp();
      expect(await screen.findByText("あきさんから、ここ暇の友達の招待が届いています。")).toBeVisible();
      expect(screen.queryByRole("button", { name: "友達になる" })).toBeNull();
      const button = await screen.findByRole("button", { name: "これで友達になる" });
      expect(button).toBeDisabled();
      await userEvent.type(screen.getByLabelText("あなたの表示名"), "  ");
      expect(button).toBeDisabled();
      await userEvent.type(screen.getByLabelText("あなたの表示名"), "ゆう");
      await userEvent.click(button);
      await waitFor(() => expect(window.location.pathname).toBe("/welcome"));
      expect(await screen.findByRole("heading", { name: "友達になりました" })).toBeVisible();
      const order = calls.map((c) => `${c.init.method ?? "GET"} ${c.url}`).filter((c) => /PATCH \/api\/v1\/me$|accept$/.test(c));
      expect(order).toEqual(["PATCH /api/v1/me", "POST /api/v1/invite-links/accept"]);
      const patch = calls.find((c) => c.init.method === "PATCH");
      expect(JSON.parse(String(patch?.init.body))).toEqual({ displayName: "  ゆう" });
    });

    it("名前を保存できなければ accept を呼ばず、静かな文言を出して欄に留まる", async () => {
      window.history.replaceState(null, "", "/invite");
      const { calls } = mockFetch({
        "/api/v1/auth/refresh": json(tokenBody()),
        "/api/v1/invite-links/lookup": lookupOk,
        "/api/v1/me": [
          json(me(null)),
          json({ type: "about:blank", title: "x", status: 400, code: "validation_failed", requestId: "r" }, 400),
        ],
      });
      renderApp();
      await userEvent.type(await screen.findByLabelText("あなたの表示名"), "ゆう");
      await userEvent.click(screen.getByRole("button", { name: "これで友達になる" }));
      const text = await screen.findByText("保存できませんでした。1〜20文字で入力してください。");
      expect(text.className).not.toMatch(/red|rose|error/);
      expect(screen.getByLabelText("あなたの表示名")).toBeVisible();
      expect(calls.some((c) => c.url === "/api/v1/invite-links/accept")).toBe(false);
      expect(window.location.pathname).toBe("/invite");
    });

    it("名前を保存して accept が404なら、今の受け口と同じ文言を出す", async () => {
      window.history.replaceState(null, "", "/invite");
      mockFetch({
        "/api/v1/auth/refresh": json(tokenBody()),
        "/api/v1/invite-links/lookup": lookupOk,
        "/api/v1/me": [json(me(null)), json(me("ゆう"))],
        "/api/v1/invite-links/accept": json({}, 404),
      });
      renderApp();
      await userEvent.type(await screen.findByLabelText("あなたの表示名"), "ゆう");
      await userEvent.click(screen.getByRole("button", { name: "これで友達になる" }));
      expect(await screen.findByText(/友達になれませんでした。招待リンクをもう一度開いてください/)).toBeVisible();
    });

    it("GET /me を読み込むあいだは、ボタンの位置に読み込み中の表示を出す", async () => {
      window.history.replaceState(null, "", "/invite");
      mockFetch({
        "/api/v1/auth/refresh": json(tokenBody()),
        "/api/v1/invite-links/lookup": lookupOk,
        "/api/v1/me": () => new Promise<Response>(() => {}),
      });
      renderApp();
      expect(await screen.findByText("あきさんから、ここ暇の友達の招待が届いています。")).toBeVisible();
      expect(screen.getByRole("status", { name: "読み込み中" })).toBeVisible();
      expect(screen.queryByRole("button", { name: /友達になる/ })).toBeNull();
    });

    it("GET /me が読めなければ、ボタンを出さずに開き直しを促す", async () => {
      window.history.replaceState(null, "", "/invite");
      const { calls } = mockFetch({
        "/api/v1/auth/refresh": json(tokenBody()),
        "/api/v1/invite-links/lookup": lookupOk,
        "/api/v1/me": () => Promise.reject(new TypeError("Failed to fetch")),
      });
      renderApp();
      expect(await screen.findByText(/通信できませんでした。通信状態を確認して、リンクをもう一度開いてください/)).toBeVisible();
      expect(screen.queryByRole("button", { name: /友達になる/ })).toBeNull();
      expect(calls.some((c) => c.url === "/api/v1/invite-links/accept")).toBe(false);
    });
  });

  it("使えないリンク（lookup が404）は1種類の文言だけ", async () => {
    window.history.replaceState(null, "", "/invite#t=x");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401), "/api/v1/invite-links/lookup": json({}, 404) });
    renderApp();
    expect(await screen.findByText(/このリンクは使えません/)).toBeVisible();
    expect(screen.queryByRole("link", { name: "Googleでログイン" })).toBeNull();
  });
});

describe("友達タブ", () => {
  function renderFriends(routes: Record<string, Parameters<typeof mockFetch>[0][string]> = {}) {
    window.history.replaceState(null, "", "/friends");
    return mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/me": json(me("ゆう")),
      "/api/v1/invite-links": json({ items: [], nextCursor: null }),
      "/api/v1/availabilities": json({ items: [], nextCursor: null }),
      "/api/v1/friends": json({ items: [friend(), friend({ id: "33333333-3333-4333-8333-333333333333", displayName: null })], nextCursor: null }),
      ...routes,
    });
  }

  it("友達がいなければ、空の状態に下のタブの「友達」と同じ絵を56pxで出す（docs/specs/T-67-first-time-copy.md「12.」）", async () => {
    renderFriends({ "/api/v1/friends": json({ items: [], nextCursor: null }) });
    renderApp();
    const title = await screen.findByText("まだ友達はいません");
    const icon = title.parentElement?.querySelector("svg");
    expect(icon).toHaveAttribute("width", "56");
    expect(icon?.innerHTML).toContain("M5 20c1-3.6 3.8-5.5 7-5.5s6 1.9 7 5.5");
  });

  it("表示名が null の友達を「名前未設定の友達」と表示する", async () => {
    renderFriends();
    renderApp();
    expect(await screen.findByText("名前未設定の友達")).toBeVisible();
    expect(screen.getByText("あき")).toBeVisible();
  });

  it("「自分の暇を見せる」は楽観的更新：押すとすぐ切り替わる", async () => {
    let resolve: (r: Response) => void = () => {};
    renderFriends({
      "/api/v1/friends/22222222-2222-4222-8222-222222222222": () =>
        new Promise<Response>((r) => {
          resolve = r;
        }),
    });
    renderApp();
    const [toggle] = await screen.findAllByRole("switch", { name: /に自分の暇を見せる$/ });
    expect(toggle).toBeChecked();
    await userEvent.click(toggle as HTMLElement);
    expect(toggle).not.toBeChecked();
    resolve(new Response(JSON.stringify(friend({ sharesMyAvailability: false })), { status: 200 }));
  });

  it("友達の詳細で解除したら、詳細の読み直しが404でも「戻る」を出したままにし、押すと友達一覧へ移る", async () => {
    const id = "22222222-2222-4222-8222-222222222222";
    let unfriended = false;
    renderFriends({
      [`/api/v1/friends/${id}`]: ({ init }) => {
        if (init.method === "DELETE") {
          unfriended = true;
          return new Response(null, { status: 204 });
        }
        return unfriended ? json({}, 404)() : json(friend())();
      },
      [`/api/v1/friends/${id}/availabilities`]: json({ items: [] }),
      [`/api/v1/friends/${id}/wishes`]: json({ items: [], nextCursor: null }),
    });
    window.history.replaceState(null, "", `/friends/${id}`);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree = () => (
      <QueryClientProvider client={client}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </QueryClientProvider>
    );
    const view = render(tree());
    await userEvent.click(await screen.findByRole("button", { name: /あきさんへの操作/ }));
    await userEvent.click(await screen.findByRole("button", { name: /友達を解除/ }));
    await userEvent.click(await screen.findByRole("button", { name: "あきさんとの友達を解除する" }));
    expect(await screen.findByText("友達を解除しました。")).toBeVisible();
    // 解除のあとに画面が描き直されると、消した詳細を読み直して404になる。それでも結果と「戻る」を残す
    view.rerender(tree());
    await waitFor(() => expect(client.getQueryState(keys.friends.detail(id))?.status).toBe("error"));
    expect(screen.queryByText("この友達は見つかりませんでした。")).toBeNull();
    expect(screen.getByText("友達を解除しました。")).toBeVisible();
    expect(screen.getByRole("heading", { name: "あき" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "戻る" }));
    await waitFor(() => expect(window.location.pathname).toBe("/friends"));
  });

  it("「自分の暇を見せる」の保存に失敗したら元に戻し、静かな文言を出す", async () => {
    renderFriends({ "/api/v1/friends/22222222-2222-4222-8222-222222222222": json({}, 500) });
    renderApp();
    const [toggle] = await screen.findAllByRole("switch", { name: /に自分の暇を見せる$/ });
    await userEvent.click(toggle as HTMLElement);
    expect(await screen.findByText(/保存できませんでした/)).toBeVisible();
    await waitFor(() => expect(toggle).toBeChecked());
  });

  // 招待リンクを1タップで送る（docs/specs/T-65-review-small-fixes.md「4.」）
  const URL1 = "http://localhost:5173/invite#t=abc";
  const URL2 = "http://localhost:5173/invite#t=def";
  const LINK2 = "44444444-4444-4444-8444-444444444444";
  const created = (id: string, url: string, maxUses = 5) =>
    json({ id, url, expiresAt: "2026-10-10T00:00:00.000Z", maxUses, uses: 0, createdAt: "2026-10-07T00:00:00.000Z" }, 201);
  /** GET は空の一覧、POST は順に posts の応答を返す */
  const linkRoutes = (posts: Array<() => Response | Promise<Response>>) => {
    let n = 0;
    return (req: { init: RequestInit }) => {
      if (req.init.method !== "POST") return json({ items: [], nextCursor: null })();
      const r = posts[Math.min(n, posts.length - 1)]!;
      n += 1;
      return r();
    };
  };
  const posts = (calls: { url: string; init: RequestInit }[]) =>
    calls.filter((c) => c.url === "/api/v1/invite-links" && c.init.method === "POST");
  const bodyOf = (c: { init: RequestInit }) => JSON.parse(String(c.init.body)) as unknown;
  const openSheet = async () => {
    // 友達が0人のときは「友達にリンクを送る（LINEなど）」（docs/specs/T-96-friends-zero.md）
    await userEvent.click(await screen.findByRole("button", { name: /^(?:招待リンクを作る|友達にリンクを送る（LINEなど）)$/ }));
    return screen.getByRole("dialog", { name: "招待リンクを作る" });
  };
  const failed429 = json({ type: "about:blank", title: "Too Many Requests", status: 429, code: "rate_limited", requestId: "r" }, 429);

  it("開くと既定（3日・5人）で1本作り、1行・URL・「共有する」・「LINEで送る」を出す（シートの中でもう一度押さない）", async () => {
    const { calls } = renderFriends({ "/api/v1/invite-links": linkRoutes([created(LINK_ID, URL1)]) });
    renderApp();
    const sheet = await openSheet();
    expect(await within(sheet).findByLabelText("招待リンクのURL")).toHaveValue(URL1);
    expect(within(sheet).getByText("3日間・5人まで使えます")).toBeVisible();
    expect(within(sheet).getByRole("button", { name: "共有する" })).toBeVisible();
    // 不安にさせる注意書きはやめ、閉じても作り直せることを伝える（docs/specs/T-94-invite-share-preview.md 決めたこと7）
    expect(within(sheet).getByText("あとで作り直せます。")).toBeVisible();
    // 送る文をそのまま見せる。ここ暇がなければ固定文だけ（docs/specs/T-123-invite-zero-friend.md 決めたこと1・2）
    expect(within(sheet).getByText("送る文")).toBeVisible();
    expect(
      within(sheet).getByText("暇な時間だけ見せ合えるアプリ入れてみた。予定の中身は見えないよ。ここから友達になれる↓"),
    ).toBeVisible();
    expect(within(sheet).queryByText(/この画面でしか表示できません/)).toBeNull();
    expect(within(sheet).queryByRole("button", { name: "招待リンクを作る" })).toBeNull();
    expect(posts(calls).map(bodyOf)).toEqual([{ expiresInDays: 3, maxUses: 5 }]);
    // 期間と人数は「設定を変える」にたたむ（初めは閉じている）
    const toggle = within(sheet).getByRole("button", { name: "設定を変える" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(within(sheet).queryByText("使える期間")).toBeNull();
    // LINEで送る（T-28）：line.me の共有のURLを新しいタブで開く。本文に openExternalBrowser 付きの招待リンク
    const line = within(sheet).getByRole("link", { name: "LINEで送る" });
    expect(line).toHaveAttribute("target", "_blank");
    expect(line).toHaveAttribute("rel", "noopener noreferrer");
    const href = line.getAttribute("href") ?? "";
    expect(href.startsWith("https://line.me/R/share?text=")).toBe(true);
    expect(decodeURIComponent(href.slice("https://line.me/R/share?text=".length))).toBe(
      "暇な時間だけ見せ合えるアプリ入れてみた。予定の中身は見えないよ。ここから友達になれる↓\nhttp://localhost:5173/invite?openExternalBrowser=1#t=abc",
    );
    // URL はメモリだけに持つ
    for (const store of [localStorage, sessionStorage]) {
      for (let i = 0; i < store.length; i += 1) expect(store.getItem(store.key(i)!)).not.toContain("t=abc");
    }
  });

  it("「共有する」は、LINEで送ると同じ本文と URL を Web Share API に渡す（docs/specs/T-94-invite-share-preview.md 決めたこと4）", async () => {
    const share = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "share", { value: share, configurable: true });
    try {
      renderFriends({ "/api/v1/invite-links": linkRoutes([created(LINK_ID, URL1)]) });
      renderApp();
      const sheet = await openSheet();
      await within(sheet).findByLabelText("招待リンクのURL");
      await userEvent.click(within(sheet).getByRole("button", { name: "共有する" }));
      expect(share).toHaveBeenCalledWith({
        text: "暇な時間だけ見せ合えるアプリ入れてみた。予定の中身は見えないよ。ここから友達になれる↓",
        url: URL1,
      });
    } finally {
      Reflect.deleteProperty(navigator, "share");
    }
  });

  it("自分のここ暇があると、送る文の先頭にその時間が入り、「LINEで送る」の本文も同じ（T-123）", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // 2026-10-10 09:00（日本時間）
    vi.setSystemTime(new Date("2026-10-10T00:00:00Z"));
    try {
      renderFriends({
        "/api/v1/invite-links": linkRoutes([created(LINK_ID, URL1)]),
        "/api/v1/availabilities": json({
          items: [
            {
              id: "55555555-5555-4555-8555-555555555555",
              source: "manual",
              date: "2026-10-11",
              freeNow: false,
              label: "night",
              presetLabel: "night",
              startsAt: "2026-10-11T10:00:00.000Z",
              endsAt: "2026-10-11T14:00:00.000Z",
            },
          ],
          nextCursor: null,
        }),
      });
      renderApp();
      const sheet = await openSheet();
      const lead = "明日19:00〜23:00、ひま。暇な時間だけ見せ合えるアプリ入れてみた。予定の中身は見えないよ。ここから友達になれる↓";
      expect(await within(sheet).findByText(lead)).toBeVisible();
      const href = within(sheet).getByRole("link", { name: "LINEで送る" }).getAttribute("href") ?? "";
      expect(decodeURIComponent(href.slice("https://line.me/R/share?text=".length))).toBe(
        `${lead}\nhttp://localhost:5173/invite?openExternalBrowser=1#t=abc`,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  const FIXED = "暇な時間だけ見せ合えるアプリ入れてみた。予定の中身は見えないよ。ここから友達になれる↓";
  const slotItem = (id: string, startsAt: string, endsAt: string) => ({
    id,
    source: "manual",
    date: null,
    freeNow: false,
    label: null,
    presetLabel: null,
    startsAt: new Date(startsAt).toISOString(),
    endsAt: new Date(endsAt).toISOString(),
  });
  const lineText = (sheet: HTMLElement) =>
    decodeURIComponent(
      (within(sheet).getByRole("link", { name: "LINEで送る" }).getAttribute("href") ?? "").slice("https://line.me/R/share?text=".length),
    );

  it("読み直しの途中と、読み直しに失敗したあとは、前の枠があっても見せる文・LINE・共有が固定の文（T-123 決めたこと1）", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // 2026-10-10 09:00（日本時間）
    vi.setSystemTime(new Date("2026-10-10T00:00:00Z"));
    const share = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "share", { value: share, configurable: true });
    let fail: () => void = () => {};
    try {
      renderFriends({
        "/api/v1/invite-links": linkRoutes([created(LINK_ID, URL1)]),
        "/api/v1/availabilities": [
          json({ items: [slotItem("55555555-5555-4555-8555-555555555555", "2026-10-11T19:00:00+09:00", "2026-10-11T23:00:00+09:00")], nextCursor: null }),
          () =>
            new Promise<Response>((resolve) => {
              fail = () => resolve(new Response(JSON.stringify({ status: 500 }), { status: 500 }));
            }),
        ],
      });
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      renderApp(client);
      const sheet = await openSheet();
      const timed = `明日19:00〜23:00、ひま。${FIXED}`;
      expect(await within(sheet).findByText(timed)).toBeVisible();

      // 読み直し（ここ暇の作成・取り消しのあとと同じ）を保留にする
      void client.invalidateQueries({ queryKey: keys.availability.all() });
      expect(await within(sheet).findByText(FIXED)).toBeVisible();
      expect(lineText(sheet)).toBe(`${FIXED}\nhttp://localhost:5173/invite?openExternalBrowser=1#t=abc`);
      expect(within(sheet).getByRole("button", { name: "共有する" })).toBeEnabled();

      // 失敗させても前の枠に戻らない
      fail();
      await waitFor(() =>
        expect(client.getQueryState(keys.availability.mine("2026-10-10"))?.status).toBe("error"),
      );
      expect(within(sheet).getByText(FIXED)).toBeVisible();
      expect(within(sheet).queryByText(timed)).toBeNull();
      expect(lineText(sheet)).toBe(`${FIXED}\nhttp://localhost:5173/invite?openExternalBrowser=1#t=abc`);
      await userEvent.click(within(sheet).getByRole("button", { name: "共有する" }));
      expect(share).toHaveBeenCalledWith({ text: FIXED, url: URL1 });
    } finally {
      Reflect.deleteProperty(navigator, "share");
      vi.useRealTimers();
    }
  });

  it("開いたまま枠の終わり・日付の変わり目を過ぎると、見せる文と LINE の本文がそろって替わる（T-123 決めたこと1）", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // 2026-10-10（土）22:59（日本時間）
    vi.setSystemTime(new Date("2026-10-10T22:59:00+09:00"));
    try {
      const { calls } = renderFriends({
        "/api/v1/invite-links": linkRoutes([created(LINK_ID, URL1)]),
        "/api/v1/availabilities": json({
          items: [
            slotItem("55555555-5555-4555-8555-555555555555", "2026-10-10T19:00:00+09:00", "2026-10-10T23:00:00+09:00"),
            slotItem("66666666-6666-4666-8666-666666666666", "2026-10-11T19:00:00+09:00", "2026-10-11T23:00:00+09:00"),
          ],
          nextCursor: null,
        }),
      });
      renderApp();
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await user.click(await screen.findByRole("button", { name: /^(?:招待リンクを作る|友達にリンクを送る（LINEなど）)$/ }));
      const sheet = screen.getByRole("dialog", { name: "招待リンクを作る" });
      const now = `今23:00までひま。${FIXED}`;
      expect(await within(sheet).findByText(now)).toBeVisible();
      expect(lineText(sheet)).toBe(`${now}\nhttp://localhost:5173/invite?openExternalBrowser=1#t=abc`);

      // 23:00 を過ぎると、終わった枠は入れず、次の枠（明日）
      await act(() => vi.advanceTimersByTimeAsync(2 * 60 * 1000));
      const tomorrow = `明日19:00〜23:00、ひま。${FIXED}`;
      expect(await within(sheet).findByText(tomorrow)).toBeVisible();
      expect(lineText(sheet)).toBe(`${tomorrow}\nhttp://localhost:5173/invite?openExternalBrowser=1#t=abc`);

      // 0:00 を過ぎると「今日」になり、読む範囲も新しい今日から読み直す
      await act(() => vi.advanceTimersByTimeAsync(60 * 60 * 1000));
      const today = `今日19:00〜23:00、ひま。${FIXED}`;
      expect(await within(sheet).findByText(today)).toBeVisible();
      expect(lineText(sheet)).toBe(`${today}\nhttp://localhost:5173/invite?openExternalBrowser=1#t=abc`);
      const from = new Date("2026-10-11T00:00:00+09:00").toISOString();
      expect(calls.some((c) => c.url.startsWith("/api/v1/availabilities?") && c.url.includes(encodeURIComponent(from)))).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("画面に戻ったとき、今の時刻で決め直す（T-123 決めたこと1）", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-10T22:59:00+09:00"));
    try {
      renderFriends({
        "/api/v1/invite-links": linkRoutes([created(LINK_ID, URL1)]),
        "/api/v1/availabilities": json({
          items: [slotItem("55555555-5555-4555-8555-555555555555", "2026-10-10T19:00:00+09:00", "2026-10-10T23:00:00+09:00")],
          nextCursor: null,
        }),
      });
      renderApp();
      const sheet = await openSheet();
      expect(await within(sheet).findByText(`今23:00までひま。${FIXED}`)).toBeVisible();
      // 端末が眠っていてタイマーが動かなかった：時計だけ進め、画面が見えるようになったことを知らせる
      vi.setSystemTime(new Date("2026-10-10T23:30:00+09:00"));
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(await within(sheet).findByText(FIXED)).toBeVisible();
      expect(lineText(sheet)).toBe(`${FIXED}\nhttp://localhost:5173/invite?openExternalBrowser=1#t=abc`);
    } finally {
      vi.useRealTimers();
    }
  });

  it("作っている間は読み込み中の表示。StrictMode でも作るのは1回だけ", async () => {
    let release: () => void = () => {};
    const { calls } = renderFriends({
      "/api/v1/invite-links": linkRoutes([
        () =>
          new Promise<Response>((r) => {
            release = () => r(created(LINK_ID, URL1)());
          }),
      ]),
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <StrictMode>
        <QueryClientProvider client={client}>
          <AuthProvider>
            <App />
          </AuthProvider>
        </QueryClientProvider>
      </StrictMode>,
    );
    const sheet = await openSheet();
    expect(await within(sheet).findByRole("status", { name: "招待リンクを作っています" })).toBeVisible();
    expect(within(sheet).queryByRole("button", { name: "共有する" })).toBeNull();
    release();
    expect(await within(sheet).findByLabelText("招待リンクのURL")).toHaveValue(URL1);
    expect(posts(calls)).toHaveLength(1);
  });

  it("「設定を変える」で7日・2人にして作り直すと、先に作ってから前のリンクを無効にし、URL と1行が新しくなる", async () => {
    const order: string[] = [];
    const links = linkRoutes([created(LINK_ID, URL1), created(LINK2, URL2, 2)]);
    const { calls } = renderFriends({
      "/api/v1/invite-links": (req) => {
        if (req.init.method === "POST") order.push("create");
        return links(req);
      },
      [`/api/v1/invite-links/${LINK_ID}/revoke`]: () => {
        order.push("revoke");
        return new Response(null, { status: 204 });
      },
    });
    renderApp();
    const sheet = await openSheet();
    await within(sheet).findByLabelText("招待リンクのURL");
    const toggle = within(sheet).getByRole("button", { name: "設定を変える" });
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    // 初めの値は今のリンクを作るときに送った値
    expect(within(sheet).getByRole("button", { name: "3日" })).toHaveAttribute("aria-pressed", "true");
    expect(within(sheet).getByLabelText("使える人数")).toHaveValue("5");
    await userEvent.click(within(sheet).getByRole("button", { name: "7日" }));
    await userEvent.selectOptions(within(sheet).getByLabelText("使える人数"), "2");
    await userEvent.click(within(sheet).getByRole("button", { name: "この設定で作り直す" }));
    await waitFor(() => expect(within(sheet).getByLabelText("招待リンクのURL")).toHaveValue(URL2));
    expect(within(sheet).getByText("7日間・2人まで使えます")).toBeVisible();
    expect(within(sheet).getByRole("button", { name: "設定を変える" })).toHaveAttribute("aria-expanded", "false");
    // 「この設定で作り直す」が消えたら、フォーカスは「共有する」へ（docs/specs/T-47-a11y.md「5.」の表）
    await waitFor(() => expect(within(sheet).getByRole("button", { name: "共有する" })).toHaveFocus());
    await waitFor(() => expect(order).toEqual(["create", "create", "revoke"]));
    expect(posts(calls).map(bodyOf)).toEqual([
      { expiresInDays: 3, maxUses: 5 },
      { expiresInDays: 7, maxUses: 2 },
    ]);
    // 作り直すときに無効にするのは、このシートで作った前のリンクだけ
    expect(calls.filter((c) => c.url.endsWith("/revoke")).map((c) => c.url)).toEqual([`/api/v1/invite-links/${LINK_ID}/revoke`]);
  });

  it.each([
    ["429", failed429],
    ["通信", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["5xx", json({ type: "about:blank", title: "x", status: 503 }, 503)],
  ] as const)("作り直しで作れない（%s）：前のリンクを無効にせず、前の URL とボタンを残して静かに知らせる。自動では取り直さない", async (_name, fail) => {
    const { calls } = renderFriends({
      "/api/v1/invite-links": linkRoutes([created(LINK_ID, URL1), fail]),
      [`/api/v1/invite-links/${LINK_ID}/revoke`]: () => new Response(null, { status: 204 }),
    });
    renderApp();
    const sheet = await openSheet();
    await within(sheet).findByLabelText("招待リンクのURL");
    await userEvent.click(within(sheet).getByRole("button", { name: "設定を変える" }));
    await userEvent.click(within(sheet).getByRole("button", { name: "1日" }));
    await userEvent.click(within(sheet).getByRole("button", { name: "この設定で作り直す" }));
    const note = await within(sheet).findByText("作り直せませんでした。時間をおいてもう一度お試しください。");
    expect(note.className).not.toMatch(/red|rose|danger/);
    expect(within(sheet).getByLabelText("招待リンクのURL")).toHaveValue(URL1);
    expect(within(sheet).getByText("3日間・5人まで使えます")).toBeVisible();
    expect(within(sheet).getByRole("button", { name: "共有する" })).toBeVisible();
    expect(within(sheet).getByRole("link", { name: "LINEで送る" })).toBeVisible();
    expect(within(sheet).getByRole("button", { name: "設定を変える" })).toHaveAttribute("aria-expanded", "true");
    await new Promise((r) => setTimeout(r, 50));
    expect(calls.some((c) => c.url.endsWith("/revoke"))).toBe(false);
    expect(posts(calls)).toHaveLength(2);
  });

  it("作れたが前のリンクを無効にできなかったとき：新しい URL を出し、前のリンクが一覧に残っていると静かに知らせる", async () => {
    renderFriends({
      "/api/v1/invite-links": linkRoutes([created(LINK_ID, URL1), created(LINK2, URL2)]),
      [`/api/v1/invite-links/${LINK_ID}/revoke`]: () => new Response(null, { status: 503 }),
    });
    renderApp();
    const sheet = await openSheet();
    await within(sheet).findByLabelText("招待リンクのURL");
    await userEvent.click(within(sheet).getByRole("button", { name: "設定を変える" }));
    await userEvent.click(within(sheet).getByRole("button", { name: "この設定で作り直す" }));
    expect(await within(sheet).findByText("前のリンクは「有効な招待リンク」に残っています。")).toBeVisible();
    expect(within(sheet).getByLabelText("招待リンクのURL")).toHaveValue(URL2);
  });

  it.each([
    ["429", failed429],
    ["通信", () => Promise.reject(new TypeError("Failed to fetch"))],
  ] as const)("開いたときに作れない（%s）：静かな文言と「もう一度作る」。自動では取り直さず、押すと同じ設定で作る", async (_name, fail) => {
    const { calls } = renderFriends({ "/api/v1/invite-links": linkRoutes([fail, created(LINK_ID, URL1)]) });
    renderApp();
    const sheet = await openSheet();
    const note = await within(sheet).findByText("作れませんでした。時間をおいてもう一度お試しください。");
    expect(note.className).not.toMatch(/red|rose|danger/);
    expect(within(sheet).queryByLabelText("招待リンクのURL")).toBeNull();
    await new Promise((r) => setTimeout(r, 50));
    expect(posts(calls)).toHaveLength(1);
    await userEvent.click(within(sheet).getByRole("button", { name: "もう一度作る" }));
    expect(await within(sheet).findByLabelText("招待リンクのURL")).toHaveValue(URL1);
    // 押したボタンが消えたら、フォーカスは「共有する」へ（body に落とさない。docs/specs/T-47-a11y.md「5.」の表）
    await waitFor(() => expect(within(sheet).getByRole("button", { name: "共有する" })).toHaveFocus());
    expect(posts(calls).map(bodyOf)).toEqual([
      { expiresInDays: 3, maxUses: 5 },
      { expiresInDays: 3, maxUses: 5 },
    ]);
  });
});
