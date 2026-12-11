import { describe, expect, it } from "vitest";
import { dailyBarChart, niceMax, xLabelIndexes } from "./chart";

// 日別の推移のグラフ（docs/specs/T-120-admin-ui.md 決めたこと8）

const points = [
  { day: "2026-12-09", n: 300 },
  { day: "2026-12-10", n: 0 },
  { day: "2026-12-11", n: 184 },
];

describe("軸", () => {
  it("縦軸の上端は 1・2・5 × 10^k で、いちばん大きい数以上。0 なら 1", () => {
    expect([0, 1, 3, 7, 10, 11, 184, 367, 3687].map(niceMax)).toEqual([1, 1, 5, 10, 10, 20, 200, 500, 5000]);
  });

  it("横軸の日付は、最初・まん中・最後（2日以下なら全部）", () => {
    expect(xLabelIndexes(0)).toEqual([]);
    expect(xLabelIndexes(2)).toEqual([0, 1]);
    expect(xLabelIndexes(7)).toEqual([0, 3, 6]);
    expect(xLabelIndexes(90)).toEqual([0, 44, 89]);
  });
});

describe("棒グラフ", () => {
  const svg = dailyBarChart({ id: "t", label: "LP閲覧", tone: "lamp", points });

  it("日ごとに1本。0 の日は棒を描かず、どの日もカーソルで日付と数が出る", () => {
    expect(svg.match(/<g class="day">/g)).toHaveLength(3);
    expect(svg.match(/<path class="mark"/g)).toHaveLength(2);
    expect(svg).toContain("<title>2026-12-09：LP閲覧 300</title>");
    expect(svg).toContain("<title>2026-12-10：LP閲覧 0</title>");
  });

  it("見出しは名前と期間の合計。読み上げには合計と最も多い日", () => {
    expect(svg).toContain('<figure class="chart lamp"><figcaption id="t"><span class="key" aria-hidden="true"></span>LP閲覧<b>484</b></figcaption>');
    expect(svg).toContain('role="img" aria-labelledby="t-desc"><desc id="t-desc">LP閲覧の日別。期間の合計 484、最も多い日は 2026-12-09 の 300</desc>');
  });

  it("縦軸は1つ（0・中・上端の目盛り）。横軸は月-日", () => {
    expect([...svg.matchAll(/<text class="ytick"[^>]*>([^<]+)<\/text>/g)].map((m) => m[1])).toEqual(["0", "250", "500"]);
    expect([...svg.matchAll(/<text class="xtick"[^>]*>([^<]+)<\/text>/g)].map((m) => m[1])).toEqual(["12-09", "12-10", "12-11"]);
  });

  it("中身がない期間でも描ける（棒なし、上端は1）", () => {
    const empty = dailyBarChart({ id: "e", label: "登録 計", tone: "meet", points: points.map((p) => ({ ...p, n: 0 })) });
    expect(empty).not.toContain('class="mark"');
    expect(empty).toContain("期間の合計 0</desc>");
    expect([...empty.matchAll(/<text class="ytick"[^>]*>([^<]+)<\/text>/g)].map((m) => m[1])).toEqual(["0", "1"]);
  });

  it("style 属性・スクリプトを使わない。名前はエスケープする", () => {
    const s = dailyBarChart({ id: "x", label: "<b>", tone: "lamp", points });
    expect(s).not.toMatch(/\sstyle=|<script|\son\w+=/);
    expect(s).toContain("&lt;b&gt;");
    expect(s).not.toContain("<b><");
  });
});
