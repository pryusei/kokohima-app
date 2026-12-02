import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createSound, donSounds, MASTER_GAIN, toneSequence, type Tone } from "./sound";

// 効果音（docs/specs/T-84-gacha.md「振る舞い 2b.」「テスト計画」）

/** AudioContext の偽物。作った数と、鳴らした音（オシレーターの周波数）を記録する */
function fakeAudio() {
  const made: FakeContext[] = [];
  const started: number[] = [];
  class FakeContext {
    currentTime = 0;
    destination = {};
    constructor() {
      made.push(this);
    }
    resume = vi.fn(async () => undefined);
    createGain() {
      return { gain: { value: 1, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: vi.fn((n: unknown) => n) };
    }
    createOscillator() {
      let freq = 0;
      return {
        type: "sine",
        frequency: { setValueAtTime: (f: number) => (freq = f), exponentialRampToValueAtTime: vi.fn() },
        connect: (n: unknown) => n,
        start: () => started.push(freq),
        stop: vi.fn(),
      };
    }
  }
  return { made, started, ctor: FakeContext as unknown as new () => AudioContext };
}

describe("効果音", () => {
  it("既定で切。入にするまで AudioContext を作らず、鳴らさない", () => {
    const a = fakeAudio();
    const sound = createSound(() => a.ctor);
    expect(sound.on).toBe(false);
    sound.play("don");
    sound.play("rare");
    expect(a.made).toHaveLength(0);
    expect(a.started).toEqual([]);
    expect(sound.toggle()).toBe(true);
    expect(a.made).toHaveLength(1);
    sound.play("don");
    expect(a.started).toEqual([523, 659, 784]);
    // 切に戻すと鳴らさない。もう一度入にしても AudioContext は1つのまま
    expect(sound.toggle()).toBe(false);
    sound.play("don");
    expect(a.started).toHaveLength(3);
    sound.toggle();
    expect(a.made).toHaveLength(1);
  });

  it("AudioContext のない端末では、入にしても何もしない", () => {
    const sound = createSound(() => undefined);
    expect(sound.toggle()).toBe(true);
    expect(() => sound.play("rare")).not.toThrow();
  });

  it("入のとき、ふつうとレアで鳴らす音の並びが違う（レアはドンにファンファーレを重ねる）", () => {
    expect(donSounds(false)).toEqual(["don"]);
    expect(donSounds(true)).toEqual(["don", "rare"]);
    const a = fakeAudio();
    const sound = createSound(() => a.ctor);
    sound.toggle();
    for (const k of donSounds(false)) sound.play(k);
    const normal = [...a.started];
    a.started.length = 0;
    for (const k of donSounds(true)) sound.play(k);
    expect(a.started).not.toEqual(normal);
    expect(a.started.length).toBeGreaterThan(normal.length);
  });

  it("音の並び：回すは間がだんだん空くクリック、レアは上がる3〜4音で1秒まで、音量は小さめ", () => {
    const ticks = toneSequence("spin", 700);
    const gaps = ticks.slice(1).map((t, i) => t.at - (ticks[i]?.at ?? 0));
    expect(ticks.length).toBeGreaterThan(5);
    for (let i = 1; i < gaps.length; i++) expect(gaps[i]).toBeGreaterThan(gaps[i - 1] ?? 0);
    expect(ticks.every((t) => t.at < 0.7)).toBe(true);
    const rare = toneSequence("rare");
    const rising = rare.slice(0, 4).map((t) => t.freq);
    expect(rising).toEqual([...rising].sort((x, y) => x - y));
    expect(Math.max(...rare.map((t) => t.at + t.dur))).toBeLessThanOrEqual(1);
    expect(toneSequence("hold")[0]?.to).toBeGreaterThan(toneSequence("hold")[0]?.freq ?? 0);
    expect(MASTER_GAIN).toBeLessThanOrEqual(0.2);
  });

  it("同時に鳴る音を足しても、全体の音量は 0.2 以下（ドンとレアのファンファーレを重ねても）", () => {
    const peak = (tones: Tone[]) => {
      const edges = tones.flatMap((t) => [t.at, t.at + t.dur - 1e-6]);
      return Math.max(...edges.map((x) => tones.filter((t) => t.at <= x && x < t.at + t.dur).reduce((s, t) => s + t.vol, 0)));
    };
    for (const kinds of [donSounds(false), donSounds(true), ["spin"], ["hold"]] as const) {
      const tones = kinds.flatMap((k) => toneSequence(k));
      expect(peak(tones) * MASTER_GAIN, kinds.join("+")).toBeLessThanOrEqual(0.2);
    }
  });

  it("溜めの音は溜めの長さ（レアは 500ms）に合わせる", () => {
    expect(toneSequence("hold", 500)[0]?.dur).toBe(0.5);
    expect(toneSequence("hold", 300)[0]?.dur).toBe(0.3);
  });

  it("音のファイルを置かない・読まない（fetch・Audio・audio の要素を使わない）", () => {
    const dir = import.meta.dirname;
    for (const f of ["sound.ts", "app.ts", "main.ts", "confetti.ts", "motion.ts"]) {
      const src = readFileSync(join(dir, f), "utf8");
      expect(src, f).not.toMatch(/\bfetch\(|new Audio\(|["']audio["']|\.(mp3|wav|ogg|m4a)\b/);
    }
  });
});
