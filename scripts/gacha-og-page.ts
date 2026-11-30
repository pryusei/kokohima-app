import { GACHA_LABELS, type GachaItem } from "../packages/shared/src/schemas/gacha";

// OGP の画像用のページ（docs/specs/T-84-gacha.md「振る舞い 4.」）。ビルドには入れず、scripts/gacha-og.spec.ts が撮るときだけ使う。
// 色は apps/web/src/index.css のトークン（--kh-*）の値を読んで使う（値を2か所に書かない）

export const OG_SIZE = { width: 1200, height: 630 } as const;

/** index.css の :root（明るい表示）のトークンの値。夜の色（night 系）と灯りは画面の設定で変わらない */
export function readTokens(css: string): Record<string, string> {
  const light = css.slice(0, css.indexOf("@media (prefers-color-scheme: dark)"));
  return Object.fromEntries([...light.matchAll(/--kh-([\w-]+):\s*(#[0-9a-fA-F]{6,8})\s*;/g)].map((m) => [m[1] ?? "", m[2] ?? ""]));
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

/** 窓（夜の街）。灯った窓の並びは固定（撮るたびに同じ絵になる） */
const windows = (lit: (i: number) => boolean) =>
  Array.from({ length: 40 }, (_, i) => `<span class="${lit(i) ? "on" : ""}"></span>`).join("");

/** 1枚のページの HTML。item が "default" なら、ガチャ全体の絵（/gacha の OGP） */
export function ogPageHtml(item: GachaItem | "default", t: Record<string, string>): string {
  const rare = item !== "default" && item.rare;
  const need = (k: string) => {
    const v = t[k];
    if (!v) throw new Error(`index.css にトークン --kh-${k} がありません`);
    return v;
  };
  const night = need("night");
  const wall = need("night-wall");
  const win = need("night-window");
  const lamp = need("lamp");
  const onNight = need("on-night");
  const onNightMuted = need("on-night-muted");
  const ink = need("on-lamp");
  const card =
    item === "default"
      ? `<div class="card">
          <p class="no"><span>No.</span>?</p>
          <h1 class="title">開いたらすぐ、<br />今日の暇つぶしが1件。</h1>
          <ul class="tags"><li>引き直せる</li><li>予算・人数・屋内／屋外で絞れる</li></ul>
        </div>`
      : `<div class="card${rare ? " rare" : ""}">
          <p class="no"><span>No.</span>${item.id}${rare ? `<b class="badge">レア</b>` : ""}</p>
          <h1 class="title">${escape(item.title)}</h1>
          <ul class="tags">${[item.duration, GACHA_LABELS.budget[item.budget], GACHA_LABELS.people[item.people], GACHA_LABELS.place[item.place]]
            .map((s) => `<li>${escape(s)}</li>`)
            .join("")}</ul>
        </div>`;
  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: ${OG_SIZE.width}px; height: ${OG_SIZE.height}px; overflow: hidden; }
  body { position: relative; background: radial-gradient(90% 80% at 85% 0%, ${lamp}2e 0%, transparent 60%), ${night}; color: ${onNight};
    font-family: "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", "Noto Sans CJK JP", "IPAPGothic", "IPAGothic", sans-serif; }
  .city { position: absolute; inset: 0 0 100px 0; display: grid; grid-template-columns: repeat(10, 1fr); grid-template-rows: repeat(4, 1fr); gap: 18px; padding: 24px; }
  .city span { border-radius: 6px; background: ${win}; }
  .city span.on { background: ${lamp}; box-shadow: 0 0 24px ${lamp}88; }
  .frame { position: absolute; left: 44px; top: 40px; width: 1112px; height: 470px; border-radius: 28px; background: ${wall}; padding: 18px; }
  .card { width: 100%; height: 100%; border-radius: 20px; background: ${onNight}; color: ${ink}; padding: 34px 46px; display: flex; flex-direction: column; gap: 18px; }
  .card.rare { box-shadow: inset 0 0 0 12px ${lamp}; }
  .no { display: flex; align-items: center; gap: 18px; font-size: 112px; font-weight: 900; line-height: 1; letter-spacing: -2px; }
  .no span { font-size: 46px; letter-spacing: 0; margin-right: -12px; align-self: flex-end; padding-bottom: 10px; }
  .badge { font-size: 36px; font-weight: 900; background: ${lamp}; color: ${ink}; border-radius: 999px; padding: 8px 26px; letter-spacing: 2px; }
  .title { font-size: 62px; font-weight: 900; line-height: 1.25; letter-spacing: -1px; word-break: keep-all; overflow-wrap: anywhere; }
  .tags { list-style: none; display: flex; flex-wrap: wrap; gap: 12px; margin-top: auto; }
  .tags li { font-size: 30px; font-weight: 700; padding: 6px 18px; border-radius: 10px; background: ${ink}14; }
  .foot { position: absolute; left: 56px; right: 56px; bottom: 34px; display: flex; justify-content: space-between; align-items: center; font-size: 34px; font-weight: 800; }
  .foot b { display: inline-flex; align-items: center; gap: 14px; }
  .foot b::before { content: ""; width: 18px; height: 18px; border-radius: 50%; background: ${lamp}; box-shadow: 0 0 18px ${lamp}; }
  .foot span { color: ${onNightMuted}; font-weight: 700; font-size: 30px; }
</style></head>
<body>
  <div class="city">${windows((i) => (rare ? i % 2 === 0 : (i * 7) % 11 < 3))}</div>
  <div class="frame">${card}</div>
  <div class="foot"><b>暇つぶしガチャ</b><span>kokohima.app/gacha</span></div>
</body></html>`;
}
