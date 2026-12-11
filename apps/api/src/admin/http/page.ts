import { ADMIN_PATH } from "../domain/access";
import { ADMIN_PERIODS, AUTO_REFRESH_SECONDS, type AdminPeriod } from "../domain/period";
import type { Dashboard, DailyRow, Share } from "../domain/summary";
import { dailyBarChart } from "./chart";

// 管理画面の HTML（出す数は docs/specs/T-118-admin-dashboard.md、見た目は docs/specs/T-120-admin-ui.md）。読むだけの表で、スクリプトは使わない。
// 利用者が入れた文字（表示名）と、D1 の値はすべてエスケープしてから入れる。
// CSP は nonce の style だけを許す（style 属性は使えない）ので、バーの幅は .w0〜.w100 のクラスで描く

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);

const num = (n: number) => n.toLocaleString("en-US");
const pct = (p: number | null) => (p === null ? "—" : `${p.toFixed(1)}%`);
const cell = (s: string | number, cls = "") => `<td${cls ? ` class="${cls}"` : ""}>${typeof s === "number" ? num(s) : escapeHtml(s)}</td>`;
const head = (labels: readonly string[]) => `<thead><tr>${labels.map((l) => `<th scope="col">${escapeHtml(l)}</th>`).join("")}</tr></thead>`;

/** バーの幅（0〜100 の整数）。0 でなければ最低 1 にして、少ない数も見えるようにする（T-120 決めたこと3） */
export function barWidth(value: number | null, max = 100): number {
  if (value === null || value <= 0 || max <= 0) return 0;
  return Math.min(100, Math.max(1, Math.round((value / max) * 100)));
}

/** 割合のバー（読み上げでは数字だけを読む） */
const bar = (width: number, tone = "") => `<span class="bar${tone ? ` ${tone}` : ""}" aria-hidden="true"><i class="w${width}"></i></span>`;

/** 数字とバーを並べたセル */
const barCell = (text: string, width: number, tone = "") => `<td class="n"><span class="bc">${escapeHtml(text)}${bar(width, tone)}</span></td>`;

function table(caption: string, thead: string, columns: number, body: string[], foot?: string) {
  const rows = body.length > 0 ? body.join("") : `<tr><td colspan="${columns}" class="empty">まだありません</td></tr>`;
  return `<table><caption>${escapeHtml(caption)}</caption>${thead}<tbody>${rows}</tbody>${foot ? `<tfoot>${foot}</tfoot>` : ""}</table>`;
}

const simpleTable = (caption: string, labels: readonly string[], body: string[], foot?: string) => table(caption, head(labels), labels.length, body, foot);

const shareRows = (list: readonly Share[]) => list.map((s) => `<tr>${cell(s.key)}${cell(s.n, "n")}${barCell(pct(s.share), barWidth(s.share))}</tr>`);

const DAILY_GROUPS = [
  ["", 1],
  ["紹介のページ", 2],
  ["ログイン", 5],
  ["登録", 4],
  ["突き合わせ", 1],
] as const;

const DAILY_LABELS = [
  "日付",
  "LP閲覧",
  "ガチャ閲覧",
  "ログイン画面",
  "認証開始",
  "成功（新規）",
  "成功（既存）",
  "失敗",
  "登録（LP等）",
  "登録（招待）",
  "登録 計",
  "転換率（登録÷LP閲覧）",
  "利用者の表の新規",
] as const;

/** 強調する列（LP閲覧・登録 計・転換率）。T-120 決めたこと4 */
const KEY_COLUMNS = new Set<number>([1, 10, 11]);

const dailyHead = `<thead><tr class="groups">${DAILY_GROUPS.map(([label, span]) => `<th scope="colgroup" colspan="${span}">${escapeHtml(label)}</th>`).join("")}</tr><tr>${DAILY_LABELS.map(
  (l, i) => `<th scope="col"${KEY_COLUMNS.has(i) ? ' class="key"' : ""}>${escapeHtml(l)}</th>`,
).join("")}</tr></thead>`;

/**
 * 転換率の状態（T-120 決めたこと4）。期間の合計の率以上なら good、0% なら zero、LP閲覧が0（—）なら none。
 * 低い日に赤やエラー色は使わない
 */
export function conversionTone(rate: number | null, periodRate: number | null): "good" | "zero" | "none" | "" {
  if (rate === null) return "none";
  if (rate === 0) return "zero";
  if (periodRate !== null && periodRate > 0 && rate >= periodRate) return "good";
  return "";
}

const dailyCells = (d: DailyRow, tone: string) =>
  [
    `<th scope="row">${escapeHtml(d.day)}</th>`,
    cell(d.landing, "n key"),
    cell(d.gacha, "n"),
    cell(d.loginView, "n"),
    cell(d.authStart, "n"),
    cell(d.okNew, "n"),
    cell(d.okExisting, "n"),
    cell(d.fail, "n"),
    cell(d.signupOther, "n"),
    cell(d.signupHandoff, "n"),
    cell(d.signups, "n key"),
    cell(pct(d.conversion), `n key${tone ? ` cv-${tone}` : ""}`),
    cell(d.usersCreated, "n"),
  ].join("");

/** LP ファネルの段（期間の合計）。幅は段のうちいちばん大きい数に対する長さ */
function funnel(total: DailyRow): string {
  const steps = [
    ["LP閲覧", total.landing],
    ["ログイン画面", total.loginView],
    ["認証開始", total.authStart],
    ["成功（新規）", total.okNew],
    ["登録 計", total.signups],
  ] as const;
  const max = Math.max(...steps.map(([, n]) => n));
  return `<ol class="funnel">${steps
    .map(
      ([label, n], i) =>
        `<li${i === steps.length - 1 ? ' class="last"' : ""}><span class="fl">${escapeHtml(label)}</span><span class="track" aria-hidden="true"><i class="w${barWidth(n, max)}"></i></span><b class="fn">${num(n)}</b></li>`,
    )
    .join("")}</ol>`;
}

const stat = (label: string, n: number) => `<div><dt>${escapeHtml(label)}</dt><dd>${num(n)}</dd></div>`;

const WIDTHS = Array.from({ length: 101 }, (_, i) => `.w${i}{width:${i}%}`).join("");

// 色はここ暇のトークン（apps/web/src/index.css の明るいテーマ）の値だけを使う（テストで確かめる）
const STYLE = `
*{box-sizing:border-box}
body{margin:0;background:#f8f7f6;color:#23221e;font:14px/1.6 system-ui,-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif;-webkit-text-size-adjust:100%}
a{color:#006bb3}
a:focus-visible,select:focus-visible,button:focus-visible{outline:2px solid #0077c7;outline-offset:2px}
.top{background:#ffffff;border-bottom:1px solid #d6d3d0}
.top .in{max-width:1200px;margin:0 auto;padding:12px 16px;display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px}
h1{font-size:18px;margin:0;display:flex;align-items:center;gap:8px}
h1::before{content:"";width:12px;height:12px;border-radius:50%;background:#ffcc17;border:1px solid #d9a90f;flex:none}
.top form{margin:0 0 0 auto;display:flex;align-items:center;gap:8px}
select,button{font:inherit;min-height:36px;border-radius:6px;border:1px solid #8c8880;background:#ffffff;color:#23221e;padding:0 8px}
button{background:#23221e;color:#ffffff;border-color:#23221e;padding:0 14px;cursor:pointer}
.asof{color:#6c6961;font-size:12px;width:100%;margin:0}
nav.toc{max-width:1200px;margin:0 auto;padding:8px 16px 0;display:flex;gap:4px 16px;overflow-x:auto;white-space:nowrap;font-size:13px}
nav.toc a{text-decoration:none;padding:4px 0}
main{max-width:1200px;margin:0 auto;padding:8px 16px 48px}
section{margin-top:28px}
h2{font-size:15px;margin:0 0 10px;padding-left:10px;border-left:4px solid #ffcc17;line-height:1.3}
h3{font-size:13px;margin:0 0 4px;color:#6c6961;font-weight:bold}
p.note{color:#6c6961;font-size:12px;margin:6px 0 0;max-width:72em}
.panel{background:#ffffff;border:1px solid #d6d3d0;border-radius:8px;padding:16px}
.users{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);gap:12px}
.hero{background:#fff5d1;border:1px solid #d9a90f;border-radius:8px;padding:16px 20px}
.hero .kpi{margin:0;font-size:12px;font-weight:bold;letter-spacing:.04em;color:#23221e}
.hero .nums{display:flex;flex-wrap:wrap;align-items:flex-end;gap:8px 32px;margin:4px 0 10px}
.hero .lbl{display:block;font-size:13px;color:#23221e}
.hero .big{font-size:48px;line-height:1.1;font-weight:800;font-variant-numeric:tabular-nums}
.hero .mid{font-size:28px;line-height:1.1;font-weight:700;font-variant-numeric:tabular-nums}
.hero .u{font-size:13px;margin-left:2px}
.hero .of{font-size:12px;margin:4px 0 0;color:#23221e}
.hero .track{background:#ffffff;border-color:#d9a90f}
.side{display:flex;flex-direction:column;gap:12px}
dl.stats{display:flex;margin:0;background:#ffffff;border:1px solid #d6d3d0;border-radius:8px}
dl.stats>div{flex:1;padding:10px 14px;min-width:0}
dl.stats>div+div{border-left:1px solid #d6d3d0}
dl.stats dt{font-size:12px;color:#6c6961}
dl.stats dd{margin:0;font-size:22px;font-weight:700;font-variant-numeric:tabular-nums;line-height:1.3}
dl.stats.sub dd{font-size:18px}
.track{display:block;height:10px;background:#f2f1f0;border:1px solid #d6d3d0;border-radius:3px;overflow:hidden}
.track i,.bar i{display:block;height:100%;background:#ffcc17}
ol.funnel{list-style:none;margin:0;padding:0;display:grid;gap:8px}
ol.funnel li{display:grid;grid-template-columns:7.5em minmax(0,1fr) 5em;align-items:center;gap:12px}
ol.funnel .fl{font-size:13px}
ol.funnel .track{height:18px}
ol.funnel .fn{text-align:right;font-size:16px;font-variant-numeric:tabular-nums}
ol.funnel li.last .track i{background:#0f7f85}
.wrap{overflow-x:auto;-webkit-overflow-scrolling:touch;border:1px solid #d6d3d0;border-radius:8px;background:#ffffff}
.pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));gap:12px;align-items:start}
.stack{display:grid;gap:12px}
table{border-collapse:collapse;width:100%}
caption{text-align:left;font-weight:bold;font-size:13px;padding:10px 12px 6px;color:#23221e}
th,td{padding:6px 12px;white-space:nowrap;border-bottom:1px solid #edebe8;text-align:left}
thead th{background:#f2f1f0;color:#6c6961;font-size:12px;font-weight:bold;border-bottom:1px solid #d6d3d0;vertical-align:bottom}
tr.groups th{background:#ffffff;color:#23221e;border-bottom:0;padding-bottom:0}
tr.groups th:not(:empty){border-left:1px solid #d6d3d0}
tbody th{font-weight:normal;font-variant-numeric:tabular-nums}
tbody tr:last-child td,tbody tr:last-child th{border-bottom:0}
td.n{text-align:right;font-variant-numeric:tabular-nums}
thead th.key{color:#23221e}
td.key{background:#fff5d1;font-weight:bold}
td.cv-good{background:#e1f2f2;color:#0b6166}
td.cv-zero{background:#edebe8;color:#65625b;font-weight:normal}
td.cv-none{color:#6c6961;font-weight:normal}
td.empty{color:#6c6961;text-align:center}
tfoot td,tfoot th{font-weight:bold;background:#f2f1f0;border-top:1px solid #d6d3d0;border-bottom:0}
tfoot td.key{background:#fff5d1}
table.daily thead th{white-space:normal;min-width:4.5em;line-height:1.35}
table.daily th,table.daily td{padding-left:8px;padding-right:8px}
table.daily th:first-child,table.daily td:first-child{position:sticky;left:0;background:#ffffff;z-index:1}
table.daily thead th:first-child,table.daily tfoot th:first-child{background:#f2f1f0}
table.daily tr.groups th:first-child{background:#ffffff}
.bc{display:inline-flex;align-items:center;justify-content:flex-end;gap:8px}
.bar{display:inline-block;width:96px;height:8px;background:#f2f1f0;border-radius:2px;overflow:hidden}
.bar.quiet i{background:#c1bdb7}
.legend{display:flex;flex-wrap:wrap;gap:4px 16px;font-size:12px;color:#6c6961;margin:8px 0 0;padding:0;list-style:none}
.legend span{display:inline-block;padding:0 6px;border-radius:3px;margin-right:4px}
.legend .g{background:#e1f2f2;color:#0b6166}
.legend .z{background:#edebe8;color:#65625b}
.st{display:inline-block;padding:0 8px;border-radius:999px;font-size:12px;background:#e1f2f2;color:#0b6166}
.st.quiet{background:#edebe8;color:#65625b}
td.gone{color:#65625b}
${WIDTHS}
.charts{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:12px}
figure.chart{margin:0;background:#ffffff;border:1px solid #d6d3d0;border-radius:8px;padding:12px 12px 6px}
figure.chart figcaption{display:flex;align-items:baseline;gap:8px;font-size:13px;font-weight:bold;margin:0 0 4px}
figure.chart figcaption b{margin-left:auto;font-size:20px;font-variant-numeric:tabular-nums}
figure.chart .key{display:inline-block;width:10px;height:10px;border-radius:2px;align-self:center}
figure.chart svg{display:block;width:100%;height:auto;overflow:visible}
.chart line.grid{stroke:#edebe8;stroke-width:1}
.chart line.grid.base{stroke:#8c8880}
.chart text{font-size:11px;fill:#6c6961;font-variant-numeric:tabular-nums}
.chart rect.hit{fill:transparent}
.chart g.day:hover rect.hit{fill:#f2f1f0}
.chart.lamp .mark{fill:#d9a90f}.chart.lamp .key{background:#d9a90f}
.chart.meet .mark{fill:#0f7f85}.chart.meet .key{background:#0f7f85}
.live{width:100%;display:flex;flex-wrap:wrap;align-items:center;gap:4px 14px;font-size:12px;color:#6c6961;background:#f2f1f0;border-radius:6px;padding:6px 10px}
.live .clock{color:#23221e}
.live .clock b{font-variant-numeric:tabular-nums;font-size:13px}
.live .dot{width:8px;height:8px;border-radius:50%;background:#0f7f85;flex:none}
.live .dot.off{background:#c1bdb7}
.live.on .dot{animation:blink 2s ease-in-out infinite}
.live .next{font-variant-numeric:tabular-nums}
.live .sec{display:inline-block;min-width:1.4em;text-align:right;counter-reset:s var(--s);animation:count ${AUTO_REFRESH_SECONDS}s linear forwards}
.live .sec::after{content:counter(s)}
.live .drain{display:block;width:64px;height:4px;background:#d6d3d0;border-radius:2px;overflow:hidden}
.live .drain i{display:block;height:100%;width:100%;background:#0f7f85;transform-origin:left;animation:drain ${AUTO_REFRESH_SECONDS}s linear forwards}
.live .acts{margin-left:auto;display:flex;gap:14px}
.live a.reload{font-weight:bold}
@property --s{syntax:"<integer>";inherits:false;initial-value:${AUTO_REFRESH_SECONDS}}
@keyframes count{from{--s:${AUTO_REFRESH_SECONDS}}to{--s:0}}
@keyframes drain{from{transform:scaleX(1)}to{transform:scaleX(0)}}
@keyframes blink{0%,100%{opacity:1}50%{opacity:.35}}
@keyframes rise{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
@keyframes grow{from{transform:scaleY(0)}to{transform:none}}
@keyframes grow-x{from{transform:scaleX(0)}to{transform:none}}
.hero b,dl.stats dd,ol.funnel .fn,figure.chart figcaption b,td.n{animation:rise .5s ease-out both}
.chart .mark{transform-box:fill-box;transform-origin:bottom;animation:grow .6s ease-out both}
.track i,.bar i{transform-origin:left;animation:grow-x .6s ease-out both}
@media (prefers-reduced-motion:reduce){
.hero b,dl.stats dd,ol.funnel .fn,figure.chart figcaption b,td.n,.chart .mark,.track i,.bar i,.live.on .dot,.live .drain i{animation:none}
}
@media (max-width:760px){
.live .acts{margin-left:0}
.users{grid-template-columns:minmax(0,1fr)}
.top form{margin-left:0}
.hero .big{font-size:40px}
dl.stats>div{padding:8px 10px}
dl.stats dd{font-size:18px}
ol.funnel li{grid-template-columns:6.5em minmax(0,1fr) 4em;gap:8px}
th,td{padding:6px 8px}
}
`;

/** 自動更新（T-120 決めたこと9）。auto＝60秒ごとに読み直すか、clock＝最終更新の時刻（日本時間 HH:MM:SS） */
export type LiveOptions = { auto: boolean; clock: string };

/** 管理画面の URL（期間と自動更新の指定を残す） */
const adminUrl = (period: AdminPeriod, auto: boolean) => `${ADMIN_PATH}?days=${period}${auto ? "" : "&amp;auto=0"}`;

function liveBar(period: AdminPeriod, live: LiveOptions): string {
  const state = live.auto
    ? `<span class="dot" aria-hidden="true"></span><span>自動更新 ${AUTO_REFRESH_SECONDS}秒ごと</span><span class="next" aria-hidden="true">次の更新まで <span class="sec"></span>秒</span><span class="drain" aria-hidden="true"><i></i></span>`
    : `<span class="dot off" aria-hidden="true"></span><span>自動更新は止めています</span>`;
  const toggle = live.auto ? `<a href="${adminUrl(period, false)}">自動更新を止める</a>` : `<a href="${adminUrl(period, true)}">自動更新を始める</a>`;
  return `<div class="live${live.auto ? " on" : ""}"><span class="clock">最終更新 <b>${escapeHtml(live.clock)}</b></span>${state}<span class="acts"><a class="reload" href="${adminUrl(period, live.auto)}">今すぐ更新</a>${toggle}</span></div>`;
}

export function renderDashboard(
  d: Dashboard & { days: string[] },
  period: AdminPeriod,
  nowLabel: string,
  nonce: string,
  live: LiveOptions,
): string {
  const options = ADMIN_PERIODS.map((p) => `<option value="${p}"${p === period ? " selected" : ""}>${p}日</option>`).join("");
  const range = `${d.days[0] ?? ""} 〜 ${d.days[d.days.length - 1] ?? ""}`;
  const t = d.totals;

  const users = `<div class="users">
<div class="hero">
<p class="kpi">KPI「友達がいる」</p>
<div class="nums">
<div><span class="lbl">友達あり（今）</span><b class="big">${num(t.withFriends)}</b><span class="u">人</span></div>
<div><span class="lbl">一度でも友達ができた</span><b class="mid">${num(t.everFriend)}</b><span class="u">人</span></div>
</div>
<span class="track" aria-hidden="true"><i class="w${barWidth(t.withFriends, t.active)}"></i></span>
<p class="of">バーは、有効な人（${num(t.active)}人）のうちの「友達あり（今）」</p>
</div>
<div class="side">
<dl class="stats">${stat("総ユーザー", t.total)}${stat("有効", t.active)}${stat("退会", t.withdrawn)}</dl>
<dl class="stats sub">${d.windows.map((w) => stat(`新規（直近${w.label}）`, w.n)).join("")}</dl>
</div>
</div>`;

  const periodRate = d.dailyTotal.conversion;
  const daily = `<table class="daily"><caption>${escapeHtml(`日別（${range}。日本時間。新しい日が上）`)}</caption>${dailyHead}<tbody>${[...d.daily]
    .reverse()
    .map((r) => `<tr>${dailyCells(r, conversionTone(r.conversion, periodRate))}</tr>`)
    .join("")}</tbody><tfoot><tr>${dailyCells(d.dailyTotal, "")}</tr></tfoot></table>`;

  const p = d.providerTotal;
  const providerCells = (r: typeof p) =>
    `${cell(r.provider)}${cell(r.authStart, "n")}${cell(r.okNew, "n")}${cell(r.okExisting, "n")}${cell(r.fail, "n")}${barCell(pct(r.failRate), barWidth(r.failRate), "quiet")}`;
  const providers = simpleTable(
    "ログインの方法ごと（期間の合計）",
    ["方法", "認証開始", "成功（新規）", "成功（既存）", "失敗", "失敗率（失敗÷戻ってきた数）"],
    d.providers.map((r) => `<tr>${providerCells(r)}</tr>`),
    `<tr>${providerCells(p)}</tr>`,
  );

  const recent = simpleTable(
    "直近の登録（新しい順）",
    ["登録（日本時間）", "表示名", "友達", "来た元（signup_src）", "状態"],
    d.recent.map(
      (u) =>
        `<tr>${cell(u.createdAt)}${cell(u.withdrawn ? "（退会）" : (u.displayName ?? "（未設定）"), u.withdrawn ? "gone" : "")}${cell(u.friends, "n")}${cell(u.signupSrc ?? "unknown")}<td>${
          u.withdrawn ? '<span class="st quiet">退会</span>' : '<span class="st">利用中</span>'
        }</td></tr>`,
    ),
  );

  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
${live.auto ? `<meta http-equiv="refresh" content="${AUTO_REFRESH_SECONDS}">\n` : ""}<title>管理 | ここ暇</title>
<style nonce="${nonce}">${STYLE}</style>
</head>
<body>
<header class="top"><div class="in">
<h1>ここ暇 管理（読み取り専用）</h1>
<form method="get" action="${ADMIN_PATH}"><label>期間 <select name="days">${options}</select></label>${live.auto ? "" : '<input type="hidden" name="auto" value="0">'} <button type="submit">表示</button></form>
<p class="asof">${escapeHtml(nowLabel)} 時点（日本時間）。本番の D1 をそのまま読んだ数です。期間：${escapeHtml(range)}</p>
${liveBar(period, live)}
</div></header>
<nav class="toc" aria-label="この画面の中">
<a href="#users">利用者</a><a href="#funnel">LPファネル</a><a href="#trend">推移</a><a href="#daily">日別</a><a href="#sources">流入元</a><a href="#login">ログイン</a><a href="#signup-src">signup_src</a><a href="#recent">直近の登録</a>
</nav>
<main>

<section id="users">
<h2>利用者</h2>
${users}
<p class="note">「友達あり（今）」は、有効な人のうち、今いる友達（退会した人を除く）が1人以上の人。「一度でも友達ができた」は first_friend_at がある有効な人（2026-12-05 から記録）。新規は退会した人も含む。KPI「友達がいる新規」の7日のコホートの率は、この画面では出さない（T-100 の SQL）。</p>
</section>

<section id="funnel">
<h2>LPファネル（期間の合計）</h2>
<div class="panel">${funnel(d.dailyTotal)}</div>
<p class="note">バーは、5つの段のうちいちばん大きい数に対する長さ。数は下の日別の表の「合計」と同じ。</p>
</section>

<section id="trend">
<h2>日別の推移</h2>
<div class="charts">
${dailyBarChart({ id: "trend-landing", label: "LP閲覧", tone: "lamp", points: d.daily.map((r) => ({ day: r.day, n: r.landing })) })}
${dailyBarChart({ id: "trend-login", label: "ログイン画面", tone: "lamp", points: d.daily.map((r) => ({ day: r.day, n: r.loginView })) })}
${dailyBarChart({ id: "trend-signup", label: "登録 計", tone: "meet", points: d.daily.map((r) => ({ day: r.day, n: r.signups })) })}
</div>
<p class="note">古い日が左。数の大きさが違うので、グラフごとに縦軸を分けた（右上は期間の合計）。棒にカーソルを合わせると、その日の数が出る。数は下の日別の表と同じ。</p>
</section>

<section id="daily">
<h2>LPファネル（日別）</h2>
<div class="wrap">${daily}</div>
<ul class="legend"><li><span class="g">緑青</span>期間の合計の転換率以上</li><li><span class="z">灰色</span>0.0%（登録なし）</li><li>— は LP閲覧が0の日</li></ul>
<p class="note">LP閲覧・ガチャ閲覧は landing_daily_counts、ログイン画面〜失敗は login_funnel_daily_counts、登録は signup_daily_counts（LP等＝other、招待＝handoff）。「利用者の表の新規」は users の作成日（突き合わせ用）。ボットと同じ IP の数え過ぎは数えていない。</p>
</section>

<section id="sources">
<h2>流入元（LP閲覧。期間の合計）</h2>
<div class="pair">
<div class="wrap">${simpleTable("来た元（source）", ["来た元", "閲覧", "割合"], shareRows(d.sources))}</div>
<div class="wrap">${simpleTable("「other」のドメイン（上位）", ["ドメイン", "閲覧"], d.hosts.map((h) => `<tr>${cell(h.host || "（上限を超えた分）")}${cell(h.views, "n")}</tr>`))}</div>
</div>
</section>

<section id="login">
<h2>ログインファネル（期間の合計）</h2>
<div class="stack">
<div class="wrap">${providers}</div>
<div class="pair">
<div class="wrap">${simpleTable("ログイン画面の来た元（from）", ["from", "表示", "割合"], shareRows(d.loginFrom))}</div>
<div class="wrap">${simpleTable("失敗の理由（callback_fail の detail）", ["方法", "理由", "件数"], d.failDetails.map((f) => `<tr>${cell(f.provider)}${cell(f.detail)}${cell(f.n, "n")}</tr>`))}</div>
</div>
<div class="wrap">${simpleTable(
    "ブラウザごと",
    ["ブラウザ", "ログイン画面", "認証開始", "成功", "失敗"],
    d.browsers.map((b) => `<tr>${cell(b.browser)}${cell(b.loginView, "n")}${cell(b.authStart, "n")}${cell(b.ok, "n")}${cell(b.fail, "n")}</tr>`),
  )}</div>
</div>
</section>

<section id="signup-src">
<h2>登録の来た元（signup_src）</h2>
<div class="pair">
<div class="wrap">${simpleTable(`期間（${range}）に登録した人`, ["signup_src", "人数", "割合"], shareRows(d.srcInPeriod))}</div>
<div class="wrap">${simpleTable("全期間", ["signup_src", "人数", "割合"], shareRows(d.srcAllTime))}</div>
</div>
<p class="note">signup_src は 2026-12-05 から記録（それより前の人は unknown）。退会した人も含む。</p>
</section>

<section id="recent">
<h2>直近の登録</h2>
<div class="wrap">${recent}</div>
</section>
</main>
</body>
</html>`;
}
