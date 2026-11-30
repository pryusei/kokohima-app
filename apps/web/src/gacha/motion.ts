// 演出の動き（docs/specs/T-84-gacha.md「振る舞い 2b.」）。Web Animations API で、動かすのは transform と opacity だけ（60fps を保つ）。
// 段の長さは stages.ts。ここは見た目だけで、終わりを待たない（段はタイマーで進める。スキップで止める）

export type Frames = Keyframe[];

/** リールが回る（最初は速く、だんだん遅く）。n 枚目（最後の1枚＝結果）の少し手前まで流す。% はリールの1枚の高さ */
export const reelSpin = (n: number): Frames => [{ transform: "translateY(0)" }, { transform: `translateY(${-(n - 1) * 100 + 18}%)` }];

/** 溜め：止まりかけて、少し揺れて止まる */
export const reelHold = (n: number): Frames => {
  const end = -(n - 1) * 100;
  return [
    { transform: `translateY(${end + 18}%)` },
    { transform: `translateY(${end - 2}%)`, offset: 0.4 },
    { transform: `translateY(${end + 1.5}%)`, offset: 0.7 },
    { transform: `translateY(${end}%)` },
  ];
};

/** ドン：少し大きく出てから、跳ねて元の大きさに収まる（行き過ぎて戻る） */
export const CARD_DON: Frames = [
  { transform: "scale(1.14)", opacity: 0.2 },
  { transform: "scale(0.96)", opacity: 1, offset: 0.65 },
  { transform: "scale(1)", opacity: 1 },
];

/** レアの「…！？」 */
export const HUH: Frames = [
  { opacity: 0, transform: "scale(0.6)" },
  { opacity: 1, transform: "scale(1.1)", offset: 0.5 },
  { opacity: 0, transform: "scale(1.3)" },
];

/** レアの札が飛び込む */
export const BADGE_IN: Frames = [
  { transform: "translateX(60px) rotate(20deg)", opacity: 0 },
  { transform: "none", opacity: 1 },
];

/** 動かしてよい性質（テストで、上の並びがこれだけを使うことを確かめる） */
export const ANIMATED_PROPERTIES = ["transform", "opacity"] as const;

export const SPRING = "cubic-bezier(.2,.9,.3,1.3)";

/** Web Animations API がない端末（と jsdom）では何もしない */
export function animate(el: Element | null, frames: Frames, options: KeyframeAnimationOptions): Animation | null {
  if (!el || typeof (el as HTMLElement).animate !== "function") return null;
  return el.animate(frames, options);
}
