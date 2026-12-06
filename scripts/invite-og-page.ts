// リンクの受け口（/invite・/group・/ring・/kokodou）のカードの絵のページ（docs/specs/T-94-invite-share-preview.md 決めたこと2）。
// ビルドには入れず、scripts/invite-og.spec.ts が撮るときだけ使う。作り方は暇つぶしガチャの OGP の画像（scripts/gacha-og-page.ts）と同じ。
// 色は apps/web/src/index.css のトークン（--kh-*）の値を読んで使う（値を2か所に書かない）。人の名前・本物のデータは入れない

export { readTokens } from "./gacha-og-page";

export const INVITE_OG_SIZE = { width: 1200, height: 630 } as const;

const DAYS = ["月", "火", "水", "木", "金", "土", "日"] as const;
const ROWS = ["昼", "夕方", "夜"] as const;

/** 灯ったマス（曜日の番号・時間帯の番号）。撮るたびに同じ絵になるよう固定 */
const LIT: readonly (readonly [day: number, row: number])[] = [
  [1, 2],
  [3, 1],
  [4, 2],
  [5, 0],
  [5, 1],
  [6, 0],
];

const isLit = (day: number, row: number) => LIT.some(([d, r]) => d === day && r === row);

/** 1枚のページの HTML */
export function inviteOgPageHtml(t: Record<string, string>): string {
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

  const head = `<span></span>${DAYS.map((d) => `<span class="day">${d}</span>`).join("")}`;
  const cells = ROWS.map(
    (label, row) =>
      `<span class="row">${label}</span>${DAYS.map((_, day) => `<span class="cell${isLit(day, row) ? " on" : ""}"></span>`).join("")}`,
  ).join("");

  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: ${INVITE_OG_SIZE.width}px; height: ${INVITE_OG_SIZE.height}px; overflow: hidden; }
  body { position: relative; background: radial-gradient(80% 70% at 80% 0%, ${lamp}26 0%, transparent 60%), ${night}; color: ${onNight};
    font-family: "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", "Noto Sans CJK JP", "IPAPGothic", "IPAGothic", sans-serif; }
  .copy { position: absolute; left: 64px; top: 52px; font-size: 60px; font-weight: 900; line-height: 1.25; letter-spacing: -1px; }
  .copy em { font-style: normal; color: ${lamp}; }
  .week { position: absolute; left: 64px; right: 64px; top: 196px; height: 330px; border-radius: 28px; background: ${wall}; padding: 22px 30px 26px;
    display: grid; grid-template-columns: 92px repeat(7, 1fr); grid-template-rows: 44px repeat(3, 1fr); gap: 14px 16px; }
  .day { text-align: center; font-size: 28px; font-weight: 800; color: ${onNightMuted}; align-self: center; }
  .row { font-size: 26px; font-weight: 700; color: ${onNightMuted}; align-self: center; }
  .cell { border-radius: 14px; background: ${win}; }
  .cell.on { background: ${lamp}; box-shadow: 0 0 0 4px ${lamp}52, 0 0 32px ${lamp}88; }
  .foot { position: absolute; left: 64px; right: 64px; bottom: 34px; display: flex; justify-content: space-between; align-items: center; font-size: 38px; font-weight: 900; }
  .foot b { display: inline-flex; align-items: center; gap: 16px; }
  .foot b::before { content: ""; width: 20px; height: 20px; border-radius: 50%; background: ${lamp}; box-shadow: 0 0 18px ${lamp}; }
  .foot span { color: ${onNightMuted}; font-weight: 700; font-size: 30px; }
</style></head>
<body>
  <p class="copy">予定は見えない。<em>「暇」</em>だけ重なる。</p>
  <div class="week">${head}${cells}</div>
  <div class="foot"><b>ここ暇</b><span>無料・アプリ不要</span></div>
</body></html>`;
}
