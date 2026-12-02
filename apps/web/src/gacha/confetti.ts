// レアの紙吹雪（docs/specs/T-84-gacha.md「振る舞い 2b.」）。自作で canvas に60片まで。1.5秒で落ちきり、終わったら止める

export const CONFETTI_PIECES = 60;
export const CONFETTI_MS = 1500;

/** 色は canvas の上なので、CSS のトークン（灯り・白に近い夜の文字・薄い灯り）を計算した値で読む */
function colors(canvas: HTMLCanvasElement): string[] {
  const s = getComputedStyle(canvas);
  const read = (name: string) => s.getPropertyValue(name).trim();
  const picked = [read("--color-lamp"), read("--color-on-night"), read("--g-lamp-pale"), read("--color-lamp-line")].filter((c) => c !== "");
  return picked.length > 0 ? picked : ["currentColor"];
}

/** 紙吹雪を降らせる。止める関数を返す（スキップ・次の抽選で止める） */
export function confetti(canvas: HTMLCanvasElement): () => void {
  const ctx = canvas.getContext("2d");
  if (!ctx || typeof requestAnimationFrame !== "function") return () => undefined;
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  ctx.scale(dpr, dpr);
  const cols = colors(canvas);
  // 飛び方は飾りなので Math.random でよい（抽選には使わない）
  const pieces = Array.from({ length: CONFETTI_PIECES }, (_, i) => ({
    x: rect.width / 2,
    y: rect.height * 0.45,
    vx: (Math.random() - 0.5) * 9,
    vy: -Math.random() * 9 - 3,
    size: 4 + Math.random() * 5,
    angle: Math.random() * 6,
    spin: (Math.random() - 0.5) * 0.4,
    color: cols[i % cols.length] ?? "currentColor",
  }));
  const t0 = performance.now();
  let frame = 0;
  const clear = () => ctx.clearRect(0, 0, rect.width, rect.height);
  const step = (now: number) => {
    const elapsed = now - t0;
    clear();
    if (elapsed >= CONFETTI_MS) return;
    for (const p of pieces) {
      p.vy += 0.32;
      p.vx *= 0.99;
      p.x += p.vx;
      p.y += p.vy;
      p.angle += p.spin;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);
      ctx.fillStyle = p.color;
      ctx.globalAlpha = Math.max(0, 1 - elapsed / CONFETTI_MS);
      ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      ctx.restore();
    }
    frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
  return () => {
    cancelAnimationFrame(frame);
    clear();
  };
}
