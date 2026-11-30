import { startGacha } from "./app";
import { confetti } from "./confetti";
import type { GachaData } from "./model";
import { createSound } from "./sound";

// 暇つぶしガチャ（apps/web/gacha.html）の入口。データはビルドが HTML に埋め込んだ JSON（ネットワークから取らない。docs/specs/T-84-gacha.md「振る舞い 2.」）

const source = document.getElementById("gacha-data")?.textContent;
if (source) {
  const data = JSON.parse(source) as GachaData;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  type AudioWindow = Window & { webkitAudioContext?: typeof AudioContext };
  startGacha(document, {
    data,
    sound: createSound(() => window.AudioContext ?? (window as AudioWindow).webkitAudioContext),
    reducedMotion: () => reduce.matches,
    confetti,
  });
}
