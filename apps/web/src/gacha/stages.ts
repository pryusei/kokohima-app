// 抽選の演出の段（docs/specs/T-84-gacha.md「振る舞い 2b.」、長さは docs/specs/T-86-gacha-spin.md 決めたこと5）。時間の割り振りと段の遷移だけの純粋な関数。
// 画面（app.ts）は、この段の並びどおりにタイマーを進め、段ごとの見た目（motion.ts）と音（sound.ts）を出す

export type StageName = "spin" | "hold" | "don";
export type Stage = { readonly name: StageName; readonly ms: number };

/**
 * 段の長さ（ミリ秒）。1回目はふつうもレアも合わせて1.2秒（レアは溜めを長く）、2回目から（もう一回引く）は0.5秒の短い形。
 * 直接開いた /gacha/r/<id> は、結果が見えている飾りのドンだけ
 */
export const STAGE_MS = {
  normal: { spin: 600, hold: 300, don: 300 },
  rare: { spin: 500, hold: 400, don: 300 },
  quick: { spin: 200, hold: 100, don: 200 },
  direct: { don: 300 },
} as const;

/** 演出の長さの上限（T-86 決めたこと5） */
export const MAX_TOTAL_MS = { first: 1200, repeat: 500 } as const;

/** first：はじめて回したとき。repeat：もう一回引く。direct：/gacha/r/<id> を開いたとき（ドンだけ） */
export type SpinKind = "first" | "repeat" | "direct";

export type PlanOptions = {
  /** レアの結果か */
  rare: boolean;
  kind: SpinKind;
  /** prefers-reduced-motion: reduce。段を飛ばして、すぐ結果 */
  reducedMotion: boolean;
};

export function planStages({ rare, kind, reducedMotion }: PlanOptions): Stage[] {
  if (reducedMotion) return [];
  if (kind === "direct") return [{ name: "don", ms: STAGE_MS.direct.don }];
  const ms = kind === "repeat" ? STAGE_MS.quick : rare ? STAGE_MS.rare : STAGE_MS.normal;
  return [
    { name: "spin", ms: ms.spin },
    { name: "hold", ms: ms.hold },
    { name: "don", ms: ms.don },
  ];
}

export const totalMs = (stages: readonly Stage[]) => stages.reduce((sum, s) => sum + s.ms, 0);

/** 演出の状態。idle は結果が出て止まっている（ドンの段の最後の形） */
export type Motion = { readonly playing: false } | { readonly playing: true; readonly stages: readonly Stage[]; readonly index: number };

export const IDLE: Motion = { playing: false };

/** 演出を始める。段がなければ（動きを減らす設定）すぐ idle */
export const startMotion = (stages: readonly Stage[]): Motion => (stages.length === 0 ? IDLE : { playing: true, stages, index: 0 });

/** 今の段が終わった：次の段へ。最後の段のあとは idle */
export function advance(m: Motion): Motion {
  if (!m.playing) return m;
  return m.index + 1 < m.stages.length ? { ...m, index: m.index + 1 } : IDLE;
}

/** スキップ：どの段からも、すぐ idle（ドンの段の最後の形） */
export const skip = (m: Motion): Motion => (m.playing ? IDLE : m);

export const currentStage = (m: Motion): Stage | null => (m.playing ? (m.stages[m.index] ?? null) : null);

/** 次の抽選を始めてよいか。演出のあいだは始めない（もう一回引くを押すとスキップになる） */
export const canDraw = (m: Motion) => !m.playing;
