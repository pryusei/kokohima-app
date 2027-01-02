import { PLATFORM_RETENTION, RETENTION } from "@kokohima/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONTACT_NOTICE_MARKER, CONTACT_POLICY_MARKER } from "../../../api/scripts/lib/effective-date.mjs";
import { tokenStore } from "../auth/tokenStore";
import { json, mockFetch, renderApp, tokenBody, type Route } from "../test/helpers";
import {
  EFFECTIVE_DATE_LINE,
  PRIVACY_REVISION_CHANGES,
  REVISION_DATE_LINE,
  REVISION_NOTICE_LINE,
  TERMS_REVISION_CHANGES,
} from "./legal";

// プライバシー ポリシーと利用規約（docs/specs/T-19-privacy-terms.md「テスト計画」）

const LINK_ID = "11111111-1111-4111-8111-111111111111";
const lookupOk = json({ linkId: LINK_ID, inviter: { displayName: "あき", avatarUrl: null } });
const me = { id: "6f1c1f9e-6c2a-4c55-9b7e-2d1f0b0c4a11", displayName: "ゆう", avatarUrl: null };
const CONSENT = "続けると利用規約とプライバシー ポリシーに同意したことになります";

beforeEach(() => {
  tokenStore.clear();
  document.title = "ここ暇";
});

afterEach(async () => {
  releaseChecking();
  await new Promise((r) => setTimeout(r, 0));
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const CHANGES = "この改定で変わるところ";
const SUMMARY = "要点";
const PRIVACY_SECTIONS = [
  SUMMARY,
  "1. 運営者と連絡先",
  "2. 預かる情報",
  "3. 使う目的",
  "4. ほかの利用者に見えるもの",
  "5. 外部の事業者に任せること（委託）",
  "6. 第三者への提供",
  "7. 外国の事業者に任せるとき",
  "8. 保存する期間",
  "9. 安全のための取り組み",
  "10. Cookie と、端末に置くもの",
  "11. Google から受け取った情報の扱い",
  "12. 開示・訂正・削除などの求め",
  "13. 子どもの利用",
  "14. このポリシーの変更",
];
const TERMS_SECTIONS = [
  "第1条（同意）",
  "第2条（使える人）",
  "第3条（アカウント）",
  "第4条（このサービスでできること）",
  "第5条（あなたが入力する内容）",
  "第6条（してはいけないこと）",
  "第7条（利用の停止）",
  "第8条（サービスの変更・中断・終了）",
  "第9条（退会）",
  "第10条（運営の責任）",
  "第11条（この規約の変更）",
  "第12条（連絡）",
  "第13条（準拠法と裁判所）",
];
// 予告の間の形を確かめるための見本（本格稼働までは予告なしで改定するので、legal.ts の値は null。T-19 決めたこと17）
const SAMPLE_NOTICE = "公表日：2026年12月1日（この版は改定日から適用します。それまでは、前の版を適用します）";
const PRIVACY_CHANGES = ["「2.」：見本の変わるところ。"];
const TERMS_CHANGES = ["第6条：見本の変わるところ。"];
const pages = [
  {
    path: "/privacy",
    title: "プライバシー ポリシー",
    section: "1. 運営者と連絡先",
    sections: PRIVACY_SECTIONS,
    changes: PRIVACY_CHANGES,
  },
  { path: "/terms", title: "利用規約", section: "第1条（同意）", sections: TERMS_SECTIONS, changes: TERMS_CHANGES },
] as const;

/** 本文の節（h2 の section） */
const clause = (name: string) => screen.getByRole("heading", { name, level: 2 }).closest("section") as HTMLElement;
const DATE_LINE = /^(改定日（効力が生じる日）|公表日)：\d{4}年\d{1,2}月\d{1,2}日/;

// 確認中：テストの間は refresh を返さず、終わったら返す（refresh は同時に1つだけなので、返さないと次のテストが待ち続ける）
let releaseChecking: () => void = () => {};
const checking: Route = () =>
  new Promise<Response>((resolve) => {
    releaseChecking = () => resolve(new Response("{}", { status: 401 }));
  });
const networkError: Route = () => Promise.reject(new TypeError("Failed to fetch"));
const refreshStates: [string, Route][] = [
  ["確認中（checking）", checking],
  ["API に届かない（error）", networkError],
  ["ログインしていない（anonymous）", json({}, 401)],
  ["ログインしている（authenticated）", json(tokenBody())],
];

describe.each(pages)("$path", ({ path, title, section, sections }) => {
  it("見出し：h1 は SubScreen の題の1つだけ、h2 は文案のすべての節（順も同じ。予告の間でないので「この改定で変わるところ」はない）", async () => {
    window.history.replaceState(null, "", path);
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    expect(await screen.findByRole("heading", { name: title, level: 1 })).toBeVisible();
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual([title]);
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([...sections]);
  });

  // T-77 の予告の間（2026-12-05〜12-12）は終わった。T-125 の改定は予告なし（T-19 決めたこと17。docs/specs/T-125-signup-src-fix.md 決めたこと7）
  it("制定日の下に改定日を出し、予告の行と「この改定で変わるところ」は出さない", async () => {
    window.history.replaceState(null, "", path);
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("heading", { name: title, level: 1 });
    expect(REVISION_DATE_LINE).toMatch(DATE_LINE);
    expect(REVISION_NOTICE_LINE).toBeNull();
    const dates = screen.getByText(EFFECTIVE_DATE_LINE).parentElement as HTMLElement;
    expect(Array.from(dates.children).map((p) => p.textContent)).toEqual([EFFECTIVE_DATE_LINE, REVISION_DATE_LINE]);
    expect(screen.queryAllByText(/^公表日：/)).toHaveLength(0);
    expect(screen.queryByRole("heading", { name: CHANGES, level: 2 })).toBeNull();
  });

  it("連絡先は mailto: のリンク", async () => {
    window.history.replaceState(null, "", path);
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("heading", { name: title, level: 1 });
    const links = screen.getAllByRole("link", { name: "ops@kokohima.app" });
    expect(links.length).toBeGreaterThanOrEqual(2);
    for (const link of links) expect(link).toHaveAttribute("href", "mailto:ops@kokohima.app");
  });

  it.each(refreshStates)("%s でも本文を出し、別の画面に移らない", async (_, refresh) => {
    window.history.replaceState(null, "", path);
    const { calls } = mockFetch({ "/api/v1/auth/refresh": refresh });
    renderApp();
    expect(await screen.findByRole("heading", { name: title, level: 1 })).toBeVisible();
    expect(screen.getByRole("heading", { name: section, level: 2 })).toBeVisible();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByText(EFFECTIVE_DATE_LINE)).toBeVisible();
    await new Promise((r) => setTimeout(r, 20));
    expect(window.location.pathname).toBe(path);
    // AuthProvider の refresh のほかに、API を呼ばない
    expect(calls.map((c) => c.url)).toEqual(["/api/v1/auth/refresh"]);
  });

  it("タブの題を変え、離れたら前の画面（ログイン）の題に戻す", async () => {
    window.history.replaceState(null, "", "/login");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await userEvent.click(await screen.findByRole("link", { name: title }));
    expect(await screen.findByRole("heading", { name: title, level: 1 })).toBeVisible();
    expect(document.title).toBe(`${title}｜ここ暇`);
    // 「戻る」でログインの画面へ（アプリの中から開いたので1つ前に戻る）
    await userEvent.click(screen.getByRole("button", { name: "戻る" }));
    expect(await screen.findByRole("link", { name: "Googleでログイン" })).toBeVisible();
    expect(window.location.pathname).toBe("/login");
    expect(document.title).toBe("ログイン｜ここ暇");
  });

  it("外から直接開いた「戻る」は / に移る（ログインしていなければログインの画面）", async () => {
    window.history.replaceState(null, "", path);
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "戻る" }));
    await waitFor(() => expect(window.location.pathname).toBe("/login"));
  });

  it("オフラインの帯が出ていても、本文を出す", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    window.history.replaceState(null, "", path);
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    expect(await screen.findByText(/オフラインです/)).toBeVisible();
    expect(screen.getByRole("heading", { name: section, level: 2 })).toBeVisible();
  });
});

describe("legal.ts の箇条書き", () => {
  it("予告の間でないので、どちらも null（T-19「8.」の5。T-77 の予告の間は終わった）", () => {
    expect(TERMS_REVISION_CHANGES).toBeNull();
    expect(PRIVACY_REVISION_CHANGES).toBeNull();
  });
});

describe("予告の行があるとき（一般公開のあとの改定）", () => {
  afterEach(() => {
    vi.doUnmock("./legal");
    vi.resetModules();
  });

  it.each(pages)("$path：改定日・予告の行の順に出し、日付の行と本文の間に「この改定で変わるところ」を出す", async ({ path, title, section, sections, changes }) => {
    vi.resetModules();
    vi.doMock("./legal", async (importOriginal) => ({
      ...(await importOriginal<typeof import("./legal")>()),
      REVISION_NOTICE_LINE: SAMPLE_NOTICE,
      PRIVACY_REVISION_CHANGES: PRIVACY_CHANGES,
      TERMS_REVISION_CHANGES: TERMS_CHANGES,
    }));
    const helpers = await import("../test/helpers");
    const legal = await import("./legal");
    window.history.replaceState(null, "", path);
    helpers.mockFetch({ "/api/v1/auth/refresh": helpers.json({}, 401) });
    helpers.renderApp();
    await screen.findByRole("heading", { name: title, level: 1 });
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([CHANGES, ...sections]);
    const dates = screen.getByText(EFFECTIVE_DATE_LINE).parentElement as HTMLElement;
    expect(Array.from(dates.children).map((p) => p.textContent)).toEqual([EFFECTIVE_DATE_LINE, legal.REVISION_DATE_LINE, SAMPLE_NOTICE]);
    const notice = clause(CHANGES);
    expect(within(notice).getAllByRole("listitem").map((li) => li.textContent)).toEqual(changes);
    expect(dates.nextElementSibling).toBe(notice);
    expect(notice.compareDocumentPosition(clause(section)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("予告の行がないとき（改定日のあと）", () => {
  afterEach(() => {
    vi.doUnmock("./legal");
    vi.resetModules();
  });

  it.each(pages)("$path：箇条書きがあっても「この改定で変わるところ」を出さず、改定日の行は残す", async ({ path, title }) => {
    vi.resetModules();
    vi.doMock("./legal", async (importOriginal) => ({
      ...(await importOriginal<typeof import("./legal")>()),
      REVISION_NOTICE_LINE: null,
      PRIVACY_REVISION_CHANGES: PRIVACY_CHANGES,
      TERMS_REVISION_CHANGES: TERMS_CHANGES,
    }));
    const helpers = await import("../test/helpers");
    const legal = await import("./legal");
    expect(legal.REVISION_NOTICE_LINE).toBeNull();
    expect(legal.PRIVACY_REVISION_CHANGES).not.toBeNull();
    window.history.replaceState(null, "", path);
    helpers.mockFetch({ "/api/v1/auth/refresh": helpers.json({}, 401) });
    helpers.renderApp();
    await screen.findByRole("heading", { name: title, level: 1 });
    expect(screen.queryByRole("heading", { name: CHANGES })).toBeNull();
    expect(screen.queryByText(/^公表日：/)).toBeNull();
    expect(screen.getByText(legal.REVISION_DATE_LINE as string)).toBeVisible();
  });
});

describe("プライバシー ポリシーの本文", () => {
  it("連絡先・年齢・外へのリンクを出す", async () => {
    window.history.replaceState(null, "", "/privacy");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("heading", { name: "プライバシー ポリシー", level: 1 });
    for (const link of screen.getAllByRole("link", { name: "ops@kokohima.app" })) {
      expect(link).toHaveAttribute("href", "mailto:ops@kokohima.app");
    }
    expect(screen.getByText("このサービスは13歳以上の人が使えます。")).toBeVisible();
    expect(screen.getByText("18歳未満の人は、保護者の同意を得てから使ってください。")).toBeVisible();
    const google = screen.getByRole("link", { name: "Google API サービスのユーザーデータに関するポリシー" });
    expect(google).toHaveAttribute("target", "_blank");
    expect(google).toHaveAttribute("rel", "noopener noreferrer");
  });

  // 画面の「成立」を「決まった」にした改定（docs/specs/T-65-review-small-fixes.md「7.」。予告なし。T-19 決めたこと17）
  it("「成立」は使わず「決まった予定」「決まったときの演出」と書き、改定日の行は1つ（予告の間でないので予告の行はない）", async () => {
    window.history.replaceState(null, "", "/privacy");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    const h1 = await screen.findByRole("heading", { name: "プライバシー ポリシー", level: 1 });
    const page = h1.closest("main") ?? document.body;
    expect(page.textContent).not.toContain("成立");
    expect(screen.getByText(/返事、決まった予定$/)).toBeVisible();
    expect(screen.getByText(/^決まったときの演出を同じ予定で何度も出さないために/)).toBeVisible();
    expect(screen.getAllByText(/^改定日（効力が生じる日）：/)).toHaveLength(1);
    expect(screen.queryAllByText(/^公表日：/)).toHaveLength(0);
  });

  // Google の審査のための英語の段落（docs/specs/T-44-landing.md「7.」、T-19 決めたこと18）
  it("「11.」：lang=\"en\" の In English の節に、限定使用の公式の形の英文と User Data Policy へのリンク、日本語と同じ範囲の数行がある", async () => {
    window.history.replaceState(null, "", "/privacy");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("heading", { name: "プライバシー ポリシー", level: 1 });
    const eleven = clause("11. Google から受け取った情報の扱い");
    const en = within(eleven).getByRole("heading", { name: "In English", level: 3 }).closest("section") as HTMLElement;
    expect(en).toHaveAttribute("lang", "en");
    const text = en.textContent ?? "";
    expect(text).toContain(
      "ここ暇 (Kokohima)'s use and transfer to any other app of information received from Google APIs will adhere to the Google API Services User Data Policy, including the Limited Use requirements.",
    );
    const policy = within(en).getByRole("link", { name: "Google API Services User Data Policy" });
    expect(policy).toHaveAttribute("href", "https://developers.google.com/terms/api-services-user-data-policy");
    expect(policy).toHaveAttribute("rel", "noopener noreferrer");
    expect(text).toContain("The Japanese text above is the authoritative version.");
    // 空き／埋まりだけを読む。自動では書かず、「Googleカレンダーに追加」は Google の追加画面を開くだけ（T-59）
    expect(text).toContain("we read only free/busy times");
    expect(text).toContain("We do not write plans to your Google Calendar automatically.");
    expect(text).toContain("only opens Google Calendar's own add-event screen");
    expect(text).not.toContain("We write only to a calendar");
    // 使い道と運営が読む場面は、日本語の 11. と同じくカレンダーの情報に絞る。メールアドレスは日本語の 3. と同じ使い道
    expect(text).toContain('Calendar data (free/busy times and, for earlier connections, the permission for the "ここ暇" calendar) is used');
    expect(text).toContain("Our staff read calendar data only");
    expect(text).not.toMatch(/We use this data only/);
    expect(text).toContain("We use your email address only for notification emails");
    // 解除で消えるもの・残るもの（日本語の 8. と同じ）
    expect(text).toContain(`a temporary cache expires within ${RETENTION.freeBusyCacheMinutes} minutes`);
    expect(text).toContain('The "ここ暇" calendar and the plans already written to it stay in your Google Calendar.');
    expect(text).not.toMatch(/delete the stored token and free\/busy data\./);
  });

  it("「5.」「6.」：外国の事業者は「7.」へ送り、監視は Slack の要約と Better Stack の2つの文", async () => {
    window.history.replaceState(null, "", "/privacy");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("heading", { name: "プライバシー ポリシー", level: 1 });
    const five = clause("5. 外部の事業者に任せること（委託）");
    expect(
      within(five).getByText("このサービスは、次の事業者に、必要な範囲で情報の取り扱いを任せています。外国の事業者に任せるときの扱いは「7.」のとおりです。"),
    ).toBeVisible();
    expect(screen.queryByText(/どの事業者も米国の事業者です|「5.」の事業者は米国の事業者です/)).toBeNull();
    const monitoring = within(five).getByRole("heading", { name: "監視のためのサービス", level: 3 }).closest("section") as HTMLElement;
    expect(within(monitoring).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "障害の知らせ（Slack）には、件数と監視の名前と、起きた障害（エラー）の要約を送ります。要約に利用者の情報が入らないことを確かめてから送り、入るおそれがあるときは、要約の知らせは送らず、件数と監視の名前だけにします。",
      "外からの動作の確認（Better Stack）は、このサービスの URL を開くだけです。利用者の情報は渡しません。",
    ]);
    const six = within(clause("6. 第三者への提供")).getAllByRole("listitem").map((li) => li.textContent);
    expect(six).toHaveLength(2);
    expect(six[0]).toContain("次の委託の場合は除きます。");
    expect(six[1]).toContain("外国の事業者に任せるときは、「7.」のとおり、個人情報保護法の基準に適合する体制を整えている事業者にだけ任せます。");
    expect(screen.queryByText(/外国にある第三者への提供として扱い/)).toBeNull();
  });

  it("「7.」：外国の名称・確かめ方・措置・確かめ続けること・外国の制度・連絡先", async () => {
    window.history.replaceState(null, "", "/privacy");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("heading", { name: "プライバシー ポリシー", level: 1 });
    const seven = clause("7. 外国の事業者に任せるとき");
    const sub = (name: string) => within(seven).getByRole("heading", { name, level: 3 }).closest("section") as HTMLElement;
    expect(within(seven).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
      "外国の名称",
      "体制を整えていることの確かめ方",
      "事業者がとる措置",
      "確かめ続けること",
      "外国の個人情報の保護の制度",
      "もっと詳しく知りたいとき",
    ]);
    const names = within(sub("外国の名称")).getAllByRole("listitem").map((li) => li.textContent);
    expect(names[0]).toBe("米国：Cloudflare・Google・Resend・Slack・Anthropic・ブラウザのプッシュ通知の事業者");
    expect(names.slice(1).map((t) => t?.split("：")[0])).toEqual([
      "Cloudflare での通信の処理",
      "Cloudflare での保管（データベース・ファイル・処理の待ち行列・一時的な記録・ログ）",
    ]);
    const providers = within(sub("体制を整えていることの確かめ方"))
      .getAllByRole("listitem")
      .map((li) => li.textContent?.split("：")[0]);
    expect(providers).toEqual(["Cloudflare", "Google", "Resend", "Slack", "Anthropic", "ブラウザのプッシュ通知の事業者"]);
    const how = sub("体制を整えていることの確かめ方").textContent ?? "";
    expect(how).not.toMatch(/障害の知らせ|Better Stack|Google API の利用規約|ユーザーデータに関するポリシー/);
    expect(sub("事業者がとる措置").textContent).toContain("任された目的の範囲でだけ情報を扱うこと");
    expect(sub("確かめ続けること").textContent).toContain("年に1回と、事業者が契約・条件を変えたと知ったとき");
    expect(sub("外国の個人情報の保護の制度").textContent).toContain("個人情報保護委員会の「外国における個人情報の保護に関する制度等の調査」");
    expect(within(sub("もっと詳しく知りたいとき")).getByRole("link", { name: "ops@kokohima.app" })).toHaveAttribute("href", "mailto:ops@kokohima.app");
    expect(seven.textContent).not.toMatch(/確かめています|支障は見つかっていません/);
    // 仕様書の6節の文案と全文で同じ（箇条書きは、入れ子を除いたその項目の文）
    const own = (li: HTMLElement) => {
      const c = li.cloneNode(true) as HTMLElement;
      c.querySelectorAll("ul,ol").forEach((n) => n.remove());
      return c.textContent?.trim();
    };
    const items = (name: string) => Array.from(sub(name).querySelectorAll("li")).map(own);
    expect(Array.from(seven.querySelectorAll(":scope > p")).map((p) => p.textContent)).toEqual([
      "「5.」の事業者のうち、Cloudflare・Google・Resend・Slack・Anthropic・ブラウザのプッシュ通知の事業者は、外国の事業者です。運営は、個人情報保護法の基準に適合する体制（日本の法律の定めに沿った措置を続けてとるための体制）を整えている事業者にだけ、個人データの取り扱いを任せます。本人の同意によらずに任せるため、外国にある第三者に個人データを渡すときに本人の求めに応じて知らせることになっている事項を、求めを待たずにここに書きます。",
      "監視のための障害の知らせ（Slack）と外からの動作の確認（Better Stack）は、「5.」のとおり、利用者の情報を渡さない使い方にしているので、ここには含めません（問い合わせと通報を届ける Slack は含めます）。",
    ]);
    expect(items("外国の名称")).toEqual([
      "米国：Cloudflare・Google・Resend・Slack・Anthropic・ブラウザのプッシュ通知の事業者",
      "Cloudflare での通信の処理：世界各地の拠点（データセンター）で処理します。どの国の拠点で処理されるかは、アクセスする場所などによって変わるため、前もって特定できません。",
      "Cloudflare での保管（データベース・ファイル・処理の待ち行列・一時的な記録・ログ）：保管する場所の国を指定していないため、Cloudflare が選びます。前もって特定できません。",
    ]);
    expect(sub("体制を整えていることの確かめ方").querySelector("p")?.textContent).toBe(
      "運営は、次の契約・条件に、下の「事業者がとる措置」が定められていることを確かめます。",
    );
    expect(items("体制を整えていることの確かめ方")).toEqual([
      "Cloudflare：Cloudflare のデータ処理に関する契約（DPA）",
      "Google：Google が、ログインとカレンダーの連携で預かるデータの処理について定める条件",
      "Resend：Resend のデータ処理に関する契約（DPA）",
      "Slack：Slack のデータ処理に関する契約（DPA）",
      "Anthropic：Anthropic のデータ処理に関する契約（DPA）",
      "ブラウザのプッシュ通知の事業者：それぞれの事業者が、プッシュ通知の配信について定める条件。渡すのは、その事業者が発行した宛先と、事業者が読めないように暗号化した通知の中身だけです。",
    ]);
    expect(items("事業者がとる措置")).toEqual([
      "確かめるのは、事業者が、任された目的の範囲でだけ情報を扱うこと、安全管理の措置をとること、従業者とほかの委託先を監督すること、漏えいなどがあれば運営に知らせること、ほかの人に渡さないこと、契約が終わったときに情報を消すか返すこと、などです。",
    ]);
    expect(items("確かめ続けること")).toEqual([
      "運営は、年に1回と、事業者が契約・条件を変えたと知ったときに、事業者の措置と、それに影響するおそれのある外国の制度を確かめます。",
      "措置に支障が出たときは、必要な対応をとり、続けるのが難しいときは、その事業者に任せるのをやめます。",
      "措置の実施に支障が見つかったときは、そのことと、とった対応を、ここに書きます。",
    ]);
    expect(items("外国の個人情報の保護の制度")).toEqual([
      "個人情報保護委員会の「外国における個人情報の保護に関する制度等の調査」によると、米国の概要は次のとおりです。",
      "国全体の、個人情報の保護についての包括的な法律はありません。連邦取引委員会（FTC）が、不公正・欺瞞的な行為を禁じる法律（連邦取引委員会法第5条）にもとづいて取り締まるほか、分野ごとの法律（医療・金融・子どもの情報など）と、州の法律があります。",
      "安全保障などのために、政府が事業者に情報の提供を求めることができる制度があります。",
      "詳しくは、個人情報保護委員会の調査をご覧ください。",
    ]);
    expect(items("もっと詳しく知りたいとき")).toEqual([
      "体制の整え方、事業者がとる措置、確かめる頻度と方法、外国の制度、支障の有無とその対応について、もっと詳しく知りたいときは、ops@kokohima.app に求めてください（「12.」）。遅滞なくお知らせします。",
    ]);
  });

  it("行きたいのAI提案（T-29・T-76）：「2.」の入力と記録、「3.」の目的、「5.」の Anthropic、「8.」の期間と退会", async () => {
    window.history.replaceState(null, "", "/privacy");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("heading", { name: "プライバシー ポリシー", level: 1 });
    expect(clause("2. 預かる情報").textContent).toContain(
      "行きたいのお店をAIで探すときの、ひとことと入れたエリア（AIに渡してお店を探すためだけに使います。探すときに送った内容と候補は、このサービスには残しません）",
    );
    // 1人の上限を数える値（T-48「1.」）
    expect(clause("2. 預かる情報").textContent).toContain(
      "この記録には、ログインに使った Google・LINE の識別子から元に戻せない形で作った値も入れます（退会して同じアカウントで登録し直しても、1日に探せる回数を数え直さないため）",
    );
    const purposes = Array.from(clause("3. 使う目的").querySelectorAll("ol > li")).map((li) => li.textContent);
    expect(purposes.at(-1)).toBe("行きたいのひとことから、AIでお店を探してリンクとエリアを入れるため");
    const anthropic = within(clause("5. 外部の事業者に任せること（委託）"))
      .getByRole("heading", { name: "Anthropic, PBC（米国）", level: 3 })
      .closest("section") as HTMLElement;
    expect(within(anthropic).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "任せること：AI（Claude）で、Web を検索して、行きたいのひとことに合うお店を探すこと",
      "渡すもの：「お店をつなぐ」で探すときの、行きたいのひとことと、入れたエリアだけ。見せる相手も渡しません。利用者を区別する番号・名前・メールアドレス・友達・ここ暇・カレンダーの情報は渡しません。",
    ]);
    const eight = clause("8. 保存する期間").textContent ?? "";
    expect(eight).toContain(
      `行きたいをAIで探した回数の記録（1日に探せる回数を数えるため。ログインの識別子から作った値を含みます）：その日から${RETENTION.wishSuggestionAttemptsDaysBefore + 1}日目に消します。`,
    );
    expect(eight).toContain(
      "AIで探した回数の記録は、退会したときにあなたとのつながりを切り、上の期間で消します（サービス全体の1日の回数と、同じアカウントで登録し直したときの1日の回数を数えるため、時刻・結果の種類と、ログインの識別子から元に戻せない形で作った値だけが残ります）。",
    );
  });

  it("問い合わせ（T-24）：「2.」の種類と内容、「3.」の目的とメールアドレス、「5.」の Slack、「8.」の期間と退会、「12.」の求め方", async () => {
    window.history.replaceState(null, "", "/privacy");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("heading", { name: "プライバシー ポリシー", level: 1 });
    expect(clause("2. 預かる情報").textContent).toContain(
      "問い合わせの種類と内容。送るときに、ログインに使っているメールアドレス（LINE でログインした人にはありません）と、利用者を区別する番号を一緒に運営に届けます。",
    );
    const three = clause("3. 使う目的");
    const purposes = Array.from(three.querySelectorAll("ol > li")).map((li) => li.textContent);
    expect(purposes[6]).toBe(
      "不正な利用を防ぎ、障害に気づいて直すため。ログインや設定の変更を、あとから確かめるため。問い合わせで知らせてもらった不具合を直すため。通報を受けて、危ない使い方や規約に反する使い方に対応するため",
    );
    expect(purposes[8]).toBe("問い合わせでもらったご意見をもとに、このサービスを良くするため");
    expect(three.textContent).toContain("問い合わせのときは、返信先として運営の連絡用の Slack に届けます");
    // 仕様書の6節の文案と同じ並び（Slack は Resend とプッシュ通知の事業者の間）
    expect(within(clause("5. 外部の事業者に任せること（委託）")).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
      "Cloudflare, Inc.（米国）",
      "Google LLC（米国）",
      "LINEヤフー株式会社（日本）",
      "Resend（米国の事業者。メールは東京の拠点から送ります）",
      "Slack Technologies, LLC（米国）",
      "Anthropic, PBC（米国）",
      "ブラウザのプッシュ通知の事業者（Google・Apple・Mozilla・Microsoft）",
      "監視のためのサービス",
      "リンクのプレビューを作るとき",
    ]);
    const slack = within(clause("5. 外部の事業者に任せること（委託）"))
      .getByRole("heading", { name: "Slack Technologies, LLC（米国）", level: 3 })
      .closest("section") as HTMLElement;
    expect(within(slack).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "任せること：問い合わせと通報を運営者に届けて、保管すること",
      "渡すもの：問い合わせの種類・内容・受け付けた時刻・利用者を区別する番号・返信先のメールアドレス",
      "通報で渡すもの：理由・くわしく・受け付けた時刻・通報した人と通報された人を区別する番号・ブロックもしたか。誘い・募集から通報したときは、その誘い・募集の日時・エリア・ひとこと・リンク。メールアドレスと名前は渡しません。",
    ]);
    const eight = clause("8. 保存する期間").textContent ?? "";
    expect(eight).toContain(
      `問い合わせ：運営に届けたら、このサービスのデータベースから内容を消します。うまく届かなかったものは、処理の記録として${RETENTION.processedOutboxDays}日で消えます。運営の連絡用の Slack に届いたものは、対応を終えたら消し、遅くとも Slack に届いてから${PLATFORM_RETENTION.contactSlackDays}日で消えます。`,
    );
    expect(eight).toContain("遅くとも Slack に届いてから90日で消えます");
    expect(eight).toContain("まだ運営に届いていない問い合わせと通報は、届けずに消します。");
    expect(clause("12. 開示・訂正・削除などの求め").textContent).toContain(
      "ログインしているなら、アプリの「設定 → 問い合わせ」（種類「個人情報の開示・削除の請求」）からも求められます。",
    );
  });

  // 公開の日と改定日が同じかは、デプロイの検査（apps/api/scripts/lib/effective-date.mjs の contactStartProblems）で確かめる。
  // ここで常に同じことを求めると、次の改定で改定日を変えるたびに問い合わせを閉じることになるため
  // 問い合わせを知らせた改定（2026-11-30）は終わったので、「この改定で変わるところ」の行の目印は、今の箇条書きにはない。
  // デプロイの検査は、本番の本文の目印（CONTACT_POLICY_MARKER）で「前の改定で知らせ済み」と判断する（T-24「11.」）
  it("デプロイの検査が本番の JS で探す問い合わせの目印が本文にある。前の改定の行の目印は、今の箇条書きにない（T-24「11.」）", async () => {
    expect((PRIVACY_REVISION_CHANGES ?? []).some((line) => line.includes(CONTACT_NOTICE_MARKER))).toBe(false);
    window.history.replaceState(null, "", "/privacy");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("heading", { name: "プライバシー ポリシー", level: 1 });
    expect(screen.getByRole("heading", { name: CONTACT_POLICY_MARKER, level: 3 })).toBeVisible();
  });

  it("「12.」：「7.」の情報の提供を求められる", async () => {
    window.history.replaceState(null, "", "/privacy");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("heading", { name: "プライバシー ポリシー", level: 1 });
    expect(clause("12. 開示・訂正・削除などの求め").textContent).toContain(
      "第三者への提供の停止、外国の事業者に任せることについての情報（「7.」）の提供を求められます。",
    );
  });

  it("「8.」の保存期間は RETENTION の数をそのまま出す", async () => {
    window.history.replaceState(null, "", "/privacy");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    const heading = await screen.findByRole("heading", { name: "8. 保存する期間", level: 2 });
    const text = heading.closest("section")?.textContent ?? "";
    const R = RETENTION;
    const expected = [
      `始まってから${R.availabilityMaxLengthDays + R.availabilityGraceDays}日で消します（枠は最長${R.availabilityMaxLengthDays}日なので、終わってから${R.availabilityGraceDays}〜${R.availabilityMaxLengthDays + R.availabilityGraceDays}日です）`,
      `お知らせの日ごとの数（1日に送る通知の上限を数えるため）：その日から${R.notificationDailyCountsDaysBefore + 1}日目に消します`,
      `使うプレビューがなくなってから${R.linkPreviewImageGraceHours}時間で消します`,
      `その日から${R.recurrenceExceptionDaysBefore + 1}日目に消します`,
      `が終わってから${R.invitationsDays}日で消します`,
      `作ってから${R.notificationsDays}日で消します`,
      `期限から${R.inviteLinksDays}日で消します`,
      `使えなくなってから${R.deadSessionsDays}日で消します`,
      `${R.dormantAfterDays}日アプリを開かなかったとき`,
      `${R.freeBusyCacheMinutes}分で消えます`,
      `取ってから${R.linkPreviewsDays}日を過ぎたら消します`,
      `処理してから${R.processedOutboxDays}日で消します`,
      `作ってから${R.staleNotificationOutboxDays}日で消します`,
      `${PLATFORM_RETENTION.deadLetterQueueDays}日で消えます`,
      `${R.idempotencyKeysHours}時間で消します`,
      `監査の記録：起きてから${R.auditEventsDays}日で消します`,
      `ログ：${PLATFORM_RETENTION.workersLogsDays}日で消えます`,
      `最大${PLATFORM_RETENTION.databaseRestoreDays}日は復元のための記録に残ります`,
    ];
    for (const e of expected) expect(text).toContain(e);
    // 今の値（T-17 の表）で読める文になっている
    expect(text).toContain("ここ暇の枠：始まってから2日で消します（枠は最長1日なので、終わってから1〜2日です）");
    expect(text).toContain("その日から4日目に消します");
    expect(text).toContain("なくなってから1時間で消します");
  });
});

describe("リンクの置き場所", () => {
  it("ログインの画面：同意の1行と2つのリンク。チェックボックスはない", async () => {
    window.history.replaceState(null, "", "/login");
    const { calls } = mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    const line = await screen.findByText((_, el) => el?.tagName === "P" && el.textContent === CONSENT);
    expect(within(line).getByRole("link", { name: "利用規約" })).toHaveAttribute("href", "/terms");
    expect(within(line).getByRole("link", { name: "プライバシー ポリシー" })).toHaveAttribute("href", "/privacy");
    expect(screen.queryByRole("checkbox")).toBeNull();
    // 同意の記録を送らない：ログインの画面の通信は refresh だけ
    await new Promise((r) => setTimeout(r, 20));
    expect(calls.map((c) => c.url)).toEqual(["/api/v1/auth/refresh"]);
  });

  it("利用規約：第6条・第12条の連絡先と、第2条の年齢・保護者の同意", async () => {
    window.history.replaceState(null, "", "/terms");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    const article = (name: string) => screen.getByRole("heading", { name, level: 2 }).closest("section") as HTMLElement;
    await screen.findByRole("heading", { name: "利用規約", level: 1 });
    for (const name of ["第6条（してはいけないこと）", "第12条（連絡）"]) {
      expect(within(article(name)).getByRole("link", { name: "ops@kokohima.app" })).toHaveAttribute("href", "mailto:ops@kokohima.app");
    }
    expect(within(article("第2条（使える人）")).getByText("このサービスは、13歳以上の人が使えます。")).toBeVisible();
    expect(within(article("第2条（使える人）")).getByText("18歳未満の人は、保護者の同意を得てから使ってください。")).toBeVisible();
  });

  it("利用規約：第5条3に、リンクのプレビューの画像の削除の求めと連絡先。第5条4に、アイコンの画像の削除の求め（T-27）", async () => {
    window.history.replaceState(null, "", "/terms");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("heading", { name: "利用規約", level: 1 });
    const items = within(clause("第5条（あなたが入力する内容）")).getAllByRole("listitem");
    expect(items).toHaveLength(4);
    const third = items[2] as HTMLElement;
    expect(third.textContent).toBe(
      "誘い・募集に付けたリンクのプレビューの画像は、運営がリンク先のページから写して、相手に配ります。写した画像の権利を持つ人などが削除を求めるときは、ops@kokohima.app に知らせてください。内容を確かめ、必要と判断したときは、その画像を配るのをやめて消します。消したあとも、すでに表示した端末には、しばらく残ることがあります。",
    );
    expect(within(third).getByRole("link", { name: "ops@kokohima.app" })).toHaveAttribute("href", "mailto:ops@kokohima.app");
    const fourth = items[3] as HTMLElement;
    expect(fourth.textContent).toContain("アイコンの画像に写っている人や、画像の権利を持つ人などが削除を求めるときは、ops@kokohima.app に知らせてください。");
    expect(within(fourth).getByRole("link", { name: "ops@kokohima.app" })).toHaveAttribute("href", "mailto:ops@kokohima.app");
  });

  it("プライバシー ポリシー：アイコンの画像を預かる情報・見える相手・保存する期間に書く（T-27）", async () => {
    window.history.replaceState(null, "", "/privacy");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("heading", { name: "プライバシー ポリシー", level: 1 });
    expect(clause("2. 預かる情報").textContent).toContain("位置情報などの画像に付いた情報は保存しません");
    expect(clause("2. 預かる情報").textContent).not.toContain("アイコンの画像は持ちません");
    expect(clause("4. ほかの利用者に見えるもの").textContent).toContain("リンクを発行した人の表示名とアイコンの画像が見えます");
    expect(clause("8. 保存する期間").textContent).toContain(`アイコンの画像：変えた・外した・退会したときから${RETENTION.avatarImageGraceHours}時間で消します`);
    // 1日に変えられる回数の記録（T-48「3.」）
    expect(clause("2. 預かる情報").textContent).toContain("アイコンを変えた回数の記録（1日に変えられる回数を数えるため。画像は持ちません）");
    expect(clause("8. 保存する期間").textContent).toContain(
      `アイコンを変えた回数の記録（1日に変えられる回数を数えるため）：その日から${RETENTION.dailyCountsDaysBefore + 1}日目に消します。`,
    );
    // 退会の後始末のカレンダーをやり直す上限（T-16 決定事項12）
    expect(document.body.textContent).toContain(`うまくいかなかったときは、退会から${RETENTION.withdrawalCalendarRetryHours}時間までやり直します`);
  });

  it("プライバシー ポリシー：友達には時刻の範囲と時間帯の名前が見えると書く（T-41 決めたこと9）", async () => {
    window.history.replaceState(null, "", "/privacy");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("heading", { name: "プライバシー ポリシー", level: 1 });
    const fourth = clause("4. ほかの利用者に見えるもの").textContent;
    expect(fourth).toContain("「ここ暇」（時刻の範囲と、「夜」「4限のあと」などの時間帯の名前）が見えます");
    expect(fourth).not.toContain("時刻の範囲だけ");
  });

  it("招待リンクの受け口：lookup が終わってからリンクを出し、開いて戻っても招待を続けられる", async () => {
    window.history.replaceState(null, "", "/invite#t=secret-invite-token");
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const { calls } = mockFetch({
      "/api/v1/auth/refresh": json({}, 401),
      "/api/v1/invite-links/lookup": async () => {
        await gate;
        return lookupOk();
      },
    });
    renderApp();
    expect(await screen.findByRole("status", { name: "読み込み中" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "プライバシー ポリシー" })).toBeNull();
    release();
    expect(await screen.findByText("あきさんから、ここ暇の友達の招待が届いています。")).toBeVisible();
    await userEvent.click(screen.getByRole("link", { name: "プライバシー ポリシー" }));
    expect(await screen.findByRole("heading", { name: "プライバシー ポリシー", level: 1 })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "戻る" }));
    expect(await screen.findByText("あきさんから、ここ暇の友達の招待が届いています。")).toBeVisible();
    expect(window.location.pathname).toBe("/invite");
    // 戻ったあとは、トークンを送らず招待 Cookie で lookup し直す
    const lookups = calls.filter((c) => c.url === "/api/v1/invite-links/lookup");
    expect(lookups.map((c) => JSON.parse(String(c.init.body)))).toEqual([{ token: "secret-invite-token" }, {}]);
  });

  it("招待リンクの受け口：ログインしていれば、同意の1行でなくリンクだけ", async () => {
    window.history.replaceState(null, "", "/invite");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/invite-links/lookup": lookupOk,
      "/api/v1/me": json({ id: "6f1c1f9e-6c2a-4c55-9b7e-2d1f0b0c4a11", displayName: "ゆう", avatarUrl: null }),
    });
    renderApp();
    expect(await screen.findByRole("button", { name: "友達になる" })).toBeVisible();
    expect(screen.getByRole("link", { name: "利用規約" })).toHaveAttribute("href", "/terms");
    expect(screen.queryByText(/同意したことになります/)).toBeNull();
  });

  it.each([
    ["使えないリンク（404）", json({ type: "about:blank", title: "x", status: 404, code: "not_found", requestId: "r" }, 404), "このリンクは使えません"],
    ["混み合っている（429）", json({ type: "about:blank", title: "x", status: 429, code: "rate_limited", requestId: "r" }, 429), "混み合っています"],
    ["通信できない", (() => Promise.reject(new TypeError("Failed to fetch"))) as Route, "通信できませんでした"],
  ])("招待リンクの受け口：%s のときは、未ログインでも同意の1行でなくリンクだけ", async (_, lookup, text) => {
    window.history.replaceState(null, "", "/invite#t=secret-invite-token");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401), "/api/v1/invite-links/lookup": lookup });
    renderApp();
    expect(await screen.findByText(new RegExp(text))).toBeVisible();
    expect(screen.getByRole("link", { name: "利用規約" })).toHaveAttribute("href", "/terms");
    expect(screen.getByRole("link", { name: "プライバシー ポリシー" })).toHaveAttribute("href", "/privacy");
    expect(screen.queryByText(/同意したことになります/)).toBeNull();
  });

  it("招待リンクの受け口：使えるリンクで未ログインなら、「私もひま」を押したあとに、ログインのボタンと同意の1行（T-80・T-123）", async () => {
    window.history.replaceState(null, "", "/invite#t=secret-invite-token");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401), "/api/v1/invite-links/lookup": lookupOk });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "私もひま" }));
    expect(await screen.findByRole("link", { name: "Googleでログイン" })).toBeVisible();
    expect(screen.getByText((_, el) => el?.tagName === "P" && el.textContent === CONSENT)).toBeVisible();
  });

  it("設定：「このアプリについて」に2つの行", async () => {
    window.history.replaceState(null, "", "/settings");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/me": json(me),
      "/api/v1/calendar/connections": json({ google: { status: "none", connectedAt: null } }),
    });
    renderApp();
    const section = (await screen.findByRole("heading", { name: "このアプリについて", level: 2 })).closest("section");
    expect(section).not.toBeNull();
    expect(within(section as HTMLElement).getByRole("link", { name: /プライバシー ポリシー/ })).toHaveAttribute("href", "/privacy");
    expect(within(section as HTMLElement).getByRole("link", { name: /利用規約/ })).toHaveAttribute("href", "/terms");
  });
});

// 誘いのリンク（docs/specs/T-37-invite-from-invitation.md「プライバシー ポリシー」）
describe("誘いのリンクの本文（T-37）", () => {
  it("プライバシー ポリシー：2.・4.・8.・9.・10. と退会。日数は retention.ts から", async () => {
    window.history.replaceState(null, "", "/privacy");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("heading", { name: "プライバシー ポリシー", level: 1 });
    expect(clause("2. 預かる情報").textContent).toContain(
      "誘いのリンク（日時・エリア・ひとこと・リンク。リンクの鍵は、元に戻せない形でだけ保存します）",
    );
    const four = clause("4. ほかの利用者に見えるもの").textContent ?? "";
    expect(four).toContain(
      "友達になるのは、招待リンクを開いて「友達になる」を押したときと、グループのリンクでグループに入ったときと、誘いのリンクで返事をしたときだけです。",
    );
    expect(four).toContain("（アイコンの画像は、友達どうしと、招待リンク・グループのリンク・誘いのリンクを開いた人と、同じグループに入っている人にだけ見えます）");
    expect(four).toContain("どちらの招待リンク・グループのリンク・誘いのリンクからも友達になれません。");
    expect(four).toContain("誘いのリンクをログインせずに開くと、送った人の表示名とアイコンの画像と日時が見えます）");
    expect(four).toContain(
      "誘いのリンクを開いた人には、ログインしていなくても、送った人の表示名とアイコンの画像と日時が見えます。ログインすると、エリア・ひとこと・リンクも見えます。",
    );
    expect(four).toContain(
      "誘いのリンクで返事をすると、どの返事でも、送った人と友達になります。リンクは最初に返事した1人だけが使えます。開いたことは送った人に知らせません。",
    );
    const eight = clause("8. 保存する期間").textContent ?? "";
    expect(eight).toContain(
      `誘いのリンク：返事が来た・無効にしたら、中身をすぐ消します。返事が来た・無効にした・期限が過ぎたリンクは、作ってから${RETENTION.linkInvitesHours}時間を過ぎたら記録ごと消します（返事を待つのは長くて${RETENTION.linkInviteMaxDays}日）。返事でできた誘いは、ほかの誘いと同じです。`,
    );
    expect(eight).toContain("送った誘いのリンク");
    expect(clause("9. 安全のための取り組み").textContent).toContain("ログイン・招待リンク・グループのリンク・誘いのリンクの鍵は元に戻せない形で保存します。");
    expect(clause("10. Cookie と、端末に置くもの").textContent).toContain(
      "招待リンク・グループのリンク・誘いのリンクを開いたあと、ログインをはさんでも続けるための Cookie（1時間）",
    );
    // 暇つぶしガチャの直近の番号（docs/specs/T-86-gacha-spin.md 決めたこと10）
    expect(clause("10. Cookie と、端末に置くもの").textContent).toContain(
      "暇つぶしガチャで同じ結果が続けて出ないように、直近に出た結果の番号（5件まで）を、そのタブを閉じるまでブラウザのストレージに置きます。運営には送りません。",
    );
    // 暇つぶしガチャの図鑑（docs/specs/T-90-gacha-v3.md「2.」）。予告なし（T-19 決めたこと17）で、改定日はデプロイする日
    expect(clause("10. Cookie と、端末に置くもの").textContent).toContain(
      "暇つぶしガチャの図鑑のために、自分で引いた結果の番号を、ブラウザのストレージに置きます（ブラウザのデータを消すまで残ります）。運営には送りません。",
    );
    // 改定日・予告の行は、最後に改定したPR（今は T-77 の7日前の予告）が決める。日付の関係は T-77 のテストで確かめる
  });
});

// ブロックと通報（docs/specs/T-33-block-report.md「振る舞い 7.」）
describe("ブロックと通報の本文", () => {
  it("プライバシー ポリシー：「2.」の預かる情報、「4.」の見え方、「8.」の期間と退会。日数は retention.ts から", async () => {
    window.history.replaceState(null, "", "/privacy");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("heading", { name: "プライバシー ポリシー", level: 1 });
    const two = clause("2. 預かる情報").textContent ?? "";
    expect(two).toContain("ブロックした相手と、ブロックした時刻");
    expect(two).toContain("通報の理由と、くわしく（書いたときだけ）、通報した相手。");
    expect(clause("4. ほかの利用者に見えるもの").textContent).toContain("ブロックや通報をしたことは、相手に知らせません。");
    const eight = clause("8. 保存する期間").textContent ?? "";
    expect(eight).toContain("ブロック：ブロックをやめたとき、どちらかが退会したときに消します（期限はありません）。");
    expect(eight).toContain(`遅くとも Slack に届いてから${PLATFORM_RETENTION.contactSlackDays}日で消えます。`);
    expect(eight).toContain("あなたについての通報は、通報した人のものなので");
  });

  it("利用規約：第6条に事実でない通報、第7条に通報を受けたときの扱い", async () => {
    window.history.replaceState(null, "", "/terms");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("heading", { name: "利用規約", level: 1 });
    expect(clause("第6条（してはいけないこと）").textContent).toContain("事実でない通報をくり返すこと");
    expect(clause("第7条（利用の停止）").textContent).toContain("通報を受けたときは、運営が内容を確かめ");
  });
});

describe("グループの本文（T-38・T-68）", () => {
  it("プライバシー ポリシー：「2.」の預かる情報、「4.」の見え方、「8.」の期間と退会、「9.」の鍵、「10.」の Cookie。日数は retention.ts から", async () => {
    window.history.replaceState(null, "", "/privacy");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("heading", { name: "プライバシー ポリシー", level: 1 });
    expect(clause("2. 預かる情報").textContent).toContain(
      "友達の関係と、発行した招待リンク・グループのリンク（グループの名前、入っている人、グループでできた友達の組、グループの中で友達を解除・ブロックした組（どちらがしたかは記録しません）。リンクの鍵は、元に戻せない形でだけ保存します）",
    );
    const four = clause("4. ほかの利用者に見えるもの").textContent ?? "";
    expect(four).toContain("友達になるのは、招待リンクを開いて「友達になる」を押したときと、グループのリンクでグループに入ったときと、誘いのリンクで返事をしたときだけです。");
    expect(four).toContain(
      "グループのリンクを開いた人には、ログインしていなくても、グループの名前と、グループを作った人とグループに入っている人（「このグループの人と友達になる」を選んだ人）の表示名とアイコンの画像が見えます。",
    );
    expect(four).toContain(
      "グループに入っている人には、グループの画面で、グループを作った人と、「このグループの人と友達になる」を選んで入っている人の表示名とアイコンの画像が見えます（友達でなくても見えます）。ここ暇と行きたいは、今までどおり友達にだけ見えます。",
    );
    expect(four).toContain(`グループを作った人には、入っている人全員と、抜けてから${RETENTION.ringLeftMembersDays}日までの人の表示名とアイコンの画像が見えます。`);
    expect(four).toContain(
      "選ばなかったこと・グループから抜けたこと・外したこと・グループの名前を変えたこと・グループをなくしたことは、相手に知らせません。グループを作った人が人をグループから外すと、そのグループでできたその人との友達もなくなります。",
    );
    expect(four).toContain("（アイコンの画像は、友達どうしと、招待リンク・グループのリンク・誘いのリンクを開いた人と、同じグループに入っている人にだけ見えます）");
    expect(four).toContain("どちらの招待リンク・グループのリンク・誘いのリンクからも友達になれません");
    expect(four).toContain("グループのリンクをログインせずに開くと、グループの名前とグループの人の表示名とアイコンの画像が見えます");
    expect(four).not.toContain("輪");
    const eight = clause("8. 保存する期間").textContent ?? "";
    expect(eight).toContain(
      `グループ：作った人がなくすか退会するまで残します。作った人のほかに誰も入っていないグループは、リンクの期限から${RETENTION.ringsDays}日で消します。グループから抜けた人の記録は、抜けてから${RETENTION.ringLeftMembersDays}日で消します。グループがなくなっても、グループでできた友達は残ります。グループから外された人の記録と、グループの中で友達を解除・ブロックした組の記録は、グループがなくなるまで残します（入り直しを防ぐため）。`,
    );
    expect(eight).toContain("友達・作ったグループと、入っているグループ・ブロック");
    expect(eight).toContain("グループの作成と新しいリンクの記録：作ってから24時間で消します（作る回数を数えるためだけに使います）。");
    expect(clause("9. 安全のための取り組み").textContent).toContain("ログイン・招待リンク・グループのリンク・誘いのリンクの鍵は元に戻せない形で保存します。");
    expect(clause("10. Cookie と、端末に置くもの").textContent).toContain("招待リンク・グループのリンク・誘いのリンクを開いたあと、ログインをはさんでも続けるための Cookie（1時間）");
  });
});

// 監査ログ（docs/specs/T-63-audit-log.md「7.」）
describe("監査の記録の本文（T-63）", () => {
  it("プライバシー ポリシー：「2.」の中身、「3.」の目的、「8.」の期間と退会、「12.」の求め。日数は retention.ts から", async () => {
    window.history.replaceState(null, "", "/privacy");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("heading", { name: "プライバシー ポリシー", level: 1 });
    const generated = within(clause("2. 預かる情報"))
      .getAllByRole("listitem")
      .map((li) => li.textContent?.replace(/\s+/g, " "));
    expect(generated).toContain(
      "監査の記録：ログイン・ログアウト、カレンダーの連携と解除、「見せる／見せない」の変更、退会をした時刻と、その種類です。あとから確かめるためのもので、利用者を区別する番号（「見せる／見せない」では相手の番号も）が入ります。メールアドレス・名前・IP アドレス・ブラウザの情報・トークンは入れません。",
    );
    const purposes = Array.from(clause("3. 使う目的").querySelectorAll("ol > li")).map((li) => li.textContent?.trim());
    expect(purposes[6]).toBe(
      "不正な利用を防ぎ、障害に気づいて直すため。ログインや設定の変更を、あとから確かめるため。問い合わせで知らせてもらった不具合を直すため。通報を受けて、危ない使い方や規約に反する使い方に対応するため",
    );
    const eight = clause("8. 保存する期間");
    const items = within(eight).getAllByRole("listitem").map((li) => li.textContent?.replace(/\s+/g, " ").trim());
    expect(items).toContain(`監査の記録：起きてから${RETENTION.auditEventsDays}日で消します。途中で書き換えたり消したりはしません。`);
    // 「ログ」の行の前に置く
    expect(items.indexOf(`監査の記録：起きてから${RETENTION.auditEventsDays}日で消します。途中で書き換えたり消したりはしません。`)).toBe(
      items.indexOf(`ログ：${PLATFORM_RETENTION.workersLogsDays}日で消えます。`) - 1,
    );
    const withdrawal = within(eight).getByRole("heading", { name: "退会したとき", level: 3 }).closest("section") as HTMLElement;
    expect(withdrawal.textContent?.replace(/\s+/g, " ")).toContain(
      `監査の記録は、退会しても消さず、上の期間（起きてから${RETENTION.auditEventsDays}日）で消えます（乗っ取りなどを、あとから確かめられるようにするため）。`,
    );
    expect(clause("12. 開示・訂正・削除などの求め").textContent).toContain(
      `監査の記録は、退会しても、消去を求められても、起きてから${RETENTION.auditEventsDays}日は残し、そのあとに消えます。`,
    );
    expect(RETENTION.auditEventsDays).toBe(30);
  });
});

describe("紹介のページの流入元と登録した数の本文（T-83）", () => {
  it("プライバシー ポリシー：「2.」に日ごとの数だけを集めることを足し、「3.」は外のアクセス解析のツールを使わない。「8.」の期間は retention.ts から", async () => {
    window.history.replaceState(null, "", "/privacy");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("heading", { name: "プライバシー ポリシー", level: 1 });
    const generated = within(clause("2. 預かる情報"))
      .getAllByRole("listitem")
      .map((li) => li.textContent?.replace(/\s+/g, " ").trim());
    expect(generated).toContain(
      "紹介のページと暇つぶしガチャを開いた回数（来た元の種類ごと・日ごとの数だけ。決めた種類にないサイトから来たときは、そのサイトのドメインも）と、登録した人の数（招待リンク・グループのリンク・誘いのリンクから来たかどうかで分けた、日ごとの数だけ）。ログインの画面を開いた回数と、ログインを始めた・終えた回数（紹介のページのどのリンクから来たか・ログインの方法・アプリ内ブラウザの種類・結果ごとの、日ごとの数だけ）。招待のリンクを作った回数と、招待のリンクを開いた回数（リンクの種類・アプリ内ブラウザの種類ごとの、日ごとの数だけ）。これらの数には、誰が開いたか・誰が登録したかが分かる情報は入れません。",
    );
    const purposes = clause("3. 使う目的").textContent ?? "";
    expect(purposes).toContain("このサービスは、広告を出しません。預かった情報を売りません。外のアクセス解析のツールは使いません。");
    expect(purposes).not.toContain("アクセス解析のツールも使いません");
    const purposeItems = Array.from(clause("3. 使う目的").querySelectorAll("ol > li")).map((li) => li.textContent?.trim());
    // T-92 で「登録した人が友達とつながれているか」を足した
    expect(purposeItems).toContain("どこから来た人が多いか、登録した人が友達とつながれているかを数で知り、紹介のしかたと使い始めの画面を良くするため");
    // AI の提案の目的は最後のまま
    expect(purposeItems.at(-1)).toBe("行きたいのひとことから、AIでお店を探してリンクとエリアを入れるため");
    const items = within(clause("8. 保存する期間"))
      .getAllByRole("listitem")
      .map((li) => li.textContent?.replace(/\s+/g, " ").trim());
    expect(items).toContain(
      `紹介のページと暇つぶしガチャを開いた回数、ログインの画面を開いた回数とログインを始めた・終えた回数、招待のリンクを作った・開いた回数、登録した人の数（日ごとの数だけ）：その日から${RETENTION.landingCountsDays}日を過ぎたら消します。`,
    );
    expect(RETENTION.landingCountsDays).toBe(400);
    // 「10.」：新しい Cookie は使わず、招待・グループの Cookie があるかだけを見る
    const ten = clause("10. Cookie と、端末に置くもの").textContent?.replace(/\s+/g, " ") ?? "";
    expect(ten).toContain(
      "招待リンク・グループのリンク・誘いのリンクを開いたあと、ログインをはさんでも続けるための Cookie（1時間）。登録した人の数を、招待リンク・グループのリンク・誘いのリンクから来たかどうかで分けて数えるときと、登録したときの来た元を friend にするときにも、この Cookie があるかだけを見ます（値は残しません）。",
    );
    expect(ten).toContain("追跡・広告・アクセス解析の Cookie は使いません。");
  });
});

describe("登録までの間の数の本文（T-85）", () => {
  it("プライバシー ポリシー：「2.」の T-83 の行に、ログインの画面を開いた回数と、ログインを始めた・終えた回数を足す", async () => {
    window.history.replaceState(null, "", "/privacy");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("heading", { name: "プライバシー ポリシー", level: 1 });
    const generated = within(clause("2. 預かる情報"))
      .getAllByRole("listitem")
      .map((li) => li.textContent?.replace(/\s+/g, " ").trim());
    const row = generated.find((t) => t?.startsWith("紹介のページと暇つぶしガチャを開いた回数"));
    expect(row).toContain(
      "登録した人の数（招待リンク・グループのリンク・誘いのリンクから来たかどうかで分けた、日ごとの数だけ）。ログインの画面を開いた回数と、ログインを始めた・終えた回数（紹介のページのどのリンクから来たか・ログインの方法・アプリ内ブラウザの種類・結果ごとの、日ごとの数だけ）。招待のリンクを作った回数と、招待のリンクを開いた回数（リンクの種類・アプリ内ブラウザの種類ごとの、日ごとの数だけ）。これらの数には、誰が開いたか",
    );
    // 改定日・予告の行は、最後に改定したPR（今は T-77 の7日前の予告）が決める。日付の関係は T-77 のテストで確かめる
  });
});

describe("グループの中の解除の記録の本文（T-89・T-68）", () => {
  it("プライバシー ポリシー：「2.」に解除・ブロックした組（どちらがしたかは記録しない）、「4.」に入り直しても友達にならないこと、「8.」にグループがなくなるまで残すことを足す。11.の英語の段落は変えない。改定日はデプロイする日", async () => {
    window.history.replaceState(null, "", "/privacy");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("heading", { name: "プライバシー ポリシー", level: 1 });
    expect(clause("2. 預かる情報").textContent).toContain("グループでできた友達の組、グループの中で友達を解除・ブロックした組（どちらがしたかは記録しません）。");
    expect(clause("4. ほかの利用者に見えるもの").textContent).toContain(
      "そのグループでできたその人との友達もなくなります。グループの中で友達を解除・ブロックした相手とは、同じグループに入り直しても友達になりません。",
    );
    // 「8.」はグループがなくなるまで残す（T-68 でグループが続くようになったため。退会で消えるのは今の文に含まれる）
    expect(clause("8. 保存する期間").textContent).toContain(
      "グループから外された人の記録と、グループの中で友達を解除・ブロックした組の記録は、グループがなくなるまで残します（入り直しを防ぐため）。",
    );
    // 11.の英語の段落は Google から受け取った情報だけの要約なので、グループのことは書かない
    expect(clause("11. Google から受け取った情報の扱い").textContent).not.toMatch(/輪|グループ|\bring\b|\bgroup\b|unfriend/i);
    // 改定日・予告の行は、最後に改定したPR（今は T-77 の7日前の予告）が決める。日付の関係は T-77 のテストで確かめる
  });
});

describe("LINE ログインの本文（T-32）", () => {
  it("プライバシー ポリシー：LINE から受け取るのは識別子だけ。LINEヤフーへの委託（日本）と、メールのない人の扱いを書く", async () => {
    window.history.replaceState(null, "", "/privacy");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("heading", { name: "プライバシー ポリシー", level: 1 });
    const two = clause("2. 預かる情報").textContent ?? "";
    expect(two).toContain("LINE でログインした人：LINE の識別子（LINE がこのサービスに対して発行する番号）だけ。メールアドレスは受け取りません。");
    expect(two).toContain("LINE の友だちやトークも受け取りません。");
    const five = clause("5. 外部の事業者に任せること（委託）");
    expect(within(five).getByRole("heading", { name: "LINEヤフー株式会社（日本）", level: 3 })).toBeVisible();
    // 日本の事業者なので「7.」の外国の名称には入れない
    expect(clause("7. 外国の事業者に任せるとき").textContent).not.toContain("LINE");
    expect(clause("3. 使う目的").textContent).toContain("メールアドレスがない人には、お知らせ一覧にだけ出します");
    expect(clause("8. 保存する期間").textContent).toContain("Google と LINE の識別子");
    expect(clause("12. 開示・訂正・削除などの求め").textContent).toContain("求めの内容に書いたメールアドレスにお送りします");
  });

  it("利用規約：Google か LINE でログインし、別のアカウントになる", async () => {
    window.history.replaceState(null, "", "/terms");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("heading", { name: "利用規約", level: 1 });
    expect(clause("第3条（アカウント）").textContent).toContain("Google と LINE でログインすると別のアカウントになり、あとから1つにまとめられません。");
  });
});

// 利用規約の第11条・第13条、ポリシーの要点・14.の改定（docs/specs/T-77-legal-revision.md「テスト計画」）
describe("変更の知らせ方・管轄裁判所・要点の本文（T-77）", () => {
  const DATE_MARKERS = ["制定日：", "改定日（効力が生じる日）：", "公表日："];
  const items = (section: HTMLElement) => within(section).getAllByRole("listitem").map((li) => li.textContent);

  it("利用規約の第11条：4つの項目。2は7日前までにこのページで、3は一般に公開するまでの扱い、4は使うと同意", async () => {
    window.history.replaceState(null, "", "/terms");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("heading", { name: "利用規約", level: 1 });
    const eleven = items(clause("第11条（この規約の変更）"));
    expect(eleven).toHaveLength(4);
    expect(eleven[0]).toBe("運営は、法令やサービスの変更に合わせて、この規約を変えることがあります。");
    expect(eleven[1]).toBe(
      "変えるときは、変えた内容と効力が生じる日を、効力が生じる日の7日前までに、このページで知らせます。大事な変更（あなたに不利になる変更や、預かる情報・使う目的が増える変更）は、アプリの画面でも（メールアドレスを登録している人には、メールでも）お知らせします。",
    );
    expect(eleven[2]).toBe(
      "このサービスを一般に公開するまでは、2にかかわらず、このページで知らせた日から効力が生じます。このときは、使っている人全員に、アプリの画面か、メールや LINE などで直接知らせます。ただし、あなたに不利になる変更は、2のとおり前もって知らせます。",
    );
    expect(eleven[3]).toBe("効力が生じた日のあとにこのサービスを使うと、変えた規約に同意したことになります。");
  });

  it("利用規約の第13条2：訴えを起こすときの運営者の住所地を管轄する裁判所を、専属の合意の管轄裁判所にする。地名は書かない", async () => {
    window.history.replaceState(null, "", "/terms");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("heading", { name: "利用規約", level: 1 });
    const thirteen = items(clause("第13条（準拠法と裁判所）"));
    expect(thirteen).toEqual([
      "この規約は、日本の法律に従います。",
      "この規約やこのサービスについてのもめごとは、日本の裁判所で解決します。第一審は、訴えの額に応じて、訴えを起こすときの運営者の住所地を管轄する地方裁判所か簡易裁判所を、専属の合意の管轄裁判所とします。",
    ]);
    expect(thirteen[1]).not.toMatch(/[都道府県市]/);
  });

  it("プライバシー ポリシーの要点：前書きと「1.」の間に番号のない見出しが1つ、5つの項目。誘い・募集の日数は RETENTION から", async () => {
    window.history.replaceState(null, "", "/privacy");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("heading", { name: "プライバシー ポリシー", level: 1 });
    expect(screen.getAllByRole("heading", { name: SUMMARY })).toHaveLength(1);
    const summary = clause(SUMMARY);
    const preface = screen.getByText(/^ここ暇 運営（以下「運営」）は、Web アプリ「ここ暇」/);
    expect(preface.nextElementSibling).toBe(summary);
    expect(summary.nextElementSibling).toBe(clause("1. 運営者と連絡先"));
    expect(items(summary)).toEqual([
      "カレンダーからは、空き／埋まりの時刻だけを受け取ります。予定のタイトル・場所・参加者は、取得も保存もしません（「2.」）。",
      "「見せない」にした友達には、暇がないときと同じに見えます。ブロック・通報は、相手に知らせません（「4.」）。",
      "広告を出さず、預かった情報を売らず、外のアクセス解析のツールは使いません（「3.」）。",
      `誘い・募集は、予定が終わってから${RETENTION.invitationsDays}日で消えます。退会すると、名前・友達・ここ暇などをすぐに消します（相手のために残るものは「8.」）。`,
      "くわしくは下の本文のとおりで、本文が優先します。",
    ]);
    // 「8.」の誘い・募集の日数と同じ数
    const days = (text: string, pattern: RegExp) => Number(pattern.exec(text)?.[1]);
    expect(days(items(summary)[3] ?? "", /終わってから(\d+)日で消えます/)).toBe(RETENTION.invitationsDays);
    expect(days(clause("8. 保存する期間").textContent ?? "", /終わってから\s*(\d+)日で消します/)).toBe(RETENTION.invitationsDays);
  });

  it("プライバシー ポリシーの14.：4つの項目。2つめは7日前までにこのページで、3つめは利用規約の第11条3のとおり", async () => {
    window.history.replaceState(null, "", "/privacy");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("heading", { name: "プライバシー ポリシー", level: 1 });
    expect(items(clause("14. このポリシーの変更"))).toEqual([
      "法令やサービスの変更に合わせて、このポリシーを変えることがあります。",
      "変えるときは、効力が生じる日の7日前までに、このページで知らせます。大事な変更（預かる情報・使う目的・任せる事業者が増える変更など）は、アプリの画面でも（メールアドレスを登録している人には、メールでも）お知らせします。",
      "このサービスを一般に公開するまでは、利用規約の第11条3のとおりです。",
      "変えたときは、このページの制定日の下に改定日を書きます（2回めからは、改定日を書き換えます）。",
    ]);
  });

  it("要点と「この改定で変わるところ」の文に、制定日・改定日・公表日の目印を入れない（ビルドの検査の数がずれないように）", async () => {
    window.history.replaceState(null, "", "/privacy");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("heading", { name: "プライバシー ポリシー", level: 1 });
    const texts = [clause(SUMMARY).textContent ?? "", ...(PRIVACY_REVISION_CHANGES ?? []), ...(TERMS_REVISION_CHANGES ?? [])];
    for (const text of texts) {
      for (const marker of DATE_MARKERS) expect(text).not.toContain(marker);
    }
  });

  // T-77 の予告の間（公表日 2026-12-05・改定日 2026-12-12）は終わった。そのあとの改定（T-125・T-128）は予告なし（T-19 決めたこと17）
  it("T-77 の予告は終わり、T-128 の改定日は2027年1月2日。予告の行はない", () => {
    const parse = (line: string | null, pattern: RegExp) => {
      const m = pattern.exec(line ?? "");
      expect(m).not.toBeNull();
      const [year, month, day] = (m ?? []).slice(1).map(Number) as [number, number, number];
      const date = new Date(Date.UTC(year, month - 1, day));
      expect([date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()]).toEqual([year, month, day]);
      return date.getTime();
    };
    const revision = parse(REVISION_DATE_LINE, /^改定日（効力が生じる日）：(\d{4})年(\d{1,2})月(\d{1,2})日$/);
    expect(revision).toBe(Date.UTC(2027, 0, 2));
    expect(REVISION_NOTICE_LINE).toBeNull();
  });
});

// 登録の来た元と、初めて友達ができた日時（docs/specs/T-92-signup-src-first-friend.md 決めたこと8。Issue #346）。
// ガチャ・ログインの画面・招待リンクの入口と、Cookie の7日は docs/specs/T-125-signup-src-fix.md 決めたこと7（Issue #430）
describe("登録の来た元と初めて友達ができた日時の本文（T-92・T-125）", () => {
  it("「2.」に預かる情報、「3.」に目的、退会で消すこと、「10.」に Cookie（7日）", async () => {
    window.history.replaceState(null, "", "/privacy");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    await screen.findByRole("heading", { name: "プライバシー ポリシー", level: 1 });
    const two = clause("2. 預かる情報").textContent ?? "";
    expect(two).toContain(
      "登録したときの来た元（紹介のページ・暇つぶしガチャ・ログインの画面のリンクに付いた、決めた種類の名前だけ。例：instagram。リンクに付いていないときは、来たサイトの種類を決めた種類の名前だけに直して記録することがあります。来たサイトのアドレスやドメインは記録しません。どちらもなく、招待リンク・グループのリンク・誘いのリンクから登録したときは friend。どれもなければ記録しません）と、初めて友達ができた日時。",
    );
    expect(two).toContain("これらの数には、誰が開いたか・誰が登録したかが分かる情報は入れません。");
    expect(clause("3. 使う目的").textContent).toContain("登録した人が友達とつながれているかを数で知り");
    expect(clause("8. 保存する期間").textContent).toContain("登録したときの来た元と初めて友達ができた日時");
    expect(clause("10. Cookie と、端末に置くもの").textContent).toContain(
      `紹介のページ・暇つぶしガチャ・ログインの画面のリンクから来たとき、または決めた種類のサイトから来たとき、どこから来たか（決めた種類の名前だけ。来たサイトのアドレスやドメインは入れません）を、ログインをはさんで登録まで引き継ぐための Cookie（${RETENTION.signupSrcCookieDays}日。登録・ログインが終わったら消します）`,
    );
    expect(RETENTION.signupSrcCookieDays).toBe(7);
    expect(clause("10. Cookie と、端末に置くもの").textContent).toContain(
      "登録したときの来た元を friend にするときにも、この Cookie があるかだけを見ます（値は残しません）。",
    );
    // 外部の解析サービスと、自社で来た元を数える Cookie を区別する（T-125 決めたこと7。#435 のレビュー）
    expect(clause("10. Cookie と、端末に置くもの").textContent).toContain(
      "外部の事業者による追跡・広告・アクセス解析の Cookie は使いません。登録の来た元はこのサービスが自分で数え、上の来た元の Cookie はそのためだけに使い、ほかの事業者には渡しません。ほかのサイトのスクリプトも読み込みません。",
    );
    // 11.の英語の段落は Google から受け取った情報だけの要約なので、来た元のことは書かない
    expect(clause("11. Google から受け取った情報の扱い").textContent).not.toMatch(/来た元|signup|source/i);
  });
});
