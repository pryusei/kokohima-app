import { describe, expect, it } from "vitest";
import { advance, canDraw, currentStage, IDLE, MAX_TOTAL_MS, planStages, skip, startMotion, totalMs, type Motion } from "./stages";

// 抽選の演出の段（docs/specs/T-84-gacha.md「振る舞い 2b.」「テスト計画」）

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
  it("ふつうは「回す→溜め→ドン」で、合わせて1.3秒以内", () => {
    const stages = planStages({ rare: false, first: false, reducedMotion: false });
    expect(stages.map((s) => s.name)).toEqual(["spin", "hold", "don"]);
    expect(totalMs(stages)).toBeLessThanOrEqual(MAX_TOTAL_MS.normal);
    expect(totalMs(stages)).toBe(1300);
    expect(run(startMotion(stages))).toEqual(["spin", "hold", "don"]);
  });

  it("レアも同じ段で、合わせて2秒以内（溜めとドンが少し長い）", () => {
    const stages = planStages({ rare: true, first: false, reducedMotion: false });
    expect(stages.map((s) => s.name)).toEqual(["spin", "hold", "don"]);
    expect(totalMs(stages)).toBeLessThanOrEqual(MAX_TOTAL_MS.rare);
    expect(totalMs(stages)).toBeGreaterThan(totalMs(planStages({ rare: false, first: false, reducedMotion: false })));
    expect(MAX_TOTAL_MS).toEqual({ normal: 1300, rare: 2000 });
  });

  it("スキップで、どの段からもすぐ「ドン」の最後の形（idle）になる", () => {
    const m = startMotion(planStages({ rare: true, first: false, reducedMotion: false }));
    let checked = 0;
    for (let cur = m; cur.playing; cur = advance(cur)) {
      expect(skip(cur)).toEqual(IDLE);
      checked++;
    }
    expect(checked).toBe(3);
    expect(skip(IDLE)).toEqual(IDLE);
  });

  it("演出のあいだは次の抽選を始めない", () => {
    const m = startMotion(planStages({ rare: false, first: false, reducedMotion: false }));
    expect(canDraw(m)).toBe(false);
    expect(canDraw(advance(m))).toBe(false);
    expect(canDraw(advance(advance(m)))).toBe(false);
    expect(canDraw(advance(advance(advance(m))))).toBe(true);
    expect(canDraw(IDLE)).toBe(true);
  });

  it("はじめて開いたときはドンの段だけ（約300ms）。レアでも同じ", () => {
    for (const rare of [false, true]) {
      const stages = planStages({ rare, first: true, reducedMotion: false });
      expect(stages).toEqual([{ name: "don", ms: 300 }]);
    }
  });

  it("動きを減らす設定では段を飛ばして、すぐ結果", () => {
    for (const rare of [false, true])
      for (const first of [false, true]) {
        const stages = planStages({ rare, first, reducedMotion: true });
        expect(stages).toEqual([]);
        expect(startMotion(stages)).toEqual(IDLE);
      }
  });
});
