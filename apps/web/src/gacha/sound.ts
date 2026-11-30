// 効果音（docs/specs/T-84-gacha.md「振る舞い 2b.」）。Web Audio API のオシレーターで合成する。音のファイルは置かない・読まない。
// 既定は切。入にしたときに初めて AudioContext を作る（自動再生の決まり）。設定は覚えない（ストレージを使わない）

export type SoundKind = "spin" | "hold" | "don" | "rare";

/** 1つの音：周波数（Hz）・始まり（秒、鳴らした時からの遅れ）・長さ（秒）・波形・相対の音量（0〜1）・終わりの周波数（滑らせるとき） */
export type Tone = { freq: number; at: number; dur: number; type: OscillatorType; vol: number; to?: number };

/** 全体の音量（小さめ。仕様書の「最大で 0.2 程度」） */
export const MASTER_GAIN = 0.18;

/**
 * 鳴らす音の並び（純粋な関数）。ms は段の長さ：回すはリールの長さに合わせて、だんだん間が空くクリック。溜めは溜めの長さだけ上がる。
 * 1音の音量（vol）は、同時に鳴る音を足しても1以下（全体で MASTER_GAIN 以下）になるようにする
 */
export function toneSequence(kind: SoundKind, ms?: number): Tone[] {
  switch (kind) {
    case "spin": {
      const spinMs = ms ?? 700;
      const out: Tone[] = [];
      let t = 0;
      let gap = 0.035;
      while (t < spinMs / 1000) {
        out.push({ freq: 1900, at: t, dur: 0.025, type: "square", vol: 0.25 });
        t += gap;
        gap *= 1.16;
      }
      return out;
    }
    case "hold":
      return [{ freq: 170, at: 0, dur: (ms ?? 300) / 1000, type: "sawtooth", vol: 0.18, to: 330 }];
    case "don":
      return [523, 659, 784].map((freq) => ({ freq, at: 0, dur: 0.32, type: "triangle", vol: 0.25 }));
    case "rare":
      // 4音の上がる短いファンファーレと、最後の和音（合わせて1秒まで）
      return [
        ...[784, 988, 1175, 1568].map((freq, i) => ({ freq, at: 0.02 + i * 0.09, dur: 0.14, type: "square" as const, vol: 0.12 })),
        ...[1047, 1319, 1568].map((freq) => ({ freq, at: 0.4, dur: 0.6, type: "triangle" as const, vol: 0.28 })),
      ];
  }
}

/** ドンで鳴らす音の並び。レアはドンの和音にファンファーレを重ねる */
export const donSounds = (rare: boolean): SoundKind[] => (rare ? ["don", "rare"] : ["don"]);

type AudioContextCtor = new () => AudioContext;

export type Sound = {
  readonly on: boolean;
  /** 入・切を切り替え、新しい状態を返す。入にしたときに初めて AudioContext を作る */
  toggle(): boolean;
  play(kind: SoundKind, ms?: number): void;
};

/** @param ctor AudioContext のコンストラクタ（ない端末では undefined。そのときは何も鳴らさない） */
export function createSound(ctor: () => AudioContextCtor | undefined): Sound {
  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  let on = false;
  const ensure = () => {
    if (ctx) return;
    const C = ctor();
    if (!C) return;
    ctx = new C();
    master = ctx.createGain();
    master.gain.value = MASTER_GAIN;
    master.connect(ctx.destination);
  };
  const tone = (t: Tone) => {
    if (!ctx || !master) return;
    const start = ctx.currentTime + t.at;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = t.type;
    o.frequency.setValueAtTime(t.freq, start);
    if (t.to) o.frequency.exponentialRampToValueAtTime(t.to, start + t.dur);
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(t.vol, start + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, start + t.dur);
    o.connect(g).connect(master);
    o.start(start);
    o.stop(start + t.dur + 0.02);
  };
  return {
    get on() {
      return on;
    },
    toggle() {
      on = !on;
      if (on) {
        ensure();
        void ctx?.resume().catch(() => undefined);
      }
      return on;
    },
    play(kind, ms) {
      if (!on || !ctx) return;
      for (const t of toneSequence(kind, ms)) tone(t);
    },
  };
}
