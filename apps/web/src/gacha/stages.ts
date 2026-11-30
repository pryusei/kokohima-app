// 抽選の演出の段（docs/specs/T-84-gacha.md「振る舞い 2b.」）。時間の割り振りと段の遷移だけの純粋な関数。
// 画面（app.ts）は、この段の並びどおりにタイマーを進め、段ごとの見た目（motion.ts）と音（sound.ts）を出す

export type StageName = "spin" | "hold" | "don";
export type Stage = { readonly name: StageName; readonly ms: number };

/** 段の長さ（ミリ秒）。ふつうは合わせて1.3秒、レアは溜めとドンを少し長くして合わせて1.6秒（2秒まで） */
export const STAGE_MS = {
  normal: { spin: 700, hold: 300, don: 300 },
  rare: { spin: 700, hold: 500, don: 400 },
} as const;

/** 演出の長さの上限（仕様書の「これより長くしない」） */
export const MAX_TOTAL_MS = { normal: 1300, rare: 2000 } as const;

export type PlanOptions = {
  /** レアの結果か */
  rare: boolean;
  /** はじめて開いたとき（/gacha・/gacha/r/<id>）と、戻る・進むで出すとき。回す・溜めはせず、ドンの段だけ */
  first: boolean;
  /** prefers-reduced-motion: reduce。段を飛ばして、すぐ結果 */
  reducedMotion: boolean;
};

export function planStages({ rare, first, reducedMotion }: PlanOptions): Stage[] {
  if (reducedMotion) return [];
  const ms = rare ? STAGE_MS.rare : STAGE_MS.normal;
  if (first) return [{ name: "don", ms: STAGE_MS.normal.don }];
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

/** 次の抽選を始めてよいか。演出のあいだは始めない（引き直すを押すとスキップになる） */
export const canDraw = (m: Motion) => !m.playing;
