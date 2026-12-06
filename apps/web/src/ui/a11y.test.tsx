import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { useLayoutEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { json, mockFetch, renderApp, tokenBody, waitForShellGone } from "../test/helpers";
import { BottomSheet } from "./BottomSheet";
import { buttonClass, type ButtonVariant } from "./Button";
import { useDocumentTitle } from "./documentTitle";
import { keepFocus, useFocusNextRow } from "./focus";
import { Chip, textareaShortClass } from "./form";
import { Section, SubScreen } from "./Navigation";
import { NotificationRow } from "./NotificationRow";
import { Switch } from "./Switch";

// アクセシビリティ（docs/specs/T-47-a11y.md「テスト計画」）：44px・読み上げ・画面の題・フォーカス

const sources = import.meta.glob<string>(["../**/*.{ts,tsx}", "!../**/*.test.{ts,tsx}"], {
  query: "?raw",
  import: "default",
  eager: true,
});
const source = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf8");

const FRIEND_ID = "22222222-2222-4222-8222-222222222222";
const INVITE_ID = "33333333-3333-4333-8333-333333333333";
const empty = json({ items: [], nextCursor: null });
const friend = { id: FRIEND_ID, displayName: "あき", avatarUrl: null, sharesMyAvailability: true, friendsSince: "2026-10-07T00:00:00.000Z" };
const invite = (over: Record<string, unknown> = {}) => ({
  id: INVITE_ID,
  kind: "asobo",
  direction: "received",
  status: "pending",
  counterpart: { id: FRIEND_ID, displayName: "あき", avatarUrl: null, withdrawn: false },
  startsAt: "2026-10-10T10:00:00.000Z",
  endsAt: "2026-10-10T14:00:00.000Z",
  area: null,
  message: null,
  url: null,
  linkPreview: null,
  expiresAt: "2026-10-10T09:00:00.000Z",
  counterProposal: null,
  meetupId: null,
  createdAt: "2026-10-07T00:00:00.000Z",
  ...over,
});

const tabs = {
  "/api/v1/auth/refresh": json(tokenBody()),
  "/api/v1/notifications/unread-count": json({ count: 0 }),
  "/api/v1/friend-availabilities": empty,
  "/api/v1/availabilities": empty,
  "/api/v1/recurrence-rules": empty,
  "/api/v1/me/presets": json({ day: { start: "11:00", end: "15:00", label: "day" }, evening: { start: "16:00", end: "19:00", label: "evening" }, night: { start: "19:00", end: "23:00", label: "night" } }),
  "/api/v1/calendar/connections": json({ google: { status: "none", connectedAt: null } }),
  "/api/v1/direct-invites": empty,
  "/api/v1/friends": json({ items: [friend], nextCursor: null }),
  "/api/v1/invite-links": empty,
  "/api/v1/notifications": empty,
  "/api/v1/notifications/read": () => new Response(null, { status: 204 }),
};

beforeEach(() => {
  tokenStore.clear();
  window.history.replaceState(null, "", "/");
  document.title = "ここ暇";
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("押せる部品は44px以上（「1.」）", () => {
  const MIN_H_9 = /(?:^|[\s"'`:])min-h-9\b/g;

  it("buttonClass：すべての variant と size に min-h-11 が入る", () => {
    const variants: ButtonVariant[] = ["primary", "lamp", "secondary", "ghost", "line", "apple", "saved", "meet"];
    for (const v of variants) {
      for (const size of ["m", "s"] as const) expect(buttonClass(v, { size }).split(" ")).toContain("min-h-11");
    }
    // 小さいボタンは、文字と左右の余白だけ小さい（決めたこと1）
    expect(buttonClass("secondary", { size: "s" })).toMatch(/\bpx-3 text-s\b/);
  });

  it("ソース全体に min-h-9 がない（検査が見つけられることも確かめる）", () => {
    const found = Object.entries(sources).flatMap(([path, text]) => (text.match(MIN_H_9) ?? []).map(() => path));
    expect(Object.keys(sources).length).toBeGreaterThan(20);
    expect(found).toEqual([]);
    expect('className="min-h-9 px-3"'.match(MIN_H_9)).toHaveLength(1);
    expect('className="min-h-11 lg:min-h-9"'.match(MIN_H_9)).toHaveLength(1);
    expect('className="min-h-96"'.match(MIN_H_9)).toBeNull();
  });

  it("Chip は min-h-11", () => {
    render(<Chip onClick={() => {}}>昼</Chip>);
    expect(screen.getByRole("button", { name: "昼" }).className.split(" ")).toContain("min-h-11");
  });

  it("「この時間に誘う」は小さなボタン（size=\"s\"、見た目ごと44px。T-62「U-08」）。お知らせの行のリンクは min-h-11", () => {
    // 「みんな」と友達の詳細で同じ部品（docs/specs/T-107-invite-partner-slots.md「2.」）
    expect(source("invitations/SlotInviteLink.tsx")).toMatch(/className=\{`\$\{buttonClass\("secondary", \{ size: "s" \}\)\} no-underline \$\{className\}`\}>\s*この時間に誘う/);
    expect(source("pages/EveryonePage.tsx")).toMatch(/<SlotInviteLink friendId=\{item\.friend\.id\} slot=\{item\} className="self-start" \/>/);
    render(
      <ul>
        <NotificationRow to="/invites/i1" text="あきさんから誘いが届きました" unread={false} avatarName="あき" />
      </ul>,
    );
    expect(screen.getByRole("link").className.split(" ")).toEqual(expect.arrayContaining(["flex", "min-h-11", "items-center"]));
  });

  it("E2E で見つけた小さい部品（友達の名前のリンク・誘いタブの切り替え）も min-h-11。設定の「表示名・アイコンを変える」は T-81 で消し、入口は行（min-h-12）だけ", () => {
    expect(source("pages/EveryonePage.tsx")).toMatch(/to=\{`\/friends\/\$\{item\.friend\.id\}`\} className="inline-flex min-h-11 min-w-11 items-center/);
    expect(source("wish/FriendWishes.tsx")).toMatch(/to=\{`\/friends\/\$\{group\.friend\.id\}`\} className="inline-flex min-h-11 min-w-11 items-center/);
    expect(source("pages/FriendsPage.tsx")).toMatch(/to=\{`\/friends\/\$\{friend\.id\}`\} className="min-h-11 [^"]*py-2\.5/);
    expect(source("pages/InvitesPage.tsx")).toMatch(/className=\{`relative flex min-h-11 items-center justify-center rounded-s/);
    expect(source("pages/SettingsPage.tsx")).not.toMatch(/表示名・アイコンを変える/);
    expect(source("pages/SettingsPage.tsx")).toMatch(/<Link to=\{to\} className="flex min-h-12 items-center/);
  });
});

describe("リンクとスイッチの色（「2.」）", () => {
  it("ソースに text-action underline がない（文字のリンクは text-link）", () => {
    const found = Object.entries(sources).filter(([, text]) => /\btext-action underline\b/.test(text)).map(([path]) => path);
    expect(found).toEqual([]);
    expect(Object.values(sources).filter((text) => /\btext-link underline\b/.test(text)).length).toBeGreaterThanOrEqual(6); // 「この時間に誘う」は T-62「U-08」でボタンにした
  });

  it("Switch：オフのつまみは line-strong、オンは on-action", () => {
    render(
      <Switch checked={false} onChange={() => {}}>
        見せる
      </Switch>,
    );
    const track = screen.getByRole("switch").nextElementSibling as HTMLElement;
    const classes = track.className.split(/\s+/);
    expect(classes).toContain("after:bg-line-strong");
    expect(classes).toContain("peer-checked:after:bg-on-action");
    expect(classes).not.toContain("after:bg-surface");
  });
});

describe("読み上げ（「4.」）", () => {
  it("NotificationRow：未読のときだけ、リンクの名前が「未読：」で始まる", () => {
    render(
      <ul>
        <NotificationRow to="/a" text="あきさんから誘いが届きました" unread avatarName="あき" />
        <NotificationRow to="/b" text="予定が決まりました" unread={false} avatarName="あき" />
      </ul>,
    );
    expect(screen.getByRole("link", { name: "未読：あきさんから誘いが届きました" })).toHaveAttribute("href", "/a");
    expect(screen.getByRole("link", { name: "予定が決まりました" })).toHaveAttribute("href", "/b");
  });

  it("友達一覧：スイッチの名前は「◯◯に自分の暇を見せる」で、友達ごとに違う", async () => {
    window.history.replaceState(null, "", "/friends");
    mockFetch({
      ...tabs,
      "/api/v1/friends": json({ items: [friend, { ...friend, id: "44444444-4444-4444-8444-444444444444", displayName: "はる" }], nextCursor: null }),
    });
    renderApp();
    expect(await screen.findByRole("switch", { name: "あきに自分の暇を見せる" })).toBeVisible();
    expect(screen.getByRole("switch", { name: "はるに自分の暇を見せる" })).toBeVisible();
  });

  it("Section：<h2> の中にボタン・件数がない。節の名前は題だけ", () => {
    render(
      <Section title="行きたい" aside={<button type="button">＋ 行きたいを置く</button>}>
        <p>中身</p>
      </Section>,
    );
    const heading = screen.getByRole("heading", { level: 2 });
    expect(heading).toHaveTextContent(/^行きたい$/);
    expect(within(heading).queryByRole("button")).toBeNull();
    expect(screen.getByRole("region", { name: "行きたい" })).toContainElement(screen.getByRole("button", { name: "＋ 行きたいを置く" }));
  });

  it("ひとことの入力欄：誘いの作成・募集の作成・行きたいを置くの <textarea> が textareaShortClass", () => {
    expect(textareaShortClass).toMatch(/\bmin-h-24\b/);
    expect(textareaShortClass).toMatch(/\bresize-y\b/);
    for (const path of ["pages/InviteNewPage.tsx", "pages/BroadcastNewPage.tsx", "wish/MyWishes.tsx"]) {
      const text = source(path);
      const areas = text.match(/<textarea[\s\S]*?className=\{(\w+)\}/g) ?? [];
      expect(areas.length, path).toBeGreaterThan(0);
      for (const a of areas) expect(a, path).toMatch(/className=\{textareaShortClass\}$/);
    }
  });
});

describe("画面の題（「4.」）", () => {
  function Titled({ title }: { title: string }) {
    useDocumentTitle(title);
    return null;
  }
  function SheetTitled({ title }: { title: string }) {
    useDocumentTitle(title, "sheet");
    return null;
  }

  it("重ねて持つ：あとから出た題が勝ち、外れたら前の題、何もなければ「ここ暇」", () => {
    const { rerender, unmount } = render(<Titled title="誘い" />);
    expect(document.title).toBe("誘い｜ここ暇");
    rerender(
      <>
        <Titled title="誘い" />
        <SheetTitled title="募集" />
      </>,
    );
    expect(document.title).toBe("募集｜ここ暇");
    rerender(<Titled title="誘い" />);
    expect(document.title).toBe("誘い｜ここ暇");
    unmount();
    expect(document.title).toBe("ここ暇");
  });

  it("シートの題は、後ろの画面が作り直されても上に残る。題が変わっても重なりの順は変わらない", () => {
    function Behind({ k, title }: { k: number; title: string }) {
      return <Titled key={k} title={title} />;
    }
    const { rerender } = render(
      <>
        <Behind k={1} title="みんな" />
        <SheetTitled title="誘う" />
      </>,
    );
    expect(document.title).toBe("誘う｜ここ暇");
    rerender(
      <>
        <Behind k={2} title="みんな" />
        <SheetTitled title="誘う" />
      </>,
    );
    expect(document.title).toBe("誘う｜ここ暇");
    rerender(
      <>
        <Behind k={2} title="友達" />
        <SheetTitled title="暇な人いる？と募る" />
      </>,
    );
    expect(document.title).toBe("暇な人いる？と募る｜ここ暇");
  });

  it.each([
    ["/", "みんな｜ここ暇"],
    ["/availability", "自分のここ暇｜ここ暇"],
    ["/invites", "誘い｜ここ暇"],
    ["/invites?tab=sent", "誘い｜ここ暇"],
    ["/friends", "友達｜ここ暇"],
    ["/notifications", "お知らせ｜ここ暇"],
  ])("%s の題は %s", async (url, title) => {
    window.history.replaceState(null, "", url);
    mockFetch(tabs);
    renderApp();
    await screen.findByRole("heading", { level: 1 });
    await waitForShellGone();
    expect(document.title).toBe(title);
  });

  it("ログインの確認中の殻も、タブの題を付ける（ここ暇のタブは「自分のここ暇」）", async () => {
    window.history.replaceState(null, "", "/availability");
    let resolve: (r: Response) => void = () => {};
    mockFetch({ ...tabs, "/api/v1/auth/refresh": () => new Promise<Response>((r) => (resolve = r)) });
    renderApp();
    expect(document.title).toBe("自分のここ暇｜ここ暇");
    // 確認を終わらせて、次のテストに持ち越さない
    resolve(new Response(JSON.stringify(tokenBody()), { status: 200, headers: { "Content-Type": "application/json" } }));
    await waitForShellGone();
  });

  it("設定などの画面は、見出しの名前を題にする", () => {
    render(
      <SubScreen title="通知の設定" back="/settings">
        <p>中身</p>
      </SubScreen>,
    );
    expect(document.title).toBe("通知の設定｜ここ暇");
  });

  it("ログインの画面は「ログイン｜ここ暇」", async () => {
    window.history.replaceState(null, "", "/login");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("link", { name: "Googleでログイン" });
    expect(document.title).toBe("ログイン｜ここ暇");
  });

  it("URL を持つシートの題は決まった名前で、友達の名前を入れない。閉じるとタブの題に戻る", async () => {
    window.history.replaceState(null, "", "/friends");
    mockFetch({
      ...tabs,
      [`/api/v1/direct-invites/${INVITE_ID}`]: json(invite()),
      [`/api/v1/friends/${FRIEND_ID}`]: json(friend),
      [`/api/v1/friends/${FRIEND_ID}/availabilities`]: empty,
      [`/api/v1/friends/${FRIEND_ID}/wishes`]: empty,
    });
    renderApp();
    await userEvent.click(await screen.findByRole("link", { name: "あき" }));
    const sheet = await screen.findByRole("dialog");
    await within(sheet).findByRole("heading", { name: "あき" });
    expect(document.title).toBe("友達｜ここ暇");
    expect(document.title).not.toMatch(/あき/);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.title).toBe("友達｜ここ暇");

    // 誘いの詳細も「誘い」だけ（シートの読み上げ名には名前が入る）
    await act(async () => {
      const { navigate } = await import("../router");
      navigate(`/invites/${INVITE_ID}`);
    });
    expect(await screen.findByRole("dialog", { name: "あきさんからの誘い" })).toBeVisible();
    expect(document.title).toBe("誘い｜ここ暇");
  });
});

describe("フォーカス（「5.」）", () => {
  it("アプリの中でタブ・設定の画面へ移ると <h1> にフォーカスがある。最初の読み込みでは移さない", async () => {
    mockFetch(tabs);
    renderApp();
    await waitForShellGone();
    expect(await screen.findByRole("heading", { name: "みんな", level: 1 })).not.toHaveFocus();
    const nav = screen.getByRole("navigation", { name: "タブ" });
    await userEvent.click(within(nav).getByRole("link", { name: "友達" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "友達", level: 1 })).toHaveFocus());
    await userEvent.click(screen.getByRole("link", { name: "お知らせ" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "お知らせ", level: 1 })).toHaveFocus());
  });

  it("?tab= だけの変更では、押したタブのリンクにフォーカスを残す", async () => {
    window.history.replaceState(null, "", "/invites");
    mockFetch(tabs);
    renderApp();
    await waitForShellGone();
    const sent = await screen.findByRole("link", { name: "送った" });
    await userEvent.click(sent);
    await waitFor(() => expect(window.location.search).toBe("?tab=sent"));
    expect(screen.getByRole("link", { name: "送った" })).toHaveFocus();
  });

  it("シートの開閉では <h1> に移さない（開くとシート、閉じると開いたボタン）", async () => {
    window.history.replaceState(null, "", "/friends");
    mockFetch({ ...tabs, [`/api/v1/friends/${FRIEND_ID}/availabilities`]: empty, [`/api/v1/friends/${FRIEND_ID}/wishes`]: empty });
    renderApp();
    const link = await screen.findByRole("link", { name: "あき" });
    await userEvent.click(link);
    const sheet = await screen.findByRole("dialog");
    await waitFor(() => expect(sheet).toHaveFocus());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(screen.getByRole("link", { name: "あき" })).toHaveFocus());
  });

  it("keepFocus：フォーカスが body・外れた要素・inert の中なら移し、ほかの要素にあれば動かさない", () => {
    render(
      <div>
        <button type="button">ほか</button>
        <h2 tabIndex={-1}>見出し</h2>
        <div data-testid="box">
          <button type="button">消える</button>
        </div>
      </div>,
    );
    const heading = screen.getByRole("heading");
    const other = screen.getByRole("button", { name: "ほか" });
    other.focus();
    keepFocus(heading);
    expect(other).toHaveFocus();

    (document.activeElement as HTMLElement).blur();
    keepFocus(() => heading);
    expect(heading).toHaveFocus();

    const gone = screen.getByRole("button", { name: "消える" });
    gone.focus();
    screen.getByTestId("box").setAttribute("inert", "");
    keepFocus(heading);
    expect(heading).toHaveFocus();
  });

  it("誘いの詳細で返事をしたあと、フォーカスはシートの見出しにある（body でない）", async () => {
    window.history.replaceState(null, "", `/invites/${INVITE_ID}`);
    mockFetch({
      ...tabs,
      [`/api/v1/direct-invites/${INVITE_ID}`]: [json(invite()), json(invite({ status: "declined" }))],
      [`/api/v1/direct-invites/${INVITE_ID}/responses`]: json(invite({ status: "declined" })),
    });
    renderApp();
    const sheet = await screen.findByRole("dialog");
    const decline = await within(sheet).findByRole("button", { name: "今回は難しい" });
    await userEvent.click(decline);
    const heading = within(sheet).getByRole("heading", { name: "あき", level: 2 });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(document.activeElement).not.toBe(document.body);
  });

  it("お知らせの「この人に見せない」のあと、その行のリンクへ移す", async () => {
    window.history.replaceState(null, "", "/notifications");
    mockFetch({
      ...tabs,
      "/api/v1/notifications": json({
        items: [
          { id: "00000000-0000-4000-8000-000000000001", kind: "friend_added", actor: { id: FRIEND_ID, displayName: "あき", avatarUrl: null, withdrawn: false }, subjectId: FRIEND_ID, count: null, device: null, createdAt: "2026-10-10T00:00:00.000Z", readAt: "2026-10-10T00:00:00.000Z" },
        ],
        nextCursor: null,
      }),
      [`/api/v1/friends/${FRIEND_ID}`]: json({}),
    });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "この人に見せない" }));
    await waitFor(() => expect(screen.getByRole("link", { name: "あきさんと友達になりました" })).toHaveFocus());
  });

  it("友達タブで最後の招待リンクを無効にしたら「友達一覧」の見出しへ。残りがあれば「有効な招待リンク」の見出しへ", async () => {
    window.history.replaceState(null, "", "/friends");
    const link = (id: string) => ({ id, expiresAt: "2026-10-17T00:00:00.000Z", uses: 0, maxUses: 5, createdAt: "2026-10-10T00:00:00.000Z" });
    const A = "55555555-5555-4555-8555-555555555555";
    const B = "66666666-6666-4666-8666-666666666666";
    mockFetch({
      ...tabs,
      "/api/v1/invite-links": [json({ items: [link(A), link(B)], nextCursor: null }), json({ items: [link(B)], nextCursor: null }), empty],
      [`/api/v1/invite-links/${A}/revoke`]: () => new Response(null, { status: 204 }),
      [`/api/v1/invite-links/${B}/revoke`]: () => new Response(null, { status: 204 }),
    });
    renderApp();
    const [first] = await screen.findAllByRole("button", { name: "無効にする" });
    await userEvent.click(first!);
    await waitFor(() => expect(screen.getByRole("heading", { name: "有効な招待リンク", level: 2 })).toHaveFocus());
    await waitFor(() => expect(screen.getAllByRole("button", { name: "無効にする" })).toHaveLength(1));
    await userEvent.click(screen.getByRole("button", { name: "無効にする" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "友達一覧", level: 2 })).toHaveFocus());
  });

  it("useFocusNextRow：押した行が消えたら次の行の同じボタンへ。なければシートの見出しへ", async () => {
    function Rows() {
      const [rows, setRows] = useState(["a", "b"]);
      const focusNextRow = useFocusNextRow();
      return (
        <BottomSheet title="くり返し" label="くり返し" onClose={() => {}}>
          <ul>
            {rows.map((r) => (
              <li key={r}>
                <button
                  type="button"
                  data-row-action="remove"
                  onClick={(e) => {
                    focusNextRow(e.currentTarget);
                    setRows((rs) => rs.filter((x) => x !== r));
                  }}
                >
                  消す {r}
                </button>
              </li>
            ))}
          </ul>
        </BottomSheet>
      );
    }
    render(<Rows />);
    await userEvent.click(screen.getByRole("button", { name: "消す a" }));
    expect(screen.getByRole("button", { name: "消す b" })).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "消す b" }));
    expect(screen.getByRole("heading", { name: "くり返し", level: 2 })).toHaveFocus();
  });

  it("シートを閉じたとき、開いたボタンがなければ後ろの画面の <h1> へ移る", async () => {
    function Page() {
      const [open, setOpen] = useState(false);
      const [opener, setOpener] = useState(true);
      useLayoutEffect(() => {
        if (open) setOpener(false);
      }, [open]);
      return (
        <SubScreen title="設定" back="/">
          {opener && (
            <button type="button" onClick={() => setOpen(true)}>
              開く
            </button>
          )}
          {open && (
            <BottomSheet title="確認" label="確認" onClose={() => setOpen(false)}>
              <p>中身</p>
            </BottomSheet>
          )}
        </SubScreen>
      );
    }
    render(<Page />);
    await userEvent.click(screen.getByRole("button", { name: "開く" }));
    await screen.findByRole("dialog");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("heading", { name: "設定", level: 1 })).toHaveFocus();
  });
});

