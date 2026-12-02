import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// CSS の ?raw は vitest では空になるので、ファイルを直接読む
const css = readFileSync(join(import.meta.dirname, "../index.css"), "utf8");

// 色の直書きがないこと・赤を使わないこと（docs/specs/T-11-design.md「トークンとテーマ」、テスト計画）

const sources = import.meta.glob<string>(["../**/*.{ts,tsx}", "!../**/*.test.{ts,tsx}"], {
  query: "?raw",
  import: "default",
  eager: true,
});

/** Tailwind の既定の色の名前（index.css の --color-*: initial で消している） */
const DEFAULT_COLORS = [
  "slate", "gray", "zinc", "neutral", "stone", "red", "orange", "amber", "yellow", "lime", "green", "emerald",
  "teal", "cyan", "sky", "blue", "indigo", "violet", "purple", "fuchsia", "pink", "rose", "white", "black",
];
const UTILITY = "(?:bg|text|border(?:-[trblxy])?|ring|outline|fill|stroke|from|via|to|divide|accent|decoration|caret|placeholder|shadow)";
const DEFAULT_COLOR_CLASS = new RegExp(`\\b${UTILITY}-(?:${DEFAULT_COLORS.join("|")})(?:-\\d{2,3})?\\b`, "g");

function hsl(hex: string) {
  const v = hex.replace("#", "").slice(0, 6);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s, l };
}

/** WCAG の相対輝度のコントラスト比 */
function contrast(a: string, b: string) {
  const lum = (hex: string) => {
    const [r, g, b2] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b2;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe("色", () => {
  it("ソースに Tailwind の既定の色の名前を使った指定がない", () => {
    const found = Object.entries(sources).flatMap(([path, text]) => (text.match(DEFAULT_COLOR_CLASS) ?? []).map((m) => `${path}: ${m}`));
    expect(Object.keys(sources).length).toBeGreaterThan(20);
    expect(found).toEqual([]);
  });

  it("紹介のページ（landing.html・landing.css。docs/specs/T-61-landing-lamps.md「2.」）も、既定の色を使わずトークンで書く", () => {
    const landing = readFileSync(join(import.meta.dirname, "../../landing.html"), "utf8");
    const landingCss = readFileSync(join(import.meta.dirname, "../landing.css"), "utf8");
    expect(landing.match(DEFAULT_COLOR_CLASS) ?? []).toEqual([]);
    expect(landing).toMatch(/\bbg-bg\b/);
    // 主のボタンは灯りの黄色（紹介のページだけの例外。T-61 決めたこと1）
    expect(landing).toMatch(/\bbg-lamp text-on-lamp\b/);
    expect(landing).not.toMatch(/\bbg-action\b/);
    // CSS に色の値を直書きしない（トークンの var() だけ）
    expect(landingCss.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/g) ?? []).toEqual([]);
  });

  it("404 のページ（notfound.html・notfound.css。docs/specs/T-87-seo-basics.md）も、既定の色を使わずトークンで書く", () => {
    const page = readFileSync(join(import.meta.dirname, "../../notfound.html"), "utf8");
    const pageCss = readFileSync(join(import.meta.dirname, "../notfound.css"), "utf8");
    expect(page.match(DEFAULT_COLOR_CLASS) ?? []).toEqual([]);
    expect(pageCss).toContain('@import "./index.css"');
    expect(pageCss.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/g) ?? []).toEqual([]);
  });

  it("暇つぶしガチャ（gacha.html・gacha.css。docs/specs/T-84-gacha.md）も、既定の色を使わずトークンで書き、暗い表示で変わるトークンを使わない", () => {
    const gacha = readFileSync(join(import.meta.dirname, "../../gacha.html"), "utf8");
    const gachaCss = readFileSync(join(import.meta.dirname, "../gacha.css"), "utf8");
    expect(gacha.match(DEFAULT_COLOR_CLASS) ?? []).toEqual([]);
    expect(gachaCss).toContain('@import "./index.css"');
    // CSS に色の値を直書きしない（トークンの var() だけ）
    expect(gachaCss.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/g) ?? []).toEqual([]);
    // ページはいつも夜：暗い表示の設定で値が変わるトークン（lamp-soft・surface・ink など）は使わない
    const dark = css.slice(css.indexOf("@media (prefers-color-scheme: dark)"), css.indexOf("@theme"));
    const switching = [...dark.matchAll(/--kh-([\w-]+):/g)].map((m) => m[1]);
    const used = [...gachaCss.matchAll(/var\(--color-([\w-]+)\)/g)].map((m) => m[1]);
    expect(used.length).toBeGreaterThan(10);
    expect(used.filter((name) => switching.includes(name))).toEqual([]);
    // 「当てはまるものがない」はエラー色にしない（赤系のトークンはそもそもない）
    expect(gachaCss).not.toMatch(/error|danger/i);
  });

  it("夜のトークン（T-61「2.」）：文字は夜の地の上で 4.5:1 以上。画面の設定で変わらない", () => {
    const value = (name: string) => new RegExp(`--kh-${name}:\\s*(#[0-9a-fA-F]{6})`).exec(css)?.[1] ?? "";
    const night = value("night");
    expect(night).toBe("#1b1a17");
    expect(contrast(value("on-night"), night)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(value("on-night-muted"), night)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(value("on-lamp"), value("lamp"))).toBeGreaterThanOrEqual(4.5);
    // 暗い表示の上書き（@media (prefers-color-scheme: dark)）に夜のトークンがない
    const dark = css.slice(css.indexOf("@media (prefers-color-scheme: dark)"), css.indexOf("@theme"));
    expect(dark).not.toMatch(/--kh-(?:on-)?night/);
  });

  it("主な操作（action）は墨色で、フォーカスの輪（focus）は青のまま（docs/specs/T-62-ui-polish.md「U-07」）", () => {
    const light = css.slice(0, css.indexOf("@media (prefers-color-scheme: dark)"));
    const dark = css.slice(css.indexOf("@media (prefers-color-scheme: dark)"), css.indexOf("@theme"));
    const value = (block: string, name: string) => new RegExp(`--kh-${name}:\\s*(#[0-9a-fA-F]{6})`).exec(block)?.[1];
    expect([value(light, "action"), value(light, "action-hover"), value(light, "on-action")]).toEqual(["#23221e", "#3a3833", "#ffffff"]);
    expect([value(dark, "action"), value(dark, "action-hover"), value(dark, "on-action")]).toEqual(["#f2f1f0", "#d6d3d0", "#1b1a17"]);
    expect(value(light, "focus")).toBe("#0077c7");
    expect(value(dark, "focus")).toBe("#4da3e8");
    // 墨色のボタンの文字は 4.5:1 以上
    expect(contrast(value(light, "on-action") ?? "", value(light, "action") ?? "")).toBeGreaterThanOrEqual(4.5);
    expect(contrast(value(dark, "on-action") ?? "", value(dark, "action") ?? "")).toBeGreaterThanOrEqual(4.5);
  });

  describe("文字と部品のコントラスト（docs/specs/T-47-a11y.md「3.」）", () => {
    /** ブロックの中の --kh-*: #rrggbb を読む */
    const tokensOf = (block: string) =>
      Object.fromEntries([...block.matchAll(/--kh-([\w-]+):\s*(#[0-9a-fA-F]{6})\b/g)].map((m) => [m[1], m[2]])) as Record<string, string>;
    const rootStart = css.indexOf(":root {");
    const darkStart = css.indexOf("@media (prefers-color-scheme: dark)");
    const light = tokensOf(css.slice(rootStart, darkStart));
    // ダークは上書きのないトークンを :root の値で埋める
    const dark = { ...light, ...tokensOf(css.slice(darkStart, css.indexOf("@theme"))) };

    /** [基準, 前（文字・部品）, 後ろ（地）] */
    const PAIRS: [number, string[], string[]][] = [
      [4.5, ["ink", "link"], ["bg", "surface", "surface-sunken", "head"]],
      [4.5, ["ink-muted"], ["bg", "surface", "surface-sunken", "lamp-soft", "head", "meet-soft"]],
      [4.5, ["ink"], ["lamp-soft", "meet-soft"]],
      [4.5, ["quiet-ink"], ["quiet-bg"]],
      [4.5, ["meet-ink"], ["meet-soft", "surface"]],
      [4.5, ["on-action"], ["action", "action-hover"]],
      [4.5, ["on-meet"], ["meet"]],
      [4.5, ["on-lamp"], ["lamp"]],
      // saved のボタンの文字
      [4.5, ["action"], ["surface"]],
      // apple のボタンの文字（T-32）
      [4.5, ["surface"], ["ink"]],
      // 入力欄・副ボタンの枠
      [3, ["line-strong"], ["bg", "surface", "surface-sunken"]],
      [3, ["focus"], ["bg", "surface", "surface-sunken", "head"]],
      // スイッチのオンの地
      [3, ["action"], ["surface"]],
      // スイッチのオフのつまみ
      [3, ["line-strong"], ["surface-sunken"]],
    ];

    /** 検査しない組（増えたら気づけるように、理由つきで名前を並べる） */
    const NOT_CHECKED: Record<string, string> = {
      "ink-disabled": "押せない部品の文字（WCAG の対象外）",
      "on-brand-line / brand-line": "LINE のログインのボタンの色は LINE の決まり（T-32「6.」）",
      lamp: "未読の帯・重なる枠の縁・ナビの未読の数の地は飾り（決めたこと3）。数の文字は on-lamp で検査する",
      "night・on-night・on-night-muted": "夜のトークンは上の T-61 の検査のまま",
    };

    it.each([
      ["ライト", light],
      ["ダーク", dark],
    ])("%s：表の組が基準を満たす", (_name, theme) => {
      const failures: string[] = [];
      for (const [min, fores, backs] of PAIRS) {
        for (const fore of fores) {
          for (const back of backs) {
            const [f, b] = [theme[fore], theme[back]];
            expect(f, fore).toBeDefined();
            expect(b, back).toBeDefined();
            const ratio = contrast(f!, b!);
            if (ratio < min) failures.push(`${fore} on ${back}: ${ratio.toFixed(2)} < ${min}`);
          }
        }
      }
      expect(failures).toEqual([]);
    });

    it("検査しない組の一覧がある", () => {
      expect(Object.keys(NOT_CHECKED)).toEqual([
        "ink-disabled",
        "on-brand-line / brand-line",
        "lamp",
        "night・on-night・on-night-muted",
      ]);
      // LINE のボタンが基準に届かないことを知ったうえで除いている
      expect(contrast(light["on-brand-line"]!, light["brand-line"]!)).toBeLessThan(4.5);
    });

    it("直したトークンの値：--kh-link（ライト #006bb3・ダーク #4da3e8）、ダークの --kh-line-strong #8a857c", () => {
      expect(light.link).toBe("#006bb3");
      expect(dark.link).toBe("#4da3e8");
      expect(dark["line-strong"]).toBe("#8a857c");
      expect(light["ink-muted"]).toBe("#6c6961");
      expect(light["line-strong"]).toBe("#8c8880");
      expect(css).toMatch(/--color-link:\s*var\(--kh-link\);/);
    });

    it("検査が基準に届かない組を見つけられる", () => {
      // 直す前のライトのリンク（action）と地、ダークの枠の線と面
      expect(contrast("#0077c7", "#f8f7f6")).toBeLessThan(4.5);
      expect(contrast("#6b675f", "#262521")).toBeLessThan(3);
    });
  });

  it("トークンに赤の色相の値がない", () => {
    const hexes = css.match(/#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?\b/g) ?? [];
    expect(hexes.length).toBeGreaterThan(20);
    const reds = hexes.filter((hex) => {
      const { h, s, l } = hsl(hex);
      return (h <= 20 || h >= 340) && s > 0.4 && l > 0.15 && l < 0.85;
    });
    expect(reds).toEqual([]);
  });

  it("検査が既定の色の指定を見つけられる", () => {
    expect("text-slate-600 bg-red-50 border-emerald-200".match(DEFAULT_COLOR_CLASS)).toHaveLength(3);
    expect("bg-surface text-ink-muted bg-quiet-bg".match(DEFAULT_COLOR_CLASS)).toBeNull();
  });
});
