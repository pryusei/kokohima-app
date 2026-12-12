import { describe, expect, it } from "vitest";
import { periodDays } from "../domain/period";
import { summarize, type DashboardRows } from "../domain/summary";
import { barWidth, conversionTone, dayLabel, providerName, rangeLabel, renderDashboard } from "./page";

// 管理画面の見た目（docs/specs/T-121-admin-redesign.md「テスト計画」）。数は T-118 のまま、出し方だけを確かめる

declare const __WEB_INDEX_CSS__: string;

const NOW = Date.parse("2026-12-11T03:00:00Z");
const DAYS = periodDays(NOW, 7);

const rows: DashboardRows = {
  totals: { total: 128, active: 121, withdrawn: 7, withFriends: 46, everFriend: 58 },
  windows: [3, 14, 41],
  landing: [
    { day: "2026-12-11", page: "landing", views: 200 },
    { day: "2026-12-10", page: "landing", views: 1000 },
    { day: "2026-12-10", page: "gacha", views: 9 },
    { day: "2026-12-09", page: "landing", views: 300 },
  ],
  sources: [
    { source: "none", views: 1350 },
    { source: "x", views: 150 },
  ],
  hosts: [{ host: "blog.example.jp", views: 7 }],
  funnel: [
    { day: "2026-12-10", step: "login_view", provider: "", detail: "lp_hero", browser: "normal", count: 12 },
    { day: "2026-12-10", step: "auth_start", provider: "line", detail: "", browser: "line", count: 6 },
    { day: "2026-12-10", step: "callback_ok", provider: "line", detail: "new", browser: "line", count: 3 },
    { day: "2026-12-10", step: "callback_fail", provider: "line", detail: "binding_mismatch", browser: "line", count: 2 },
  ],
  signupCounts: [
    { day: "2026-12-11", route: "other", signups: 1 },
    { day: "2026-12-10", route: "handoff", signups: 2 },
  ],
  usersByDay: [{ day: "2026-12-10", n: 2 }],
  srcInPeriod: [
    { src: "x", n: 2 },
    { src: "unknown", n: 1 },
  ],
  srcAllTime: [{ src: "unknown", n: 128 }],
  recent: [
    { createdAt: NOW, displayName: "<b>太郎</b>", friends: 2, signupSrc: "x", withdrawn: 0 },
    { createdAt: NOW - 60_000, displayName: "花子", friends: 0, signupSrc: null, withdrawn: 1 },
  ],
};

const dashboard = { ...summarize(rows, DAYS, ["24時間", "7日", "30日"]), days: DAYS };
const html = renderDashboard(dashboard, 7, "n0nce", { auto: true, clock: "12:00:05" });
const body = html.replace(/<style[^>]*>[\s\S]*?<\/style>/, "");
const style = /<style nonce="n0nce">([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";

/** 表の行（<tr>）ごとのセルの文字 */
const tableRows = (h: string) =>
  [...h.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => [...(m[1] ?? "").matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/g)].map((c) => (c[1] ?? "").replace(/<[^>]+>/g, "").trim()));

/** 節（<section id>）の中身 */
const section = (id: string) => new RegExp(`<section id="${id}">([\\s\\S]*?)</section>`).exec(body)?.[1] ?? "";

describe("表示の小さな決まり", () => {
  it("バーの幅は 0〜100 の整数。0 でなければ最低 1、上は 100 で止める", () => {
    expect(barWidth(null)).toBe(0);
    expect(barWidth(0)).toBe(0);
    expect(barWidth(0.2)).toBe(1);
    expect(barWidth(84.4)).toBe(84);
    expect(barWidth(3, 4)).toBe(75);
    expect(barWidth(5, 0)).toBe(0);
    expect(barWidth(150)).toBe(100);
  });

  it("転換率は、期間の合計の率以上は good、0% は zero、LP閲覧が0（—）は none、ほかは色なし", () => {
    expect(conversionTone(0.5, 0.2)).toBe("good");
    expect(conversionTone(0.2, 0.2)).toBe("good");
    expect(conversionTone(0.1, 0.2)).toBe("");
    expect(conversionTone(0, 0.2)).toBe("zero");
    expect(conversionTone(null, 0.2)).toBe("none");
    // 期間に登録がない・LP閲覧がないときは、どの日も good にしない
    expect(conversionTone(0.1, null)).toBe("");
  });

  it("日付は MM/DD（曜）、期間は YYYY/MM/DD 〜 MM/DD（年をまたぐときは終わりにも年）", () => {
    expect(dayLabel("2026-12-11")).toBe("12/11（金）");
    expect(dayLabel("2026-12-06")).toBe("12/06（日）");
    expect(rangeLabel(DAYS)).toBe("2026/12/05 〜 12/11");
    expect(rangeLabel(["2025-12-30", "2026-01-02"])).toBe("2025/12/30 〜 2026/01/02");
  });

  it("ログインの方法は Google・LINE と書く。知らない値はそのまま", () => {
    expect([providerName("google"), providerName("line"), providerName("other")]).toEqual(["Google", "LINE", "other"]);
  });
});

describe("画面（決めたこと1〜9）", () => {
  it("横のメニューから各節へ移れる。頭に題・期間・最終更新・期間の切り替え・今すぐ更新", () => {
    const nav = /<nav class="side"[^>]*>([\s\S]*?)<\/nav>/.exec(body)?.[1] ?? "";
    expect([...nav.matchAll(/<a href="#([\w-]+)">([^<]+)<\/a>/g)].map((m) => [m[1], m[2]])).toEqual([
      ["users", "利用者"],
      ["funnel", "LPファネル"],
      ["trend", "日別の推移"],
      ["sources", "流入元"],
      ["login", "ログイン"],
      ["signup-src", "登録の来た元"],
      ["recent", "直近の登録"],
    ]);
    for (const [, id] of nav.matchAll(/<a href="#([\w-]+)">/g)) expect(body).toContain(`<section id="${id}">`);
    expect(nav).toContain("読み取り専用");
    expect(body).toContain("<h1>ダッシュボード</h1><div class=\"range\">2026/12/05 〜 12/11（日本時間）</div>");
    expect(body).toContain('<a class="btn" href="/admin?days=7">今すぐ更新</a>');
  });

  it("期間はリンクで選ぶ（フォームなし）。選んでいる期間に印", () => {
    const seg = /<nav class="seg" aria-label="期間">([\s\S]*?)<\/nav>/.exec(body)?.[1] ?? "";
    expect([...seg.matchAll(/<a href="([^"]+)"( aria-current="page")?>([^<]+)<\/a>/g)].map((m) => [m[1], Boolean(m[2]), m[3]])).toEqual([
      ["/admin?days=7", true, "7日"],
      ["/admin?days=14", false, "14日"],
      ["/admin?days=30", false, "30日"],
      ["/admin?days=90", false, "90日"],
    ]);
    expect(html).not.toContain("<form");
  });

  it("KPI「友達がいる」は、有効に対する率を大きく、人数・バー・一度でもできた人を添える", () => {
    const users = section("users");
    expect(users).toContain('<span class="chip">有効 121人のうち</span>');
    // 46 ÷ 121 → 38.0% → 38
    expect(users).toContain("<b>38<small>%</small></b><span>46人に今、友達がいる</span>");
    expect(users).toContain('<span class="track" role="img" aria-label="有効121人のうち46人"><i class="w38"></i></span>');
    expect(users).toContain("一度でも友達ができた人：<b>58人</b>");
  });

  it("有効が0人なら率は「—」", () => {
    const zero = summarize({ ...rows, totals: { total: 1, active: 0, withdrawn: 1, withFriends: 0, everFriend: 0 } }, DAYS, ["24時間", "7日", "30日"]);
    const h = renderDashboard({ ...zero, days: DAYS }, 7, "x", { auto: true, clock: "12:00:00" });
    expect(h).toContain("<b>—</b><span>0人に今、友達がいる</span>");
    expect(h).toContain('<i class="w0"></i>');
  });

  it("利用者の数を6つのカードで出す。0 は静かな色", () => {
    const stats = [...section("users").matchAll(/<div class="card stat"><span class="lbl">([^<]+)<\/span><b class="(num[^"]*)">([^<]+)<\/b><\/div>/g)].map((m) => [m[1], m[3]]);
    expect(stats).toEqual([
      ["総ユーザー", "128"],
      ["有効", "121"],
      ["退会", "7"],
      ["新規・24時間", "3"],
      ["新規・7日", "14"],
      ["新規・30日", "41"],
    ]);
    const z = summarize({ ...rows, windows: [0, 0, 0] }, DAYS, ["24時間", "7日", "30日"]);
    expect(renderDashboard({ ...z, days: DAYS }, 7, "x", { auto: true, clock: "" })).toContain('<span class="lbl">新規・24時間</span><b class="num z">0</b>');
  });

  it("LP ファネルは5つのカード。最初は入口、ほかは前の段に対する割合とバー。見出しに期間の転換率", () => {
    const funnel = section("funnel");
    expect(funnel).toContain("LP閲覧から登録まで <b>0.2%</b>");
    const steps = [...funnel.matchAll(/<span class="lbl">([^<]+)<\/span><b class="num">([^<]+)<\/b><span class="track (\w+)" aria-hidden="true"><i class="(w\d+)"><\/i><\/span><span class="note">([^<]+)<\/span>/g)].map(
      (m) => m.slice(1),
    );
    expect(steps).toEqual([
      ["LP閲覧", "1,500", "base", "w100", "入口"],
      ["ログイン画面", "12", "lamp", "w1", "前の段から 0.8%"],
      ["認証開始", "6", "lamp", "w50", "前の段から 50.0%"],
      ["成功（新規）", "3", "lamp", "w50", "前の段から 50.0%"],
      ["登録 計", "3", "meet", "w100", "前の段から 100.0%"],
    ]);
  });

  it("前の段が0なら割合は「—」でバーなし。100% を超えてもバーは 100 で止める", () => {
    const f = summarize({ ...rows, landing: [], funnel: [] }, DAYS, ["24時間", "7日", "30日"]);
    const funnel = /<section id="funnel">([\s\S]*?)<\/section>/.exec(renderDashboard({ ...f, days: DAYS }, 7, "x", { auto: true, clock: "" }))?.[1] ?? "";
    expect(funnel).toContain('<span class="lbl">LP閲覧</span><b class="num">0</b><span class="track base" aria-hidden="true"><i class="w0"></i></span><span class="note">入口</span>');
    expect(funnel).toContain('<span class="lbl">登録 計</span><b class="num">3</b><span class="track meet" aria-hidden="true"><i class="w0"></i></span><span class="note">前の段から —</span>');
    const over = summarize({ ...rows, signupCounts: [{ day: "2026-12-10", route: "handoff", signups: 9 }] }, DAYS, ["24時間", "7日", "30日"]);
    const h = renderDashboard({ ...over, days: DAYS }, 7, "x", { auto: true, clock: "" });
    expect(h).toContain('<span class="lbl">登録 計</span><b class="num">9</b><span class="track meet" aria-hidden="true"><i class="w100"></i></span><span class="note">前の段から 300.0%</span>');
  });

  it("日別の推移は LP閲覧・ログイン画面・登録 計の3つのグラフ（古い日が左）。合計は日別の表と同じ", () => {
    const trend = section("trend");
    expect([...trend.matchAll(/<figure class="card chart (\w+)"><figcaption><span>([^<]+)<\/span><b>([^<]+)<\/b>/g)].map((m) => [m[1], m[2], m[3]])).toEqual([
      ["lamp", "LP閲覧", "1,500"],
      ["lamp", "ログイン画面", "12"],
      ["meet", "登録 計", "3"],
    ]);
    const days = [...trend.matchAll(/<title>(\d{2}\/\d{2})：LP閲覧 ([\d,]+)<\/title>/g)].map((m) => [m[1], m[2]]);
    expect(days.map(([day]) => day)).toEqual(DAYS.map((d) => d.slice(5).replace("-", "/")));
    expect(days.find(([day]) => day === "12/10")?.[1]).toBe("1,000");
  });

  it("日別は新しい日が上。数は T-118 のまま、合計の行も出す。0 は静かな色、登録は太字、転換率の色", () => {
    const daily = /<table class="t daily">([\s\S]*?)<\/table>/.exec(body)?.[1] ?? "";
    const [cols, ...data] = tableRows(daily);
    expect(cols).toEqual(["日付", "LP閲覧", "ガチャ閲覧", "ログイン画面", "認証開始", "成功（新規）", "成功（既存）", "失敗", "登録（LP等）", "登録（招待）", "登録 計", "転換率", "users 新規"]);
    expect(data.map((r) => r[0])).toEqual([...DAYS].reverse().map(dayLabel).concat("合計"));
    expect(data[0]).toEqual(["12/11（金）", "200", "0", "0", "0", "0", "0", "0", "1", "0", "1", "0.5%", "0"]);
    expect(data[1]).toEqual(["12/10（木）", "1,000", "9", "12", "6", "3", "0", "2", "0", "2", "2", "0.2%", "2"]);
    expect(data[2]?.[11]).toBe("0.0%");
    expect(data[3]?.[11]).toBe("—");
    expect(data.at(-1)).toEqual(["合計", "1,500", "9", "12", "6", "3", "0", "2", "1", "2", "3", "0.2%", "2"]);
    expect(daily).toContain('<td class="n cv-good">0.5%</td>');
    expect(daily).toContain('<td class="n cv-good">0.2%</td>');
    expect(daily).toContain('<td class="n cv-zero">0.0%</td>');
    expect(daily).toContain('<td class="n cv-none">—</td>');
    expect(daily).toContain('<td class="n b">2</td>');
    expect(daily).toContain('<td class="n z">0</td>');
  });

  it("流入元・ログイン画面の来た元・signup_src は、割合の横にバーの列。見出しの右に合計", () => {
    expect(section("sources")).toContain("LP閲覧 1,500");
    expect(body).toContain('<tr><th scope="row">none</th><td class="n">1,350</td><td class="n">90.0%</td><td class="bc" aria-hidden="true"><span class="bar" aria-hidden="true"><i class="w90"></i></span></td></tr>');
    expect(section("sources")).toContain('<tr><th scope="row">blog.example.jp</th><td class="n">7</td></tr>');
    expect(section("login-from")).toContain("表示 12");
    expect(section("login-from")).toContain('<tr><th scope="row">lp_hero</th><td class="n">12</td><td class="n">100.0%</td>');
    expect(section("signup-src")).toContain("3人");
    expect(section("signup-src")).toContain('<tr><th scope="row">x</th><td class="n">2</td><td class="n">66.7%</td><td class="bc" aria-hidden="true"><span class="bar" aria-hidden="true"><i class="w67"></i></span></td></tr>');
    expect(section("signup-src-all")).toContain("128人");
  });

  it("ログイン：見出しに失敗率（失敗 / 戻ってきた数）。方法ごと・失敗の理由・ブラウザ", () => {
    const login = section("login");
    expect(login).toContain("失敗率 <b>40.0%</b>（2 / 5）");
    const rowsOf = tableRows(login);
    expect(rowsOf).toContainEqual(["LINE", "6", "3", "0", "2", "40.0%"]);
    expect(rowsOf).toContainEqual(["合計", "6", "3", "0", "2", "40.0%"]);
    expect(login).toContain('<tr><th scope="row">LINE</th><td><code>binding_mismatch</code></td><td class="n">2</td></tr>');
    expect(tableRows(section("browsers"))).toContainEqual(["line", "0", "6", "3", "2"]);
  });

  it("失敗率が合計より高い方法は太字", () => {
    const two = summarize(
      { ...rows, funnel: [...rows.funnel, { day: "2026-12-10", step: "callback_ok", provider: "google", detail: "new", browser: "normal", count: 5 }] },
      DAYS,
      ["24時間", "7日", "30日"],
    );
    const login = /<section id="login">([\s\S]*?)<\/section>/.exec(renderDashboard({ ...two, days: DAYS }, 7, "x", { auto: true, clock: "" }))?.[1] ?? "";
    expect(login).toContain('<td class="n b">40.0%</td>');
    expect(login).toContain('<td class="n">0.0%</td>');
    expect(login).toContain("失敗率 <b>20.0%</b>（2 / 10）");
  });

  it("直近の登録：日時は MM/DD HH:MM。表示名はエスケープし、退会した人は名前を出さず静かな札にする", () => {
    const recent = section("recent");
    expect(tableRows(recent)[1]).toEqual(["12/11 12:00", "&lt;b&gt;太郎&lt;/b&gt;", "2", "x", "利用中"]);
    expect(body).toContain("&lt;b&gt;太郎&lt;/b&gt;");
    expect(body).not.toContain("花子");
    expect(recent).toContain('<th scope="row" class="gone">（退会）</th>');
    expect(recent).toContain('<span class="st">退会</span>');
    expect(recent).toContain('<td class="n z">0</td>');
  });

  it("数え方のメモは畳んで置く", () => {
    expect(body).toMatch(/<details class="memo">\s*<summary>数え方のメモ<\/summary>/);
  });

  it("中身のない期間は「まだありません」", () => {
    const empty = summarize({ ...rows, sources: [], hosts: [], funnel: [], srcInPeriod: [], srcAllTime: [], recent: [] }, DAYS, ["24時間", "7日", "30日"]);
    const h = renderDashboard({ ...empty, days: DAYS }, 7, "x", { auto: true, clock: "12:00:00" });
    expect(h.match(/まだありません/g)).toHaveLength(9);
  });
});

describe("自動更新（決めたこと10）", () => {
  it("60秒ごとに読み直す（スクリプトなし）。最終更新の時刻・止めるリンク", () => {
    expect(html).toContain('<meta http-equiv="refresh" content="60">');
    expect(body).toContain("<span>12:00:05 更新・60秒ごと</span>");
    expect(body).toContain('<a href="/admin?days=7&amp;auto=0">自動更新を止める</a>');
    // 動きを減らす設定では、ふわっと出す・伸びる動きを止める
    expect(style).toMatch(/@media \(prefers-reduced-motion:reduce\)\{[^}]*animation:none\}/);
  });

  it("止めているときは読み直さず、期間を変えても止めたまま。始めるリンクを出す", () => {
    const off = renderDashboard(dashboard, 30, "n", { auto: false, clock: "12:00:05" });
    expect(off).not.toContain('http-equiv="refresh"');
    expect(off).toContain("12:00:05 更新・自動更新は止めています");
    expect(off).toContain('<a class="btn" href="/admin?days=30&amp;auto=0">今すぐ更新</a>');
    expect(off).toContain('<a href="/admin?days=30">自動更新を始める</a>');
    expect(off).toContain('<a href="/admin?days=7&amp;auto=0">7日</a>');
    expect(off).toContain('<a href="/admin?days=30&amp;auto=0" aria-current="page">30日</a>');
  });
});

describe("CSP とトークン（決めたこと11）", () => {
  it("style 属性・スクリプトを使わない。バーの幅のクラスは .w0〜.w100 の中だけ", () => {
    expect(body).not.toMatch(/\sstyle=/);
    expect(html).not.toContain("<script");
    const widths = [...body.matchAll(/class="w(\d+)"/g)].map((m) => Number(m[1]));
    expect(widths.length).toBeGreaterThan(0);
    for (const w of widths) {
      expect(w).toBeGreaterThanOrEqual(0);
      expect(w).toBeLessThanOrEqual(100);
      expect(style).toContain(`.w${w}{width:${w}%}`);
    }
  });

  it("色と影は、ここ暇のトークン（明るいテーマ・夜のテーマ）の値だけ。グラデーションは使わない", () => {
    const tokens = new Set([...__WEB_INDEX_CSS__.matchAll(/--kh-[\w-]+:\s*(#[0-9a-f]{6})\b/gi)].map((m) => m[1]?.toLowerCase()));
    const used = new Set([...style.matchAll(/#[0-9a-f]{6}\b/gi)].map((m) => m[0].toLowerCase()));
    expect(used.size).toBeGreaterThan(20);
    expect([...used].filter((c) => !tokens.has(c))).toEqual([]);
    const shadows = new Set([...__WEB_INDEX_CSS__.matchAll(/--kh-shadow-[\w-]+:\s*([^;]+);/g)].map((m) => m[1]?.trim()));
    const usedShadows = [...style.matchAll(/--(?:shadow|glow):([^;}]+)/g)].map((m) => m[1]?.trim());
    expect(usedShadows).toHaveLength(4);
    expect(usedShadows.filter((s) => !shadows.has(s))).toEqual([]);
    expect(style).not.toMatch(/gradient|text-shadow|filter:/);
    // 影は変数（トークンの値）からだけ付ける
    expect([...style.matchAll(/box-shadow:([^;}]+)/g)].map((m) => m[1])).toEqual(["var(--glow)", "var(--shadow)", "var(--shadow)"]);
  });

  it("画面の設定に合わせて夜のテーマにする", () => {
    expect(style).toMatch(/@media \(prefers-color-scheme:dark\)\{:root\{--bg:#1b1a17;/);
  });

  it("スマホの幅では横のメニューを上に移し、表は枠の中で横に送れる", () => {
    expect(style).toMatch(/@media \(max-width:760px\)\{[\s\S]*\.adm\{grid-template-columns:minmax\(0,1fr\)\}/);
    expect(style).toContain(".card.tw{padding:8px;overflow-x:auto");
    expect(html).toContain('<meta name="viewport" content="width=device-width,initial-scale=1">');
  });
});
