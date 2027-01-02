import { contactStartAt } from "@kokohima/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { json, mockFetch, renderApp, tokenBody } from "../test/helpers";
import { FAQS } from "./FaqPage";

// よくある質問（docs/specs/T-114-faq.md「テスト計画」）

const START = contactStartAt() ?? 0;
const me = { id: "6f1c1f9e-6c2a-4c55-9b7e-2d1f0b0c4a11", displayName: "ゆう", avatarUrl: null };
const signedIn = { "/api/v1/auth/refresh": json(tokenBody()), "/api/v1/notifications/unread-count": json({ count: 0 }), "/api/v1/me": json(me) };

const QUESTIONS = [
  "「見せない」にすると、相手に分かる？",
  "「今回は難しい」と返すと、理由は伝わる？",
  "グループから抜けると、知られる？",
  "ここ暇は、誰に見える？",
  "カレンダーの予定の中身は、見られる？",
  "知らせが届かないときは？",
  "退会すると、どうなる？",
];

function openFaq() {
  window.history.replaceState(null, "", "/settings/faq");
  const mocked = mockFetch(signedIn);
  renderApp();
  return mocked;
}

beforeEach(() => tokenStore.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("入口と戻り方", () => {
  it("設定のトップの「このアプリについて」の最初の行から開き、戻るで設定のトップに戻る", async () => {
    window.history.replaceState(null, "", "/settings");
    mockFetch({
      ...signedIn,
      "/api/v1/calendar/connections": json({ google: { status: "none", connectedAt: null } }),
    });
    renderApp();
    const section = (await screen.findByRole("heading", { name: "このアプリについて", level: 2 })).closest("section") as HTMLElement;
    const first = within(section).getAllByRole("link")[0];
    expect(first).toHaveTextContent("よくある質問");
    expect(first).toHaveAttribute("href", "/settings/faq");
    await userEvent.click(first as HTMLElement);
    expect(await screen.findByRole("heading", { name: "よくある質問", level: 1 })).toBeVisible();
    expect(window.location.pathname).toBe("/settings/faq");
    await userEvent.click(screen.getByRole("button", { name: "戻る" }));
    expect(await screen.findByRole("heading", { name: "設定", level: 1 })).toBeVisible();
    await waitFor(() => expect(window.location.pathname).toBe("/settings"));
  });

  it("URL を直接開いて戻ると、設定のトップへ移る（1つ前がないとき）", async () => {
    openFaq();
    await screen.findByRole("heading", { name: "よくある質問", level: 1 });
    await userEvent.click(screen.getByRole("button", { name: "戻る" }));
    await waitFor(() => expect(window.location.pathname).toBe("/settings"));
  });

  it("ログインしていないときは、ログインの画面へ（戻り先は /settings/faq）", async () => {
    window.history.replaceState(null, "", "/settings/faq");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await waitFor(() => expect(window.location.pathname).toBe("/login"));
    expect(new URLSearchParams(window.location.search).get("returnTo")).toBe("/settings/faq");
  });
});

describe("問いと答え", () => {
  it("7つの問いが決めた順に見出しで並び、答えがすべて出ている（開閉しない）", async () => {
    openFaq();
    await screen.findByRole("heading", { name: "よくある質問", level: 1 });
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(QUESTIONS);
    for (const { a } of FAQS) for (const line of a) expect(screen.getByText(line)).toBeVisible();
    expect(screen.queryByRole("button", { expanded: false })).toBeNull();
  });

  it("答えの主な言い方：見せない・断り・グループ・カレンダー", async () => {
    openFaq();
    await screen.findByRole("heading", { name: "よくある質問", level: 1 });
    const answerOf = (q: string) => screen.getByRole("heading", { name: q, level: 2 }).closest("li") as HTMLElement;
    expect(answerOf(QUESTIONS[0] as string)).toHaveTextContent("切り替えても、相手には通知されません。");
    expect(answerOf(QUESTIONS[0] as string)).toHaveTextContent("暇がないときと同じに見えます。");
    expect(answerOf(QUESTIONS[1] as string)).toHaveTextContent("理由は伝えません。");
    expect(answerOf(QUESTIONS[2] as string)).toHaveTextContent("誰にも知らせません。");
    expect(answerOf(QUESTIONS[2] as string)).toHaveTextContent("30日のあいだ、作った人の一覧に残ります。");
    expect(answerOf(QUESTIONS[4] as string)).toHaveTextContent("予定のタイトル・場所・参加者は、取得も保存もしません。");
  });

  it("「知らせが届かないときは？」からお知らせの設定へ移れる", async () => {
    openFaq();
    const item = (await screen.findByRole("heading", { name: "知らせが届かないときは？", level: 2 })).closest("li") as HTMLElement;
    expect(within(item).getByRole("link", { name: "お知らせの設定へ" })).toHaveAttribute("href", "/settings/notifications");
  });

  it("API は画面の枠（ログイン・名前の確かめ・ナビの未読の数）の分だけで、よくある質問のために何も読まない", async () => {
    const { calls } = openFaq();
    await screen.findByRole("heading", { name: "よくある質問", level: 1 });
    const paths = new Set(calls.map((c) => c.url.split("?")[0]));
    for (const p of paths) expect(["/api/v1/auth/refresh", "/api/v1/me", "/api/v1/notifications/unread-count"]).toContain(p);
  });
});

describe("問い合わせへの案内（T-24 の公開の日から）", () => {
  it("公開の日からは、下に「問い合わせ」へのリンクが出る", async () => {
    vi.spyOn(Date, "now").mockReturnValue(START);
    openFaq();
    await screen.findByRole("heading", { name: "よくある質問", level: 1 });
    expect(screen.getByRole("link", { name: "問い合わせ" })).toHaveAttribute("href", "/settings/contact");
  });

  it("公開の日より前は出さない", async () => {
    vi.spyOn(Date, "now").mockReturnValue(START - 1);
    openFaq();
    await screen.findByRole("heading", { name: "よくある質問", level: 1 });
    expect(screen.queryByRole("link", { name: "問い合わせ" })).toBeNull();
  });
});

// 答えの文ごとの根拠（docs/specs/T-114-faq.md 決めたこと3・「2.」）。根拠の文が変わったり、根拠のない文を足したりすると、ここが落ちる。
// [答えの文, 根拠のファイル（このフォルダーから）, 言い換えたときは根拠の文（省くと答えの文と同じ。末尾の「。」は除いて探す）]
const DOCS = "../../../../docs/";
const API = "../../../api/src/";
const SOURCES: readonly (readonly [string, string, string?])[] = [
  ["切り替えても、相手には通知されません。", `FriendsPage.tsx`],
  ["「見せない」にした友達には、暇がないときと同じに見えます。", `PrivacyPage.tsx`],
  ["「今回は難しい」は相手に伝わりますが、理由は伝えません。", `TermsPage.tsx`],
  ["断りの知らせは鳴らさず、相手のお知らせ一覧にだけ残ります。", `NotificationSettingsPage.tsx`, "断り・見送り・取り消しと、夜22時〜朝7時は鳴らさず、お知らせ一覧にだけ残します"],
  ["募集に応じなかったことは、相手に知らせません。", `TermsPage.tsx`],
  ["誰にも知らせません。", `RingDetailPage.tsx`],
  ["抜けても友達はそのままです。", `RingDetailPage.tsx`],
  ["このあと入る人とは友達になりません。", `RingDetailPage.tsx`],
  ["30日のあいだ、作った人の一覧に残ります。", `RingDetailPage.tsx`],
  ["「見せる」にした友達にだけ見えます。", `PrivacyPage.tsx`, "「見せる」にした友達にだけ「ここ暇」"],
  ["初めて友達になったときは「見せる」です。", `${DOCS}requirements.md`, "初期値は「見せる」"],
  ["友達でない人には、同じグループに入っていても見えません。", `PrivacyPage.tsx`, "友達でない人に、あなたの「ここ暇」は見えません。"],
  ["見せるかは、友達タブの一覧のスイッチで、友達ごとに選べます。", `FriendsPage.tsx`, "右のスイッチで、自分の暇を見せるかを選べます。"],
  ["カレンダーからは、空き／埋まりの時刻だけを受け取ります。", `PrivacyPage.tsx`],
  ["予定のタイトル・場所・参加者は、取得も保存もしません。", `PrivacyPage.tsx`],
  ["予定があることや予定の中身は、友達に見えません。", `CalendarSettingsPage.tsx`],
  ["「お知らせの設定」で、受け取るお知らせと、この端末のプッシュ通知を確かめてください。", `NotificationSettingsPage.tsx`, "<Section title=\"受け取るお知らせ\">"],
  ["断り・見送り・取り消しは鳴らさず、お知らせ一覧にだけ残します。", `NotificationSettingsPage.tsx`, "断り・見送り・取り消しと、夜22時〜朝7時は鳴らさず、お知らせ一覧にだけ残します"],
  // 夜に止めるのはプッシュ通知だけ（購読のない人にはメールを送る。T-35 決めたこと6）
  ["夜22時〜朝7時は、プッシュ通知を鳴らさず、お知らせ一覧にだけ残します。", `${API}notification/application/delivery.ts`, "夜（日本時間の22時〜7時）は鳴らさない。メールにも切り替えず、お知らせ一覧にだけ残す"],
  ["名前・友達・ここ暇などをすぐに消します。", `PrivacyPage.tsx`],
  ["退会は取り消せません。", `SettingsPage.tsx`],
  ["友達の誘い・募集・予定の履歴には「退会したユーザー」と残ります。", `SettingsPage.tsx`],
  ["これからの決まった予定は「やっぱり難しい」になり、相手に知らせます。", `SettingsPage.tsx`],
  ["退会は、設定の「アカウント」からできます。", `SettingsPage.tsx`, "<Row to=\"/settings/account\" label=\"アカウント\" value=\"名前・アイコン・退会\" />"],
];

describe("根拠の文と食い違わない", () => {
  const source = (file: string) => readFileSync(join(import.meta.dirname, file), "utf8");
  const sentences = FAQS.flatMap(({ a }) => a.flatMap((line) => line.split(/(?<=。)/)));

  it("答えのどの文にも、根拠が1つある（根拠のない文を足さない）", () => {
    expect([...sentences].sort()).toEqual(SOURCES.map(([text]) => text).sort());
  });

  const rows = SOURCES.map(([text, file, original]): [string, string, string] => [text, file, original ?? text.replace(/。$/, "")]);
  it.each(rows)("%s（%s）", (_text, file, original) => {
    expect(source(file)).toContain(original);
  });
});
