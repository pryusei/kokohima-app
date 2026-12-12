import { describe, expect, it } from "vitest";
import { dailyBarChart, monthDay, xLabelIndexes } from "./chart";

// 日別の推移のグラフ（docs/specs/T-121-admin-redesign.md 決めたこと6）

const points = [
  { day: "2026-12-09", n: 300 },
  { day: "2026-12-10", n: 0 },
  { day: "2026-12-11", n: 184 },
];

/** 棒の高さ（path の d の縦の位置のうち、いちばん下といちばん上の差） */
const heights = (svg: string) =>
  [...svg.matchAll(/<path class="mark[^"]*" d="([^"]+)"/g)].map((m) => {
    const ys: number[] = [];
    for (const [, cmd, args] of (m[1] ?? "").matchAll(/([MVHQZ])([^MVHQZ]*)/g)) {
      const n = (args ?? "").trim().split(/\s+/).filter(Boolean).map(Number);
      if (cmd === "V") ys.push(...n);
      if (cmd === "M") ys.push(n[1] ?? 0);
      if (cmd === "Q") ys.push(n[1] ?? 0, n[3] ?? 0);
    }
    return Math.round((Math.max(...ys) - Math.min(...ys)) * 10) / 10;
  });

describe("軸と日付", () => {
  it("横軸の日付は、最初・まん中・最後（2日以下なら全部）", () => {
    expect(xLabelIndexes(0)).toEqual([]);
    expect(xLabelIndexes(2)).toEqual([0, 1]);
    expect(xLabelIndexes(7)).toEqual([0, 3, 6]);
    expect(xLabelIndexes(90)).toEqual([0, 44, 89]);
  });

  it("日付は MM/DD", () => {
    expect(monthDay("2026-12-05")).toBe("12/05");
  });
});

describe("棒グラフ", () => {
  const svg = dailyBarChart({ label: "LP閲覧", tone: "lamp", points });

  it("日ごとに1本。いちばん多い日だけ色を付け、0 の日も低い棒を描く", () => {
    expect(svg.match(/<g class="day">/g)).toHaveLength(3);
    expect([...svg.matchAll(/<path class="(mark[^"]*)"/g)].map((m) => m[1])).toEqual(["mark peak", "mark", "mark"]);
    // いちばん多い日は棒の範囲の8割。ほかはそれに比べた高さ。0 は 2
    const [peak, zero, other] = heights(svg);
    expect(peak).toBeCloseTo(99.2, 0);
    expect(zero).toBe(2);
    expect(other).toBeCloseTo((99.2 * 184) / 300, 0);
  });

  it("同じ数でいちばん多い日が2つあれば、両方に色を付ける", () => {
    const tie = dailyBarChart({ label: "x", tone: "meet", points: [...points, { day: "2026-12-12", n: 300 }] });
    expect(tie.match(/mark peak/g)).toHaveLength(2);
  });

  it("どの日もカーソルで日付と数が出る。14日までは棒の上に数を書く", () => {
    expect(svg).toContain("<title>12/09：LP閲覧 300</title>");
    expect(svg).toContain("<title>12/10：LP閲覧 0</title>");
    expect([...svg.matchAll(/<text class="val"[^>]*>([^<]+)<\/text>/g)].map((m) => m[1])).toEqual(["300", "0", "184"]);
    const long = dailyBarChart({ label: "x", tone: "lamp", points: Array.from({ length: 30 }, (_, i) => ({ day: `2026-11-${String(i + 1).padStart(2, "0")}`, n: i })) });
    expect(long).not.toContain('class="val"');
    expect(long.match(/<title>/g)).toHaveLength(30);
  });

  it("見出しは名前と期間の合計。読み上げには合計と最も多い日", () => {
    expect(svg).toContain('<figure class="card chart lamp"><figcaption><span>LP閲覧</span><b>484</b></figcaption>');
    expect(svg).toContain('role="img" aria-label="LP閲覧の日別。合計 484、最も多い日は 12/09 の 300"');
  });

  it("横軸は MM/DD の3つ", () => {
    expect([...svg.matchAll(/<text class="xtick"[^>]*>([^<]+)<\/text>/g)].map((m) => m[1])).toEqual(["12/09", "12/10", "12/11"]);
  });

  it("中身がない期間でも描ける（色の棒なし、低い棒だけ）", () => {
    const empty = dailyBarChart({ label: "登録 計", tone: "meet", points: points.map((p) => ({ ...p, n: 0 })) });
    expect(empty).not.toContain("peak");
    expect(heights(empty)).toEqual([2, 2, 2]);
    expect(empty).toContain('aria-label="登録 計の日別。合計 0"');
  });

  it("style 属性・スクリプトを使わない。名前はエスケープする", () => {
    const s = dailyBarChart({ label: "<b>", tone: "lamp", points });
    expect(s).not.toMatch(/\sstyle=|<script|\son\w+=/);
    expect(s).toContain("&lt;b&gt;");
    expect(s).not.toContain("<b><");
  });
});
