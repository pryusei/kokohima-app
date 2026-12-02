import { describe, expect, it } from "vitest";
import { advance, canDraw, currentStage, IDLE, MAX_TOTAL_MS, planStages, skip, startMotion, totalMs, type Motion } from "./stages";

// 抽選の演出の段（docs/specs/T-84-gacha.md「振る舞い 2b.」、長さは docs/specs/T-86-gacha-spin.md 決めたこと5）

const run = (m: Motion) => {
  const seen: string[] = [];
  let cur = m;
  while (cur.playing) {
    seen.push(currentStage(cur)?.name ?? "");
    cur = advance(cur);
  }
  return seen;
};

describe("演出の段", () => {
  it("1回目は「回す→溜め→ドン」で、ふつうもレアも合わせて1.2秒以内（レアは溜めが長い）", () => {
    expect(MAX_TOTAL_MS).toEqual({ first: 1200, repeat: 500 });
    for (const rare of [false, true]) {
      const stages = planStages({ rare, kind: "first", reducedMotion: false });
      expect(stages.map((s) => s.name)).toEqual(["spin", "hold", "don"]);
      expect(totalMs(stages)).toBeLessThanOrEqual(MAX_TOTAL_MS.first);
      expect(run(startMotion(stages))).toEqual(["spin", "hold", "don"]);
    }
    const hold = (rare: boolean) => planStages({ rare, kind: "first", reducedMotion: false }).find((s) => s.name === "hold")?.ms ?? 0;
    expect(hold(true)).toBeGreaterThan(hold(false));
  });

  it("2回目から（もう一回引く）は0.5秒の短い形。レアでも同じ長さ", () => {
    for (const rare of [false, true]) {
      const stages = planStages({ rare, kind: "repeat", reducedMotion: false });
      expect(stages.map((s) => s.name)).toEqual(["spin", "hold", "don"]);
      expect(totalMs(stages)).toBeLessThanOrEqual(MAX_TOTAL_MS.repeat);
      expect(totalMs(stages)).toBe(500);
    }
  });

  it("スキップで、どの段からもすぐ「ドン」の最後の形（idle）になる", () => {
    const m = startMotion(planStages({ rare: true, kind: "first", reducedMotion: false }));
    let checked = 0;
    for (let cur = m; cur.playing; cur = advance(cur)) {
      expect(skip(cur)).toEqual(IDLE);
      checked++;
    }
    expect(checked).toBe(3);
    expect(skip(IDLE)).toEqual(IDLE);
  });

  it("演出のあいだは次の抽選を始めない", () => {
    const m = startMotion(planStages({ rare: false, kind: "first", reducedMotion: false }));
    expect(canDraw(m)).toBe(false);
    expect(canDraw(advance(m))).toBe(false);
    expect(canDraw(advance(advance(m)))).toBe(false);
    expect(canDraw(advance(advance(advance(m))))).toBe(true);
    expect(canDraw(IDLE)).toBe(true);
  });

  it("/gacha/r/<id> を直接開いたときはドンの段だけ（約300ms）。レアでも同じ", () => {
    for (const rare of [false, true]) {
      expect(planStages({ rare, kind: "direct", reducedMotion: false })).toEqual([{ name: "don", ms: 300 }]);
    }
  });

  it("動きを減らす設定では段を飛ばして、すぐ結果", () => {
    for (const rare of [false, true])
      for (const kind of ["first", "repeat", "direct"] as const) {
        const stages = planStages({ rare, kind, reducedMotion: true });
        expect(stages).toEqual([]);
        expect(startMotion(stages)).toEqual(IDLE);
      }
  });
});
