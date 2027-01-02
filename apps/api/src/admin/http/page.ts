import { ADMIN_PATH } from "../domain/access";
import { ADMIN_PERIODS, AUTO_REFRESH_SECONDS, percent, type AdminPeriod } from "../domain/period";
import type { Dashboard, DailyRow, ProviderRow, Share } from "../domain/summary";
import { dailyBarChart, monthDay } from "./chart";

// 管理画面の HTML（出す数は docs/specs/T-118-admin-dashboard.md、見た目は docs/specs/T-121-admin-redesign.md）。読むだけの表で、スクリプトは使わない。
// 利用者が入れた文字（表示名）と、D1 の値はすべてエスケープしてから入れる。
// CSP は nonce の style だけを許す（style 属性は使えない）ので、バーの幅は .w0〜.w100 のクラスで描く

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);

const num = (n: number) => n.toLocaleString("en-US");
const pct = (p: number | null) => (p === null ? "—" : `${p.toFixed(1)}%`);
const cls = (c: string) => (c ? ` class="${c}"` : "");
const cell = (s: string | number, c = "") => `<td${cls(c)}>${typeof s === "number" ? num(s) : escapeHtml(s)}</td>`;
/** 数のセル。0 は補足の文字の色で静かに出す */
const ncell = (n: number, extra = "") => cell(n, ["n", n === 0 ? "z" : "", extra].filter(Boolean).join(" "));
const rowHead = (s: string, c = "") => `<th scope="row"${cls(c)}>${escapeHtml(s)}</th>`;

/** 列の見出し。数の列は右に寄せる（`n`）。空の名前の列は割合のバーの列で、読み上げない */
type Col = readonly [label: string, numeric?: boolean];
const head = (cols: readonly Col[]) =>
  `<thead><tr>${cols.map(([l, n]) => (l ? `<th scope="col"${n ? ' class="n"' : ""}>${escapeHtml(l)}</th>` : '<th scope="col" aria-hidden="true"></th>')).join("")}</tr></thead>`;

/** バーの幅（0〜100 の整数）。0 でなければ最低 1 にして、少ない数も見えるようにする */
export function barWidth(value: number | null, max = 100): number {
  if (value === null || value <= 0 || max <= 0) return 0;
  return Math.min(100, Math.max(1, Math.round((value / max) * 100)));
}

/** 細いバー（読み上げでは数字だけを読む） */
const bar = (width: number, tone = "") => `<span class="bar${tone ? ` ${tone}` : ""}" aria-hidden="true"><i class="w${width}"></i></span>`;

function table(cols: readonly Col[], body: string[], opts: { foot?: string; cls?: string } = {}) {
  const rows = body.length > 0 ? body.join("") : `<tr><td colspan="${cols.length}" class="empty">まだありません</td></tr>`;
  return `<table class="t${opts.cls ? ` ${opts.cls}` : ""}">${head(cols)}<tbody>${rows}</tbody>${opts.foot ? `<tfoot>${opts.foot}</tfoot>` : ""}</table>`;
}

const card = (inner: string, c = "") => `<div class="card tw${c ? ` ${c}` : ""}">${inner}</div>`;

/** 節の見出し（右に補足を置ける） */
const sectionHead = (title: string, aside = "") => `<div class="sh"><h2>${escapeHtml(title)}</h2>${aside ? `<span class="aside">${aside}</span>` : ""}</div>`;

/** 割合の表（名前・数・割合・割合のバー） */
const shareTable = (labels: readonly [string, string], list: readonly Share[]) =>
  table(
    [[labels[0]], [labels[1], true], ["割合", true], [""]],
    list.map((s) => `<tr>${rowHead(s.key)}${ncell(s.n)}${cell(pct(s.share), "n")}<td class="bc" aria-hidden="true">${bar(barWidth(s.share))}</td></tr>`),
  );

const sum = (list: readonly { n: number }[]) => list.reduce((a, s) => a + s.n, 0);

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"] as const;

/** 日別の表の日付（`MM/DD（曜）`）。日付だけの計算なので UTC の曜日で読む */
export function dayLabel(day: string): string {
  const w = new Date(`${day}T00:00:00Z`).getUTCDay();
  return `${monthDay(day)}（${WEEKDAYS[w] ?? ""}）`;
}

/** 期間の表示（`YYYY/MM/DD 〜 MM/DD`。年をまたぐときは終わりにも年を書く） */
export function rangeLabel(days: readonly string[]): string {
  const first = days[0] ?? "";
  const last = days[days.length - 1] ?? "";
  const full = (d: string) => d.replaceAll("-", "/");
  return `${full(first)} 〜 ${first.slice(0, 4) === last.slice(0, 4) ? monthDay(last) : full(last)}`;
}

/**
 * 転換率の状態。期間の合計の率以上なら good、0% なら zero、LP閲覧が0（—）なら none。
 * 低い日に赤やエラー色は使わない
 */
export function conversionTone(rate: number | null, periodRate: number | null): "good" | "zero" | "none" | "" {
  if (rate === null) return "none";
  if (rate === 0) return "zero";
  if (periodRate !== null && periodRate > 0 && rate >= periodRate) return "good";
  return "";
}

/** ログインの方法の表示名（数を読む値はそのまま。知らない値はそのまま出す） */
const PROVIDER_NAMES: Record<string, string> = { google: "Google", line: "LINE", apple: "Apple" };
export const providerName = (p: string) => PROVIDER_NAMES[p] ?? p;

/** 前の段に対する割合（LP ファネルのカード）。前の段が0なら null */
export const stepRate = (n: number, prev: number) => percent(n, prev);

const DAILY_COLS: readonly Col[] = [
  ["日付"],
  ["LP閲覧", true],
  ["ガチャ閲覧", true],
  ["ログイン画面", true],
  ["認証開始", true],
  ["成功（新規）", true],
  ["成功（既存）", true],
  ["失敗", true],
  ["登録（LP等）", true],
  ["登録（招待）", true],
  ["登録 計", true],
  ["転換率", true],
  ["users 新規", true],
];

const dailyCells = (d: DailyRow, label: string, tone: string) =>
  [
    rowHead(label),
    ncell(d.landing),
    ncell(d.gacha),
    ncell(d.loginView),
    ncell(d.authStart),
    ncell(d.okNew),
    ncell(d.okExisting),
    ncell(d.fail),
    ncell(d.signupOther),
    ncell(d.signupHandoff),
    ncell(d.signups, d.signups > 0 ? "b" : ""),
    cell(pct(d.conversion), `n${tone ? ` cv-${tone}` : ""}`),
    ncell(d.usersCreated),
  ].join("");

/** LP ファネルの5つの段（期間の合計）。最初の段は「入口」、ほかは前の段に対する割合とバー */
function funnel(total: DailyRow): string {
  const steps = [
    ["LP閲覧", total.landing],
    ["ログイン画面", total.loginView],
    ["認証開始", total.authStart],
    ["成功（新規）", total.okNew],
    ["登録 計", total.signups],
  ] as const;
  return steps
    .map(([label, n], i) => {
      const prev = i > 0 ? steps[i - 1]?.[1] : undefined;
      const rate = prev === undefined ? null : stepRate(n, prev);
      const width = prev === undefined ? (n > 0 ? 100 : 0) : barWidth(rate);
      const tone = i === 0 ? "base" : i === steps.length - 1 ? "meet" : "lamp";
      const note = prev === undefined ? "入口" : `前の段から ${pct(rate)}`;
      return `<div class="card step"><span class="lbl">${escapeHtml(label)}</span><b class="num">${num(n)}</b><span class="track ${tone}" aria-hidden="true"><i class="w${width}"></i></span><span class="note">${escapeHtml(note)}</span></div>`;
    })
    .join("");
}

const stat = (label: string, n: number) => `<div class="card stat"><span class="lbl">${escapeHtml(label)}</span><b class="num${n === 0 ? " z" : ""}">${num(n)}</b></div>`;

const WIDTHS = Array.from({ length: 101 }, (_, i) => `.w${i}{width:${i}%}`).join("");

// 色はここ暇のトークン（apps/web/src/index.css の明るいテーマと夜のテーマ）の値だけを使う（テストで確かめる）。
// 画面の設定（prefers-color-scheme）に合わせて、明るいテーマと夜のテーマを切り替える
const STYLE = `
:root{--bg:#f8f7f6;--surface:#ffffff;--sunken:#f2f1f0;--head:#edebe8;--ink:#23221e;--muted:#6c6961;--bar:#c1bdb7;--line:#d6d3d0;--line-strong:#8c8880;--lamp:#ffcc17;--lamp-line:#d9a90f;--lamp-soft:#fff5d1;--meet:#0f7f85;--meet-ink:#0b6166;--quiet-bg:#edebe8;--quiet-ink:#65625b;--link:#006bb3;--focus:#0077c7;--shadow:0 1px 2px 0 #0303024d;--glow:0 0 0 3px #ffcc1752, 0 4px 16px #ffcc1766;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#1b1a17;--surface:#262521;--sunken:#141311;--head:#2e2c28;--ink:#f2f1f0;--muted:#b3afa8;--bar:#5c5952;--line:#3b3934;--line-strong:#8a857c;--lamp-soft:#3d3520;--meet:#3fb8bf;--meet-ink:#7fd6db;--quiet-bg:#2e2c28;--quiet-ink:#b3afa8;--link:#4da3e8;--focus:#4da3e8;--shadow:0 1px 2px 0 #00000099;--glow:0 0 0 3px #ffcc1740, 0 0 20px #ffcc1759;color-scheme:dark}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.5 system-ui,-apple-system,"Hiragino Sans","Noto Sans JP","Yu Gothic UI",sans-serif;-webkit-text-size-adjust:100%}
a{color:var(--muted);text-decoration:none}
a:hover{color:var(--ink)}
a:focus-visible,summary:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.adm{display:grid;grid-template-columns:240px minmax(0,1fr);min-height:100vh}
aside.rail{border-right:1px solid var(--line)}
nav.side{position:sticky;top:0;max-height:100vh;overflow-y:auto;padding:24px 16px;display:flex;flex-direction:column;gap:4px}
.brand{display:flex;align-items:center;gap:8px;padding:0 12px 20px}
.brand .lamp{width:12px;height:12px;border-radius:50%;background:var(--lamp);box-shadow:var(--glow);flex:none}
.brand b{font-size:18px}
.brand small{font-size:12px;font-weight:700;color:var(--muted)}
nav.side a{padding:11px 12px;border-radius:6px}
nav.side a:hover{background:var(--head)}
.ro{margin-top:24px;padding:12px;border-radius:8px;background:var(--sunken);font-size:12px;color:var(--muted)}
main{min-width:0;padding:24px 32px 48px}
.in{max-width:1120px;display:flex;flex-direction:column;gap:32px}
header.top{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:16px}
h1{margin:0;font-size:24px;line-height:1.25}
.range{margin-top:4px;font-size:13px;color:var(--muted);font-variant-numeric:tabular-nums}
.tools{display:flex;flex-wrap:wrap;align-items:center;gap:16px}
.live{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums}
.live .dot{width:8px;height:8px;border-radius:50%;background:var(--meet);flex:none}
.live .dot.off{background:var(--bar)}
.live a{text-decoration:underline;color:var(--link)}
.seg{display:flex;padding:3px;border-radius:8px;background:var(--sunken)}
.seg a{min-width:52px;height:38px;display:inline-flex;align-items:center;justify-content:center;border-radius:6px;padding:0 8px}
.seg a[aria-current]{background:var(--surface);color:var(--ink);font-weight:700;box-shadow:var(--shadow)}
a.btn{height:44px;display:inline-flex;align-items:center;padding:0 16px;border:1px solid var(--line-strong);border-radius:6px;color:var(--ink);font-weight:700}
section{display:flex;flex-direction:column;gap:12px;min-width:0;scroll-margin-top:16px}
h2{margin:0;font-size:16px;line-height:1.5}
.sh{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:8px}
.aside{font-size:13px;color:var(--muted)}
.aside b{color:var(--ink)}
.card{border-radius:8px;background:var(--surface);box-shadow:var(--shadow)}
.card.tw{padding:8px;overflow-x:auto;-webkit-overflow-scrolling:touch}
.card.tw.flush{padding:0}
.lbl{font-size:12px;font-weight:700;color:var(--muted)}
.num{font-size:32px;line-height:1.25;font-weight:700;font-variant-numeric:tabular-nums}
.num.z{color:var(--muted)}
.users{display:flex;flex-wrap:wrap;gap:16px}
.kpi{flex:2 1 360px;padding:24px;display:flex;flex-direction:column;gap:16px}
.kpi .row{display:flex;align-items:center;justify-content:space-between;gap:12px}
.chip{padding:2px 8px;border-radius:4px;background:var(--lamp-soft);font-size:12px;font-weight:700}
.kpi .big{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px;font-variant-numeric:tabular-nums}
.kpi .big b{font-size:64px;line-height:1;font-weight:700}
.kpi .big b small{font-size:28px}
.kpi .big span{font-size:16px;color:var(--muted)}
.kpi .ever{font-size:13px;color:var(--muted)}
.kpi .ever b{color:var(--ink)}
.stats{flex:3 1 420px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
.stat{padding:16px 20px;display:flex;flex-direction:column}
.track{display:block;height:6px;border-radius:999px;background:var(--sunken);overflow:hidden}
.track i{display:block;height:100%;border-radius:999px;background:var(--lamp)}
.track.base i,.bar i{background:var(--bar)}
.track.meet i{background:var(--meet)}
.kpi .track{height:8px}
.steps{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:16px}
.step{padding:16px 20px;display:flex;flex-direction:column;gap:8px}
.step .note{font-size:12px;color:var(--muted)}
.charts{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(280px,100%),1fr));gap:16px}
figure.chart{margin:0;padding:20px;display:flex;flex-direction:column;gap:16px}
figure.chart figcaption{display:flex;align-items:baseline;justify-content:space-between;gap:8px}
figure.chart figcaption span{font-size:12px;font-weight:700;color:var(--muted)}
figure.chart figcaption b{font-size:20px;font-variant-numeric:tabular-nums}
figure.chart svg{display:block;width:100%;height:auto;overflow:visible}
.chart text{font-size:11px;fill:var(--muted);font-variant-numeric:tabular-nums}
.chart rect.hit{fill:transparent}
.chart g.day:hover rect.hit{fill:var(--sunken)}
.chart .mark{fill:var(--bar)}
.chart.lamp .mark.peak{fill:var(--lamp)}
.chart.meet .mark.peak{fill:var(--meet)}
.grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(420px,100%),1fr));gap:32px 16px;align-items:start}
table.t{width:100%;border-collapse:separate;border-spacing:0;font-size:13px;font-variant-numeric:tabular-nums}
.t th,.t td{padding:10px 12px;border-bottom:1px solid var(--line);white-space:nowrap;font-weight:400;text-align:left}
.t thead th{color:var(--muted);font-size:12px;font-weight:700}
.t tbody tr:last-child th,.t tbody tr:last-child td{border-bottom:0}
.t tfoot th,.t tfoot td{border-bottom:0;border-top:1px solid var(--line-strong);font-weight:700}
.t .n{text-align:right}
.t .z{color:var(--muted)}
.t .b{font-weight:700}
.t .cv-good{color:var(--meet-ink);font-weight:700}
.t .cv-zero,.t .cv-none{color:var(--muted)}
.t .empty{color:var(--muted);text-align:center}
.t .gone{color:var(--muted)}
.t td.bc{width:40%}
table.daily{min-width:980px}
table.daily tbody th,table.daily tfoot th{position:sticky;left:0;background:var(--surface);z-index:1}
table.recent{min-width:560px}
.bar{display:block;height:6px;border-radius:999px;background:var(--sunken);overflow:hidden}
.bar i{display:block;height:100%;border-radius:999px}
code{padding:2px 6px;border-radius:4px;background:var(--head);font-size:12px}
.st{padding:2px 8px;border-radius:4px;background:var(--quiet-bg);color:var(--quiet-ink);font-size:12px}
details.memo{padding:4px 16px;border-radius:8px;background:var(--sunken);font-size:13px;color:var(--muted)}
details.memo summary{padding:12px 0;font-weight:700;cursor:pointer}
details.memo ul{margin:0;padding:0 0 16px 20px;display:flex;flex-direction:column;gap:4px}
${WIDTHS}
@keyframes rise{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
@keyframes grow{from{transform:scaleY(0)}to{transform:none}}
@keyframes grow-x{from{transform:scaleX(0)}to{transform:none}}
.num,.kpi .big b,figure.chart figcaption b,.t td.n{animation:rise .5s ease-out both}
.chart .mark{transform-box:fill-box;transform-origin:bottom;animation:grow .6s ease-out both}
.track i,.bar i{transform-origin:left;animation:grow-x .6s ease-out both}
@media (prefers-reduced-motion:reduce){
.num,.kpi .big b,figure.chart figcaption b,.t td.n,.chart .mark,.track i,.bar i{animation:none}
}
@media (max-width:760px){
.adm{grid-template-columns:minmax(0,1fr)}
aside.rail{border-right:0;border-bottom:1px solid var(--line)}
nav.side{position:static;max-height:none;flex-direction:row;align-items:center;overflow-x:auto;white-space:nowrap;padding:12px 16px}
.brand{padding:0 12px 0 0}
nav.side a{padding:8px 10px}
.ro{display:none}
main{padding:20px 16px 40px}
.in{gap:28px}
.kpi{padding:20px}
.kpi .big b{font-size:48px}
.stats{flex-basis:100%;gap:8px}
.stat{padding:12px}
.steps{grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px}
.step{padding:12px}
.num{font-size:24px}
}
`;

/** 自動更新。auto＝60秒ごとに読み直すか、clock＝最終更新の時刻（日本時間 HH:MM:SS） */
export type LiveOptions = { auto: boolean; clock: string };

/** 管理画面の URL（期間と自動更新の指定を残す） */
const adminUrl = (period: AdminPeriod, auto: boolean) => `${ADMIN_PATH}?days=${period}${auto ? "" : "&amp;auto=0"}`;

function liveStatus(period: AdminPeriod, live: LiveOptions): string {
  const clock = escapeHtml(live.clock);
  return live.auto
    ? `<div class="live"><span class="dot" aria-hidden="true"></span><span>${clock} 更新・${AUTO_REFRESH_SECONDS}秒ごと</span><a href="${adminUrl(period, false)}">自動更新を止める</a></div>`
    : `<div class="live"><span class="dot off" aria-hidden="true"></span><span>${clock} 更新・自動更新は止めています</span><a href="${adminUrl(period, true)}">自動更新を始める</a></div>`;
}

const periodLinks = (period: AdminPeriod, auto: boolean) =>
  `<nav class="seg" aria-label="期間">${ADMIN_PERIODS.map((p) => `<a href="${adminUrl(p, auto)}"${p === period ? ' aria-current="page"' : ""}>${p}日</a>`).join("")}</nav>`;

export function renderDashboard(d: Dashboard & { days: string[] }, period: AdminPeriod, nonce: string, live: LiveOptions): string {
  const t = d.totals;
  const withFriendsRate = percent(t.withFriends, t.active);
  const kpiValue = withFriendsRate === null ? "—" : `${num(Math.round(withFriendsRate))}<small>%</small>`;

  const users = `<div class="users">
<div class="card kpi">
<div class="row"><span class="lbl">KPI「友達がいる」</span><span class="chip">有効 ${num(t.active)}人のうち</span></div>
<div class="big"><b>${kpiValue}</b><span>${num(t.withFriends)}人に今、友達がいる</span></div>
<span class="track" role="img" aria-label="${escapeHtml(`有効${num(t.active)}人のうち${num(t.withFriends)}人`)}"><i class="w${barWidth(t.withFriends, t.active)}"></i></span>
<div class="ever">一度でも友達ができた人：<b>${num(t.everFriend)}人</b></div>
</div>
<div class="stats">${stat("総ユーザー", t.total)}${stat("有効", t.active)}${stat("退会", t.withdrawn)}${d.windows.map((w) => stat(`新規・${w.label}`, w.n)).join("")}</div>
</div>`;

  const periodRate = d.dailyTotal.conversion;
  const daily = table(
    DAILY_COLS,
    [...d.daily].reverse().map((r) => `<tr>${dailyCells(r, dayLabel(r.day), conversionTone(r.conversion, periodRate))}</tr>`),
    { foot: `<tr>${dailyCells(d.dailyTotal, "合計", "")}</tr>`, cls: "daily" },
  );

  const p = d.providerTotal;
  const returned = p.okNew + p.okExisting + p.fail;
  const providerCells = (r: ProviderRow, label: string, total: boolean) =>
    `${rowHead(label)}${ncell(r.authStart)}${ncell(r.okNew)}${ncell(r.okExisting)}${ncell(r.fail)}${cell(
      pct(r.failRate),
      `n${!total && r.failRate !== null && p.failRate !== null && r.failRate > p.failRate ? " b" : ""}`,
    )}`;
  const providers = table(
    [["方法"], ["認証開始", true], ["成功（新規）", true], ["成功（既存）", true], ["失敗", true], ["失敗率", true]],
    d.providers.map((r) => `<tr>${providerCells(r, providerName(r.provider), false)}</tr>`),
    { foot: `<tr>${providerCells(p, "合計", true)}</tr>` },
  );
  const failDetails = table(
    [["方法"], ["失敗の理由"], ["件数", true]],
    d.failDetails.map((f) => `<tr>${rowHead(providerName(f.provider))}<td><code>${escapeHtml(f.detail)}</code></td>${ncell(f.n)}</tr>`),
  );
  const browsers = table(
    [["ブラウザ"], ["ログイン画面", true], ["認証開始", true], ["成功", true], ["失敗", true]],
    d.browsers.map((b) => `<tr>${rowHead(b.browser)}${ncell(b.loginView)}${ncell(b.authStart)}${ncell(b.ok)}${ncell(b.fail)}</tr>`),
  );
  const hosts = table(
    [["「other」のドメイン（上位）"], ["閲覧", true]],
    d.hosts.map((h) => `<tr>${rowHead(h.host || "（上限を超えた分）")}${ncell(h.views)}</tr>`),
  );

  const recent = table(
    [["登録（日本時間）"], ["表示名"], ["友達", true], ["来た元（signup_src）"], ["状態"]],
    d.recent.map(
      (u) =>
        `<tr>${cell(u.createdAt.slice(5).replace("-", "/"), "z")}${rowHead(u.withdrawn ? "（退会）" : (u.displayName ?? "（未設定）"), u.withdrawn || u.displayName === null ? "gone" : "")}${cell(
          u.friends,
          `n${u.friends > 0 ? " b" : " z"}`,
        )}${cell(u.signupSrc ?? "unknown")}<td>${u.withdrawn ? '<span class="st">退会</span>' : "利用中"}</td></tr>`,
    ),
    { cls: "recent" },
  );

  const series = (pick: (r: DailyRow) => number) => d.daily.map((r) => ({ day: r.day, n: pick(r) }));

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
<div class="adm">
<aside class="rail">
<nav class="side" aria-label="この画面の中">
<div class="brand"><span class="lamp" aria-hidden="true"></span><b>ここ暇</b><small>管理</small></div>
<a href="#users">利用者</a><a href="#funnel">LPファネル</a><a href="#trend">日別の推移</a><a href="#sources">流入元</a><a href="#login">ログイン</a><a href="#signup-src">登録の来た元</a><a href="#recent">直近の登録</a>
<div class="ro">読み取り専用<br>本番の D1 をそのまま読んだ数</div>
</nav>
</aside>
<main>
<div class="in">

<header class="top">
<div><h1>ダッシュボード</h1><div class="range">${escapeHtml(rangeLabel(d.days))}（日本時間）</div></div>
<div class="tools">
${liveStatus(period, live)}
${periodLinks(period, live.auto)}
<a class="btn" href="${adminUrl(period, live.auto)}">今すぐ更新</a>
</div>
</header>

<section id="users">
<h2>利用者</h2>
${users}
</section>

<section id="funnel">
${sectionHead("LPファネル", `LP閲覧から登録まで <b>${pct(periodRate)}</b>`)}
<div class="steps">${funnel(d.dailyTotal)}</div>
</section>

<section id="trend">
<h2>日別の推移</h2>
<div class="charts">
${dailyBarChart({ label: "LP閲覧", tone: "lamp", points: series((r) => r.landing) })}
${dailyBarChart({ label: "ログイン画面", tone: "lamp", points: series((r) => r.loginView) })}
${dailyBarChart({ label: "登録 計", tone: "meet", points: series((r) => r.signups) })}
</div>
${card(daily, "flush")}
</section>

<div class="grid2">

<section id="sources">
${sectionHead("流入元", `LP閲覧 ${num(sum(d.sources))}`)}
${card(shareTable(["来た元", "閲覧"], d.sources))}
${card(hosts)}
</section>

<section id="login">
${sectionHead("ログイン", `失敗率 <b>${pct(p.failRate)}</b>（${num(p.fail)} / ${num(returned)}）`)}
${card(providers)}
${card(failDetails)}
</section>

<section id="login-from">
${sectionHead("ログイン画面の来た元", `表示 ${num(sum(d.loginFrom))}`)}
${card(shareTable(["from", "表示"], d.loginFrom))}
</section>

<section id="browsers">
<h2>ブラウザごと</h2>
${card(browsers)}
</section>

<section id="signup-src">
${sectionHead("登録の来た元（期間）", `${num(sum(d.srcInPeriod))}人`)}
${card(shareTable(["signup_src", "人数"], d.srcInPeriod))}
</section>

<section id="signup-src-all">
${sectionHead("登録の来た元（全期間）", `${num(sum(d.srcAllTime))}人`)}
${card(shareTable(["signup_src", "人数"], d.srcAllTime))}
</section>

</div>

<section id="recent">
${sectionHead("直近の登録", "新しい順・signup_src は 12/05 から記録")}
${card(recent)}
</section>

<details class="memo">
<summary>数え方のメモ</summary>
<ul>
<li>「友達がいる」は、有効な人のうち、今いる友達（退会した人を除く）が1人以上の人。KPI「友達がいる新規」の7日のコホートの率は、この画面では出さない（T-100 の SQL）。</li>
<li>「一度でも友達ができた」は first_friend_at がある有効な人（2026-12-05 から記録）。新規は退会した人も含む。</li>
<li>LP閲覧・ガチャ閲覧は landing_daily_counts、ログイン画面〜失敗は login_funnel_daily_counts、登録は signup_daily_counts（LP等＝other、招待＝handoff）。「users 新規」は users の作成日（突き合わせ用）。</li>
<li>転換率は 登録 計 ÷ LP閲覧。緑青の太字の日は期間の合計の転換率以上、補足の色は 0.0% と LP閲覧が0（—）の日。ボットと、同じ IP の数え過ぎは数えていない。</li>
<li>LPファネルの「前の段から」は、ひとつ前の段に対する割合。登録 計は招待からの登録も含むので、100% を超えることがある。</li>
<li>失敗率は 失敗 ÷ 戻ってきた数（成功＋失敗）。太字は、合計の失敗率より高い方法。</li>
<li>日別の推移は古い日が左。色の付いた棒は、期間でいちばん多い日。棒にカーソルを合わせると、その日の数が出る。</li>
<li>signup_src は 2026-12-05 から記録（それより前の人は unknown）。退会した人も含む。</li>
</ul>
</details>

</div>
</main>
</div>
</body>
</html>`;
}
