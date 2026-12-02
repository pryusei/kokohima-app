import type { MyAvailability, Presets } from "@kokohima/shared";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  canSaveImage,
  canShareImageFiles,
  isShareAbort,
  REVOKE_AFTER_MS,
  saveImageFile,
  showShareImageEntry,
} from "./imageExport";
import { renderToCanvas } from "./imageCanvas";
import {
  drawWeekImage,
  headMainSize,
  IMAGE_COLORS,
  IMAGE_FONT_FAMILY,
  IMAGE_SIZES,
  imageCells,
  imageFileName,
  litCount,
  type DrawContext,
  type DrawInput,
  type ImageFormat,
} from "./shareImage";
import { weekDates } from "./week";

// 画像の書き出し（docs/specs/T-79-availability-image.md「テスト計画」）。
// jsdom には canvas がないので、描いた命令を記録する偽の context で確かめる。今日は 10/10（土）

const presets: Presets = {
  day: { start: "11:00", end: "15:00", label: "day" },
  evening: { start: "16:00", end: "19:00", label: "evening" },
  night: { start: "19:00", end: "23:00", label: "night" },
};
const TODAY = "2026-10-10";
/** 東京の 09:00 */
const NOW = Date.parse("2026-10-10T00:00:00Z");
const dates = weekDates(TODAY, 0);

/** presetLabel は省けば label と同じ（T-41） */
const slot = (over: Partial<MyAvailability>): MyAvailability => ({
  source: "manual",
  id: "33333333-3333-4333-8333-333333333333",
  date: null,
  startsAt: "2026-10-10T10:00:00.000Z",
  endsAt: "2026-10-10T14:00:00.000Z",
  label: "night",
  presetLabel: over.label === undefined ? "night" : over.label,
  freeNow: false,
  ...over,
});

const items: MyAvailability[] = [
  // 10/10 夜（手動）
  slot({}),
  // 10/11 昼（くり返し）
  slot({ source: "recurrence", id: "44444444-4444-4444-8444-444444444444", date: "2026-10-11", startsAt: "2026-10-11T02:00:00.000Z", endsAt: "2026-10-11T06:00:00.000Z", label: "day" }),
  // 10/12 20:30〜23:30（時刻を指定）
  slot({ id: "a1", startsAt: "2026-10-12T11:30:00.000Z", endsAt: "2026-10-12T14:30:00.000Z", label: null }),
  // 10/13 夜に2つ
  slot({ id: "a2", startsAt: "2026-10-13T10:00:00.000Z", endsAt: "2026-10-13T14:00:00.000Z" }),
  slot({ id: "a3", startsAt: "2026-10-13T12:00:00.000Z", endsAt: "2026-10-13T13:00:00.000Z", label: null }),
  // 10/10 06:00〜08:00（もう終わった）
  slot({ id: "a4", startsAt: "2026-10-09T21:00:00.000Z", endsAt: "2026-10-09T23:00:00.000Z", label: null }),
];

type Box = { x0: number; y0: number; x1: number; y1: number };

/** 描いた命令を記録する偽の context */
function fakeContext() {
  const texts: { text: string; x: number; y: number; font: string; color: string }[] = [];
  const fills: { color: string; box: Box }[] = [];
  const strokes: { color: string; box: Box }[] = [];
  const rects: { color: string; x: number; y: number; w: number; h: number }[] = [];
  let points: [number, number][] = [];
  const box = (): Box => ({
    x0: Math.min(...points.map((p) => p[0])),
    y0: Math.min(...points.map((p) => p[1])),
    x1: Math.max(...points.map((p) => p[0])),
    y1: Math.max(...points.map((p) => p[1])),
  });
  const ctx = {
    fillStyle: "" as string,
    strokeStyle: "" as string,
    lineWidth: 1,
    font: "",
    textAlign: "start" as CanvasTextAlign,
    textBaseline: "alphabetic" as CanvasTextBaseline,
    fillRect(x: number, y: number, w: number, h: number) {
      rects.push({ color: String(this.fillStyle), x, y, w, h });
    },
    beginPath() {
      points = [];
    },
    moveTo(x: number, y: number) {
      points.push([x, y]);
    },
    arcTo(x1: number, y1: number, x2: number, y2: number) {
      points.push([x1, y1], [x2, y2]);
    },
    arc(x: number, y: number, r: number) {
      points.push([x - r, y - r], [x + r, y + r]);
    },
    closePath() {},
    fill() {
      fills.push({ color: String(this.fillStyle), box: box() });
    },
    stroke() {
      strokes.push({ color: String(this.strokeStyle), box: box() });
    },
    fillText(text: string, x: number, y: number) {
      texts.push({ text, x, y, font: this.font, color: String(this.fillStyle) });
    },
  };
  return { ctx: ctx as unknown as DrawContext, texts, fills, strokes, rects };
}

const input = (format: ImageFormat, cells = imageCells(dates, items, presets, TODAY, NOW)): DrawInput => ({
  format,
  dates,
  presets,
  cells,
  site: "kokohima.app",
});

describe("マスの灯り", () => {
  const cells = imageCells(dates, items, presets, TODAY, NOW);
  const at = (date: string, preset: string) => cells.find((c) => c.date === date && c.preset === preset);

  it("週の帯と同じマスに入り、手動とくり返しを区別しない。時間帯どおりは「暇」、時刻を指定した枠は開始の時刻、2つ以上は「暇」", () => {
    expect(cells).toHaveLength(21);
    expect(at("2026-10-10", "night")).toEqual({ date: "2026-10-10", preset: "night", look: "lit", text: "暇" });
    expect(at("2026-10-11", "day")).toEqual({ date: "2026-10-11", preset: "day", look: "lit", text: "暇" });
    expect(at("2026-10-12", "night")).toMatchObject({ look: "lit", text: "20:30" });
    expect(at("2026-10-13", "night")).toMatchObject({ look: "lit", text: "暇" });
    expect(litCount(cells)).toBe(4);
  });

  it("名前を変えた行（4限のあと）でも、枠の名前がその行の今の名前と同じなら「暇」（T-41）", () => {
    const student: Presets = { ...presets, evening: { start: "16:15", end: "19:00", label: "after_4th_period" } };
    // 10/11 16:15〜19:00 の「4限のあと」
    const after4th = slot({ date: null, startsAt: "2026-10-11T07:15:00.000Z", endsAt: "2026-10-11T10:00:00.000Z", label: null, presetLabel: "after_4th_period" });
    const lit = imageCells(dates, [after4th], student, TODAY, NOW);
    expect(lit.find((c) => c.date === "2026-10-11" && c.preset === "evening")).toMatchObject({ look: "lit", text: "暇" });
  });

  it("終わった枠は入れない", () => {
    // 06:00〜08:00 の枠は一番近い昼のマスに入るが、もう終わったので灯らない
    expect(at("2026-10-10", "day")).toMatchObject({ look: "empty", text: "" });
  });

  it("灯っていないマスで時間帯の終わりが過ぎたものは「過ぎた」", () => {
    // 東京の 16:00。昼（〜15:00）は過ぎ、夕方（〜19:00）はまだ
    const later = imageCells(dates, [], presets, TODAY, Date.parse("2026-10-10T07:00:00Z"));
    expect(later.find((c) => c.date === TODAY && c.preset === "day")?.look).toBe("past");
    expect(later.find((c) => c.date === TODAY && c.preset === "evening")?.look).toBe("empty");
  });
});

describe("描画", () => {
  it.each([
    ["story", 1080, 1920],
    ["x", 1200, 630],
  ] as const)("%s は %d×%d の canvas に描き、地を画像いっぱいに塗る", (format, width, height) => {
    const fake = fakeContext();
    const canvas = { width: 0, height: 0, getContext: vi.fn(() => fake.ctx) } as unknown as HTMLCanvasElement;
    expect(renderToCanvas(canvas, input(format))).toBe(true);
    expect([canvas.width, canvas.height]).toEqual([width, height]);
    expect(IMAGE_SIZES[format]).toEqual({ width, height });
    expect(fake.rects[0]).toEqual({ color: IMAGE_COLORS.bg, x: 0, y: 0, w: width, h: height });
  });

  it("2D の context を使えなければ false", () => {
    const canvas = { width: 0, height: 0, getContext: () => null } as unknown as HTMLCanvasElement;
    expect(renderToCanvas(canvas, input("story"))).toBe(false);
  });

  it.each(["story", "x"] as const)("%s：灯ったマスの数だけ灯りの面と文字。21マスを描き、はみ出さない", (format) => {
    const fake = fakeContext();
    drawWeekImage(fake.ctx, input(format));
    const { width, height } = IMAGE_SIZES[format];
    expect(fake.fills.filter((f) => f.color === IMAGE_COLORS["lamp-soft"])).toHaveLength(4);
    // 表の面＋21マス＋灯りの丸
    expect(fake.fills).toHaveLength(23);
    expect(fake.strokes.filter((s) => s.color === IMAGE_COLORS["lamp-line"])).toHaveLength(4);
    for (const f of [...fake.fills, ...fake.strokes]) {
      expect(f.box.x0).toBeGreaterThanOrEqual(0);
      expect(f.box.y0).toBeGreaterThanOrEqual(0);
      expect(f.box.x1).toBeLessThanOrEqual(width);
      expect(f.box.y1).toBeLessThanOrEqual(height);
    }
    for (const t of fake.texts) {
      expect(t.x).toBeGreaterThan(0);
      expect(t.x).toBeLessThan(width);
      expect(t.y).toBeGreaterThan(0);
      expect(t.y).toBeLessThan(height);
      expect(t.font).toContain(IMAGE_FONT_FAMILY);
    }
    expect(fake.texts.filter((t) => t.text === "暇")).toHaveLength(3);
    expect(fake.texts.filter((t) => t.text === "20:30")).toHaveLength(1);
  });

  it("描く文字は、サービスの名前・見出し・日付・曜日・時間帯・時刻・「暇」・サイトの名前だけ（他人の情報・「今日」がない）", () => {
    const story = fakeContext();
    drawWeekImage(story.ctx, input("story"));
    expect(new Set(story.texts.map((t) => t.text))).toEqual(
      new Set([
        "ここ暇",
        "10/10〜10/16 のここ暇",
        ...["10/10", "10/11", "10/12", "10/13", "10/14", "10/15", "10/16"],
        ...["土", "日", "月", "火", "水", "木", "金"],
        "昼",
        "夕方",
        "夜",
        "11:00〜15:00",
        "16:00〜19:00",
        "19:00〜23:00",
        "暇",
        "20:30",
        "kokohima.app",
      ]),
    );
    const x = fakeContext();
    drawWeekImage(x.ctx, input("x"));
    const xTexts = new Set(x.texts.map((t) => t.text));
    expect(xTexts).toContain("11:00");
    expect(xTexts).not.toContain("11:00〜15:00");
    expect([...xTexts].some((t) => t.includes("今日"))).toBe(false);
  });

  it.each(["story", "x"] as const)("%s：「大学」の組なら時間帯の頭は本人の今の名前で、3文字以上は小さく描く（T-41）", (format) => {
    const university: Presets = {
      day: { start: "12:00", end: "13:00", label: "lunch_break" },
      evening: { start: "16:15", end: "19:00", label: "after_4th_period" },
      night: { start: "19:00", end: "23:00", label: "night" },
    };
    const fake = fakeContext();
    drawWeekImage(fake.ctx, { ...input(format, imageCells(dates, [], university, TODAY, NOW)), presets: university });
    const names = fake.texts.map((t) => t.text);
    expect(names).toEqual(expect.arrayContaining(["昼休み", "4限のあと", "夜"]));
    expect(names).not.toContain("昼");
    expect(names).not.toContain("夕方");
    const sizeOf = (value: string) => Number(/(\d+(?:\.\d+)?)px/.exec(fake.texts.find((t) => t.text === value)?.font ?? "")?.[1]);
    expect(sizeOf("4限のあと")).toBeLessThan(sizeOf("夜"));
    expect(sizeOf("昼休み")).toBeLessThan(sizeOf("夜"));
  });

  it("頭の名前の大きさ：2文字までは今のまま、3文字以上は 0.75 倍で、頭の幅に収まらなければ収まるまで小さくする", () => {
    expect(headMainSize("夕方", 40, 100)).toBe(40);
    expect(headMainSize("昼休み", 40, 300)).toBe(30);
    // 横長の行の頭（幅 122）に「バイトのあと」（6文字）
    expect(headMainSize("バイトのあと", 30, 122)).toBe(20);
    expect(headMainSize("バイトのあと", 30, 122) * 6).toBeLessThanOrEqual(122);
  });

  it("灯りがなければ灯りの面を描かない", () => {
    const fake = fakeContext();
    drawWeekImage(fake.ctx, input("x", imageCells(dates, [], presets, TODAY, NOW)));
    expect(fake.fills.filter((f) => f.color === IMAGE_COLORS["lamp-soft"])).toHaveLength(0);
    expect(fake.texts.some((t) => t.text === "暇")).toBe(false);
  });

  it("描く関数の入力に、表示名・アイコンを渡す口がない", () => {
    // @ts-expect-error displayName は DrawInput にない
    const withName: DrawInput = { ...input("story"), displayName: "ゆう" };
    expect(withName).toBeDefined();
  });

  it("ファイル名は kokohima-<最初の日>.png", () => {
    expect(imageFileName(dates)).toBe("kokohima-2026-10-10.png");
  });
});

describe("色と書体", () => {
  const css = readFileSync(join(import.meta.dirname, "../index.css"), "utf8");
  const light = css.slice(0, css.indexOf("@media (prefers-color-scheme: dark)"));

  it("色は index.css の :root（ライト）の同じトークンの値と同じ", () => {
    for (const [name, value] of Object.entries(IMAGE_COLORS)) {
      expect(new RegExp(`--kh-${name}:\\s*(#[0-9a-fA-F]{6})`).exec(light)?.[1], name).toBe(value);
    }
  });

  it("書体の並びは --font-sans と同じ", () => {
    expect(/--font-sans:\s*([^;]+);/.exec(css)?.[1]).toBe(IMAGE_FONT_FAMILY);
  });
});

describe("共有と保存", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const nav = (over: Partial<Navigator>) => over as Navigator;

  it("ファイルの共有の判定：share・canShare がない・偽・例外なら偽", () => {
    expect(canShareImageFiles(nav({}))).toBe(false);
    expect(canShareImageFiles(nav({ share: async () => {} }))).toBe(false);
    expect(canShareImageFiles(nav({ share: async () => {}, canShare: () => false }))).toBe(false);
    expect(
      canShareImageFiles(
        nav({
          share: async () => {},
          canShare: () => {
            throw new TypeError("x");
          },
        }),
      ),
    ).toBe(false);
    const canShare = vi.fn(() => true);
    expect(canShareImageFiles(nav({ share: async () => {}, canShare }))).toBe(true);
    const files = (canShare.mock.calls[0] as unknown as [ShareData])[0].files ?? [];
    expect(files[0]?.type).toBe("image/png");
  });

  it("Web では入口と保存を出す。アプリでは保存を出さず、共有が使えなければ入口も出さない", () => {
    expect(showShareImageEntry()).toBe(true);
    expect(canSaveImage()).toBe(true);
    vi.stubEnv("MODE", "app");
    expect(canSaveImage()).toBe(false);
    expect(showShareImageEntry()).toBe(false);
    Object.defineProperty(navigator, "share", { value: async () => {}, configurable: true });
    Object.defineProperty(navigator, "canShare", { value: () => true, configurable: true });
    try {
      expect(showShareImageEntry()).toBe(true);
    } finally {
      Reflect.deleteProperty(navigator, "share");
      Reflect.deleteProperty(navigator, "canShare");
    }
  });

  it("保存は download を付けたリンクを押し、少しあとで一時的な URL を捨てる", () => {
    vi.useFakeTimers();
    const create = vi.fn(() => "blob:http://localhost/1");
    const revoke = vi.fn();
    const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    URL.createObjectURL = create;
    URL.revokeObjectURL = revoke;
    onTestFinished(() => {
      URL.createObjectURL = original.create;
      URL.revokeObjectURL = original.revoke;
    });
    const clicked: HTMLAnchorElement[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this);
    });
    const file = new File(["png"], "kokohima-2026-10-10.png", { type: "image/png" });
    saveImageFile(file);
    expect(create).toHaveBeenCalledWith(file);
    expect(clicked).toHaveLength(1);
    expect(clicked[0]?.download).toBe("kokohima-2026-10-10.png");
    expect(clicked[0]?.getAttribute("href")).toBe("blob:http://localhost/1");
    expect(document.querySelector("a[download]")).toBeNull();
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(REVOKE_AFTER_MS);
    expect(revoke).toHaveBeenCalledWith("blob:http://localhost/1");
  });

  it("共有の画面を閉じたこと（AbortError）を見分ける", () => {
    expect(isShareAbort(new DOMException("x", "AbortError"))).toBe(true);
    expect(isShareAbort(new DOMException("x", "NotAllowedError"))).toBe(false);
    expect(isShareAbort(null)).toBe(false);
  });
});
