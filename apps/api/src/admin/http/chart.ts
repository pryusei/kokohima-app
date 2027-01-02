// 管理画面の日別の推移のグラフ（docs/specs/T-121-admin-redesign.md 決めたこと6）。
// スクリプトは使わず、SVG をサーバーで描く。CSP は nonce の style だけなので、色と形は style のクラスで付け、style 属性は使わない。
// 1つのグラフに1つの数だけ。数の大きさが違う LP閲覧・ログイン画面・登録は、同じ横軸の別のグラフに並べる

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c] ?? c);
const num = (n: number) => n.toLocaleString("en-US");
const f = (n: number) => String(Math.round(n * 10) / 10);

export type SeriesPoint = { day: string; n: number };

/** `YYYY-MM-DD` を `MM/DD` にする */
export const monthDay = (day: string) => day.slice(5).replace("-", "/");

/** 横軸に日付を出す位置（最初・まん中・最後。日が1〜2日なら全部） */
export function xLabelIndexes(count: number): number[] {
  if (count <= 0) return [];
  if (count <= 2) return Array.from({ length: count }, (_, i) => i);
  return [0, Math.floor((count - 1) / 2), count - 1];
}

/** 棒の上に数を書くのは、この日数まで（それより多いと重なるので、カーソルの title だけにする） */
export const VALUE_LABEL_MAX_DAYS = 14;

const W = 320;
const H = 150;
const TOP = 4;
const BOTTOM = 22;
const PH = H - TOP - BOTTOM;
/** いちばん多い日の棒の高さ（棒の範囲に対する割合。上に数を書く余白を残す） */
const PEAK_RATIO = 0.8;
/** 0 の日も、2 の高さの棒を描く（日があることがわかるように） */
const STUB = 2;

/** 上の角だけ丸めた棒の path（幅が細いとき・低いときは丸めない） */
function barPath(x: number, y: number, w: number, h: number): string {
  const r = Math.min(4, w / 2, h);
  if (r < 1) return `M${f(x)} ${f(y + h)}V${f(y)}H${f(x + w)}V${f(y + h)}Z`;
  return `M${f(x)} ${f(y + h)}V${f(y + r)}Q${f(x)} ${f(y)} ${f(x + r)} ${f(y)}H${f(x + w - r)}Q${f(x + w)} ${f(y)} ${f(x + w)} ${f(y + r)}V${f(y + h)}Z`;
}

/**
 * 日別の棒グラフ（古い日が左）。いちばん多い日の棒だけを tone の色にし、ほかの日は静かな灰色にする。
 * 棒にカーソルを合わせると、その日の日付と数を出す（SVG の title。スクリプトなし）。
 * 数そのものは下の日別の表にある（グラフは表の代わりにしない）
 */
export function dailyBarChart(opts: { label: string; tone: "lamp" | "meet"; points: readonly SeriesPoint[] }): string {
  const { label, tone, points } = opts;
  const max = Math.max(0, ...points.map((p) => p.n));
  const band = points.length > 0 ? W / points.length : W;
  const gap = Math.min(8, band * 0.25);
  const bw = Math.max(1, band - gap);
  const showValues = points.length <= VALUE_LABEL_MAX_DAYS;
  const base = TOP + PH;

  const bars = points
    .map((p, i) => {
      const x = i * band + gap / 2;
      const h = max > 0 && p.n > 0 ? Math.max(STUB, (p.n / max) * PH * PEAK_RATIO) : STUB;
      const peak = max > 0 && p.n === max;
      const value = showValues ? `<text class="val" x="${f(x + bw / 2)}" y="${f(base - h - 4)}" text-anchor="middle">${num(p.n)}</text>` : "";
      return `<g class="day"><title>${esc(`${monthDay(p.day)}：${label} ${num(p.n)}`)}</title><rect class="hit" x="${f(i * band)}" y="${TOP}" width="${f(band)}" height="${PH}"/><path class="mark${peak ? " peak" : ""}" d="${barPath(x, base - h, bw, h)}"/>${value}</g>`;
    })
    .join("");

  const xLabels = xLabelIndexes(points.length)
    .map((i) => {
      const p = points[i];
      if (!p) return "";
      const anchor = points.length > 2 ? (i === 0 ? "start" : i === points.length - 1 ? "end" : "middle") : "middle";
      const x = anchor === "start" ? i * band + gap / 2 : anchor === "end" ? (i + 1) * band - gap / 2 : (i + 0.5) * band;
      return `<text class="xtick" x="${f(x)}" y="${H - 4}" text-anchor="${anchor}">${esc(monthDay(p.day))}</text>`;
    })
    .join("");

  const total = points.reduce((a, p) => a + p.n, 0);
  const peak = points.reduce<SeriesPoint | null>((a, p) => (p.n > 0 && (a === null || p.n > a.n) ? p : a), null);
  const alt = `${label}の日別。合計 ${num(total)}${peak ? `、最も多い日は ${monthDay(peak.day)} の ${num(peak.n)}` : ""}`;

  return `<figure class="card chart ${tone}"><figcaption><span>${esc(label)}</span><b>${num(total)}</b></figcaption><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(alt)}">${bars}${xLabels}</svg></figure>`;
}
