import { describe, expect, it } from "vitest";
import { periodDays } from "../domain/period";
import { summarize, type DashboardRows } from "../domain/summary";
import { barWidth, conversionTone, renderDashboard } from "./page";

// 管理画面の見た目（docs/specs/T-120-admin-ui.md「テスト計画」）。数は T-118 のまま、出し方だけを確かめる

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
const html = renderDashboard(dashboard, 7, "2026-12-11 12:00", "n0nce", { auto: true, clock: "12:00:05" });
const body = html.replace(/<style[^>]*>[\s\S]*?<\/style>/, "");
const style = /<style nonce="n0nce">([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";

/** 表の行（<tr>）ごとのセルの文字 */
const tableRows = (h: string) =>
  [...h.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => [...(m[1] ?? "").matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/g)].map((c) => (c[1] ?? "").replace(/<[^>]+>/g, "").trim()));

describe("バーの幅と転換率の状態（決めたこと3・4）", () => {
  it("幅は 0〜100 の整数。0 でなければ最低 1、上は 100 で止める", () => {
    expect(barWidth(null)).toBe(0);
    expect(barWidth(0)).toBe(0);
    expect(barWidth(0.2)).toBe(1);
    expect(barWidth(84.4)).toBe(84);
    expect(barWidth(3, 4)).toBe(75);
    expect(barWidth(5, 0)).toBe(0);
    expect(barWidth(150)).toBe(100);
  });

  it("期間の合計の率以上は good、0% は zero、LP閲覧が0（—）は none、ほかは色なし", () => {
    expect(conversionTone(0.5, 0.2)).toBe("good");
    expect(conversionTone(0.2, 0.2)).toBe("good");
    expect(conversionTone(0.1, 0.2)).toBe("");
    expect(conversionTone(0, 0.2)).toBe("zero");
    expect(conversionTone(null, 0.2)).toBe("none");
    // 期間に登録がない・LP閲覧がないときは、どの日も good にしない
    expect(conversionTone(0.1, null)).toBe("");
  });
});

describe("画面（決めたこと1〜6）", () => {
  it("KPI「友達がいる」を主役にし、利用者の数をすべて出す", () => {
    expect(body).toMatch(/<div class="hero">[\s\S]*友達あり（今）<\/span><b class="big">46<\/b>[\s\S]*一度でも友達ができた<\/span><b class="mid">58<\/b>/);
    // 友達あり ÷ 有効 のバー（46 ÷ 121 → 38）
    expect(body).toContain('<i class="w38"></i></span>\n<p class="of">バーは、有効な人（121人）のうちの「友達あり（今）」</p>');
    for (const [label, n] of [
      ["総ユーザー", "128"],
      ["有効", "121"],
      ["退会", "7"],
      ["新規（直近24時間）", "3"],
      ["新規（直近7日）", "14"],
      ["新規（直近30日）", "41"],
    ]) {
      expect(body).toContain(`<dt>${label}</dt><dd>${n}</dd>`);
    }
  });

  it("LP ファネルは期間の合計の5つの段を、いちばん大きい段に対するバーで出す", () => {
    const steps = [...body.matchAll(/<li[^>]*><span class="fl">([^<]+)<\/span><span class="track" aria-hidden="true"><i class="(w\d+)"><\/i><\/span><b class="fn">([^<]+)<\/b><\/li>/g)].map(
      (m) => [m[1], m[2], m[3]],
    );
    expect(steps).toEqual([
      ["LP閲覧", "w100", "1,500"],
      ["ログイン画面", "w1", "12"],
      ["認証開始", "w1", "6"],
      ["成功（新規）", "w1", "3"],
      ["登録 計", "w1", "3"],
    ]);
  });

  it("日別の推移は LP閲覧・ログイン画面・登録 計の3つのグラフ（古い日が左）。合計は日別の表と同じ", () => {
    const trend = /<section id="trend">([\s\S]*?)<\/section>/.exec(body)?.[1] ?? "";
    expect([...trend.matchAll(/<figure class="chart (\w+)"><figcaption[^>]*><span[^>]*><\/span>([^<]+)<b>([^<]+)<\/b>/g)].map((m) => [m[1], m[2], m[3]])).toEqual([
      ["lamp", "LP閲覧", "1,500"],
      ["lamp", "ログイン画面", "12"],
      ["meet", "登録 計", "3"],
    ]);
    const days = [...trend.matchAll(/<title>(\d{4}-\d{2}-\d{2})：LP閲覧 ([\d,]+)<\/title>/g)].map((m) => [m[1], m[2]]);
    expect(days.map(([day]) => day)).toEqual(DAYS);
    expect(days.find(([day]) => day === "2026-12-10")?.[1]).toBe("1,000");
  });

  it("日別は新しい日が上。数は T-118 のまま、合計の行も出す。強調する列と転換率の色", () => {
    const daily = /<table class="daily">([\s\S]*?)<\/table>/.exec(body)?.[1] ?? "";
    const data = tableRows(daily).slice(2);
    expect(data.map((r) => r[0])).toEqual([...DAYS].reverse().concat("合計"));
    expect(data[0]).toEqual(["2026-12-11", "200", "0", "0", "0", "0", "0", "0", "1", "0", "1", "0.5%", "0"]);
    expect(data[1]).toEqual(["2026-12-10", "1,000", "9", "12", "6", "3", "0", "2", "0", "2", "2", "0.2%", "2"]);
    expect(data[2]?.[11]).toBe("0.0%");
    expect(data[3]?.[11]).toBe("—");
    expect(data.at(-1)).toEqual(["合計", "1,500", "9", "12", "6", "3", "0", "2", "1", "2", "3", "0.2%", "2"]);
    // 期間の合計 0.2% 以上の日は good（緑青）、0% は zero、— は none。赤の色は使わない
    expect(daily).toContain('<td class="n key cv-good">0.5%</td>');
    expect(daily).toContain('<td class="n key cv-good">0.2%</td>');
    expect(daily).toContain('<td class="n key cv-zero">0.0%</td>');
    expect(daily).toContain('<td class="n key cv-none">—</td>');
    expect(daily).toContain('<td class="n key">1,500</td>');
  });

  it("流入元・ログイン画面の来た元・signup_src・失敗率は、数字の横に割合のバーを付ける", () => {
    expect(body).toContain('<tr><td>none</td><td class="n">1,350</td><td class="n"><span class="bc">90.0%<span class="bar" aria-hidden="true"><i class="w90"></i></span></span></td></tr>');
    expect(body).toContain('<tr><td>lp_hero</td><td class="n">12</td><td class="n"><span class="bc">100.0%<span class="bar" aria-hidden="true"><i class="w100"></i></span></span></td></tr>');
    expect(body).toContain('<tr><td>x</td><td class="n">2</td><td class="n"><span class="bc">66.7%<span class="bar" aria-hidden="true"><i class="w67"></i></span></span></td></tr>');
    // 失敗率は静かな色のバー（2 ÷ 5）
    expect(body).toContain('<span class="bc">40.0%<span class="bar quiet" aria-hidden="true"><i class="w40"></i></span></span>');
  });

  it("直近の登録：表示名はエスケープし、退会した人は名前を出さず静かな札にする", () => {
    expect(body).toContain("&lt;b&gt;太郎&lt;/b&gt;");
    expect(body).not.toContain("花子");
    expect(body).toContain('<td class="gone">（退会）</td>');
    expect(body).toContain('<span class="st quiet">退会</span>');
  });

  it("中身のない期間は「まだありません」", () => {
    const empty = summarize({ ...rows, sources: [], hosts: [], funnel: [], srcInPeriod: [], srcAllTime: [], recent: [] }, DAYS, ["24時間", "7日", "30日"]);
    const h = renderDashboard({ ...empty, days: DAYS }, 7, "2026-12-11 12:00", "x", { auto: true, clock: "12:00:00" });
    expect(h.match(/まだありません/g)).toHaveLength(9);
  });
});

describe("自動更新（決めたこと9）", () => {
  it("60秒ごとに読み直す（スクリプトなし）。最終更新の時刻・次の更新までの秒・今すぐ更新・止めるリンク", () => {
    expect(html).toContain('<meta http-equiv="refresh" content="60">');
    expect(body).toContain("最終更新 <b>12:00:05</b>");
    expect(body).toContain("自動更新 60秒ごと");
    expect(body).toContain('次の更新まで <span class="sec"></span>秒');
    expect(body).toContain('<a class="reload" href="/admin?days=7">今すぐ更新</a>');
    expect(body).toContain('<a href="/admin?days=7&amp;auto=0">自動更新を止める</a>');
    // 秒の数え下げは CSS で描く
    expect(style).toContain("@keyframes count{from{--s:60}to{--s:0}}");
    // 動きを減らす設定では、ふわっと出す・伸びる動きを止める
    expect(style).toMatch(/@media \(prefers-reduced-motion:reduce\)\{[^}]*animation:none\}/);
  });

  it("止めているときは読み直さず、期間を変えても止めたまま。始めるリンクを出す", () => {
    const off = renderDashboard(dashboard, 30, "2026-12-11 12:00", "n", { auto: false, clock: "12:00:05" });
    expect(off).not.toContain('http-equiv="refresh"');
    expect(off).toContain("自動更新は止めています");
    expect(off).not.toContain('class="sec"');
    expect(off).toContain('<a class="reload" href="/admin?days=30&amp;auto=0">今すぐ更新</a>');
    expect(off).toContain('<a href="/admin?days=30">自動更新を始める</a>');
    expect(off).toContain('<input type="hidden" name="auto" value="0">');
    expect(off.match(/<form [^>]*>/g)).toEqual(['<form method="get" action="/admin">']);
  });
});

describe("CSP とトークン（決めたこと5・6）", () => {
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

  it("色は、ここ暇のトークン（明るいテーマ）の値だけ。グラデーション・発光の影は使わない", () => {
    const light = /:root\s*\{([\s\S]*?)\n\}/.exec(__WEB_INDEX_CSS__)?.[1] ?? "";
    const tokens = new Set([...light.matchAll(/--kh-[\w-]+:\s*(#[0-9a-f]{6})\b/gi)].map((m) => m[1]?.toLowerCase()));
    const used = new Set([...style.matchAll(/#[0-9a-f]{6}\b/gi)].map((m) => m[0].toLowerCase()));
    expect(used.size).toBeGreaterThan(5);
    expect([...used].filter((c) => !tokens.has(c))).toEqual([]);
    expect(style).not.toMatch(/gradient|box-shadow|text-shadow|filter:/);
  });

  it("スマホの幅では利用者の段を1列にし、表は横に送れる", () => {
    expect(style).toMatch(/@media \(max-width:760px\)\{[\s\S]*\.users\{grid-template-columns:minmax\(0,1fr\)\}/);
    expect(style).toContain(".wrap{overflow-x:auto");
    expect(html).toContain('<meta name="viewport" content="width=device-width,initial-scale=1">');
  });
});
