// 管理画面の日別の推移のグラフ（docs/specs/T-120-admin-ui.md 決めたこと8）。
// スクリプトは使わず、SVG をサーバーで描く。CSP は nonce の style だけなので、色と形は style のクラスで付け、style 属性は使わない。
// 1つのグラフに1つの数だけ（縦軸は1つ）。数の大きさが違う LP閲覧・ログイン画面・登録は、同じ横軸の別のグラフに並べる

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c] ?? c);
const num = (n: number) => n.toLocaleString("en-US");
const f = (n: number) => String(Math.round(n * 10) / 10);

export type SeriesPoint = { day: string; n: number };

/** 縦軸の上端（1・2・5 × 10^k の、max 以上でいちばん小さい値。max が0なら1） */
export function niceMax(max: number): number {
  if (max <= 0) return 1;
  const base = 10 ** Math.floor(Math.log10(max));
  for (const m of [1, 2, 5, 10]) if (m * base >= max) return m * base;
  return 10 * base;
}

/** 横軸に日付を出す位置（最初・まん中・最後。日が1〜2日なら全部） */
export function xLabelIndexes(count: number): number[] {
  if (count <= 0) return [];
  if (count <= 2) return Array.from({ length: count }, (_, i) => i);
  return [0, Math.floor((count - 1) / 2), count - 1];
}

const W = 360;
const H = 168;
const M = { top: 10, right: 6, bottom: 22, left: 40 };
const PW = W - M.left - M.right;
const PH = H - M.top - M.bottom;

/** 上の角だけ丸めた棒の path（幅が細いときは丸めない） */
function barPath(x: number, y: number, w: number, h: number): string {
  const r = Math.min(4, w / 2, h);
  if (r < 1) return `M${f(x)} ${f(y + h)}V${f(y)}H${f(x + w)}V${f(y + h)}Z`;
  return `M${f(x)} ${f(y + h)}V${f(y + r)}Q${f(x)} ${f(y)} ${f(x + r)} ${f(y)}H${f(x + w - r)}Q${f(x + w)} ${f(y)} ${f(x + w)} ${f(y + r)}V${f(y + h)}Z`;
}

/**
 * 日別の棒グラフ（古い日が左）。棒にカーソルを合わせると、その日の日付と数を出す（SVG の title。スクリプトなし）。
 * 数そのものは下の日別の表にある（グラフは表の代わりにしない）
 */
export function dailyBarChart(opts: { id: string; label: string; tone: "lamp" | "meet"; points: readonly SeriesPoint[] }): string {
  const { id, label, tone, points } = opts;
  const max = Math.max(0, ...points.map((p) => p.n));
  const top = niceMax(max);
  const y = (n: number) => M.top + PH - (n / top) * PH;
  const band = points.length > 0 ? PW / points.length : PW;
  const gap = band >= 4 ? 2 : 0;
  const bw = Math.max(1, band - gap);

  const grid = [0, top / 2, top]
    .map((v) => {
      const yy = f(y(v));
      const text = Number.isInteger(v) ? num(v) : "";
      return `<line class="grid${v === 0 ? " base" : ""}" x1="${M.left}" x2="${W - M.right}" y1="${yy}" y2="${yy}"/>${text ? `<text class="ytick" x="${M.left - 6}" y="${yy}" dy="0.32em" text-anchor="end">${text}</text>` : ""}`;
    })
    .join("");

  const bars = points
    .map((p, i) => {
      const x = M.left + i * band + gap / 2;
      const h = (p.n / top) * PH;
      const mark = p.n > 0 ? `<path class="mark" d="${barPath(x, M.top + PH - h, bw, h)}"/>` : "";
      return `<g class="day"><title>${esc(`${p.day}：${label} ${num(p.n)}`)}</title><rect class="hit" x="${f(M.left + i * band)}" y="${M.top}" width="${f(band)}" height="${PH}"/>${mark}</g>`;
    })
    .join("");

  const xLabels = xLabelIndexes(points.length)
    .map((i) => {
      const p = points[i];
      if (!p) return "";
      const anchor = points.length > 2 ? (i === 0 ? "start" : i === points.length - 1 ? "end" : "middle") : "middle";
      const x = anchor === "start" ? M.left + i * band : anchor === "end" ? M.left + (i + 1) * band : M.left + (i + 0.5) * band;
      return `<text class="xtick" x="${f(x)}" y="${H - 6}" text-anchor="${anchor}">${esc(p.day.slice(5))}</text>`;
    })
    .join("");

  const total = points.reduce((a, p) => a + p.n, 0);
  const peak = points.reduce<SeriesPoint | null>((a, p) => (p.n > 0 && (a === null || p.n > a.n) ? p : a), null);
  const summary = `${label}の日別。期間の合計 ${num(total)}${peak ? `、最も多い日は ${peak.day} の ${num(peak.n)}` : ""}`;

  return `<figure class="chart ${tone}"><figcaption id="${esc(id)}"><span class="key" aria-hidden="true"></span>${esc(label)}<b>${num(total)}</b></figcaption><svg viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="${esc(id)}-desc"><desc id="${esc(id)}-desc">${esc(summary)}</desc>${grid}${bars}${xLabels}</svg></figure>`;
}
