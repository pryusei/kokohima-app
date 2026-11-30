import type { MyAvailability, PresetName, Presets } from "@kokohima/shared";
import { PRESET_NAMES, rowLabel, WEEKDAYS } from "./format";
import { cellKey, cellState, cellText, hasEnded, isPast, itemsByCell, weekRangeText } from "./week";

// 今見ている7日の自分のここ暇を、画像にして描く（docs/specs/T-79-availability-image.md「3.」）。
// 画面に依らない純粋な関数だけを置く。入力は形・日付・プリセット・マスの灯り・サイトの名前だけで、
// 表示名・アイコン・友達の情報を受け取る口を持たない（他人の情報が画像に入らないことを型で決める）

export type ImageFormat = "story" | "x";

/** 出す画像の大きさ（端末の画素比で拡大しない） */
export const IMAGE_SIZES: Record<ImageFormat, { width: number; height: number }> = {
  story: { width: 1080, height: 1920 },
  x: { width: 1200, height: 630 },
};

/**
 * 画像の色。いつもライトのトークン（index.css の :root）の値（決めたこと3）。
 * canvas は CSS 変数を読めないので値を持つ。index.css と同じであることを単体テストで確かめる
 */
export const IMAGE_COLORS = {
  bg: "#f8f7f6",
  surface: "#ffffff",
  "surface-sunken": "#f2f1f0",
  ink: "#23221e",
  "ink-muted": "#706d65",
  line: "#d6d3d0",
  lamp: "#ffcc17",
  "lamp-soft": "#fff5d1",
  "lamp-line": "#d9a90f",
} as const;

/** 書体（index.css の --font-sans と同じ。端末の標準の書体で、Web フォントは読まない） */
export const IMAGE_FONT_FAMILY = 'system-ui, -apple-system, "Hiragino Sans", "Noto Sans JP", "Yu Gothic UI", sans-serif';

export const SERVICE_NAME = "ここ暇";

export type ImageCell = { date: string; preset: PresetName; look: "lit" | "empty" | "past"; text: string };

/**
 * 7日×昼・夕方・夜のマスの灯り。どのマスに入るかは週の帯と同じ（itemsByCell）。
 * 手動・くり返し・今ひまを区別しない。終わった枠は入れない。灯ったマスの文字は、時間帯どおり（枠の名前がその行の今の名前と同じ。T-41）なら「暇」、
 * 時刻を指定した枠は開始の時刻、2つ以上は「暇」
 */
export function imageCells(dates: string[], items: MyAvailability[], presets: Presets, today: string, now: number): ImageCell[] {
  const active = items.filter((i) => !hasEnded(i, now));
  const byCell = itemsByCell(active, presets, today);
  return dates.flatMap((date) =>
    PRESET_NAMES.map((preset): ImageCell => {
      const cell = { date, preset };
      const state = cellState(byCell.get(cellKey(date, preset)), false, isPast(presets, cell, now));
      if (state.kind === "one") return { date, preset, look: "lit", text: cellText(cell, state, presets) };
      if (state.kind === "many") return { date, preset, look: "lit", text: "暇" };
      return { date, preset, look: state.kind === "past" ? "past" : "empty", text: "" };
    }),
  );
}

export const litCount = (cells: ImageCell[]) => cells.filter((c) => c.look === "lit").length;

/** 見出し「11/24〜11/30 のここ暇」 */
export const imageTitle = (dates: string[]) => `${weekRangeText(dates)} の${SERVICE_NAME}`;

/** ファイル名（名前・ID を入れない） */
export const imageFileName = (dates: string[]) => `kokohima-${dates[0] ?? ""}.png`;

/** 描くのに使う canvas の 2D の context の一部（テストでは命令を記録する偽物を渡す） */
export type DrawContext = Pick<
  CanvasRenderingContext2D,
  | "fillStyle"
  | "strokeStyle"
  | "lineWidth"
  | "font"
  | "textAlign"
  | "textBaseline"
  | "fillRect"
  | "beginPath"
  | "moveTo"
  | "arcTo"
  | "arc"
  | "closePath"
  | "fill"
  | "stroke"
  | "fillText"
>;

export type DrawInput = {
  format: ImageFormat;
  dates: string[];
  presets: Presets;
  cells: ImageCell[];
  /** サイトの名前（公開のオリジンのホスト名。本番は kokohima.app） */
  site: string;
};

type Rect = { x: number; y: number; w: number; h: number };
type TextSpot = { x: number; y: number; size: number; align: CanvasTextAlign };

type Layout = {
  brand: { x: number; y: number; size: number; dot: number };
  title: TextSpot;
  site: TextSpot;
  card: Rect;
  inset: number;
  /** 列の頭の高さ・行の頭の幅・マスの間 */
  head: number;
  side: number;
  gap: number;
  /** 日を行に並べる（縦長）か、列に並べる（横長。週の帯と同じ向き） */
  daysAs: "rows" | "columns";
  font: { main: number; sub: number; cell: number };
  radius: { card: number; cell: number };
  /** 時間帯の頭に終わりの時刻まで出すか */
  fullTime: boolean;
};

const LAYOUTS: Record<ImageFormat, Layout> = {
  story: {
    brand: { x: 88, y: 190, size: 56, dot: 22 },
    title: { x: 88, y: 320, size: 72, align: "left" },
    site: { x: 540, y: 1830, size: 40, align: "center" },
    card: { x: 56, y: 420, w: 968, h: 1320 },
    inset: 32,
    head: 120,
    side: 190,
    gap: 16,
    daysAs: "rows",
    font: { main: 44, sub: 30, cell: 48 },
    radius: { card: 32, cell: 18 },
    fullTime: true,
  },
  x: {
    brand: { x: 48, y: 64, size: 40, dot: 16 },
    title: { x: 1152, y: 64, size: 40, align: "right" },
    site: { x: 1152, y: 598, size: 26, align: "right" },
    card: { x: 32, y: 112, w: 1136, h: 446 },
    inset: 24,
    head: 76,
    side: 132,
    gap: 10,
    daysAs: "columns",
    font: { main: 30, sub: 22, cell: 34 },
    radius: { card: 20, cell: 12 },
    fullTime: false,
  },
};

const font = (size: number, bold = false) => `${bold ? "bold " : ""}${size}px ${IMAGE_FONT_FAMILY}`;

function roundRect(ctx: DrawContext, r: Rect, radius: number) {
  const k = Math.min(radius, r.w / 2, r.h / 2);
  ctx.beginPath();
  ctx.moveTo(r.x + k, r.y);
  ctx.arcTo(r.x + r.w, r.y, r.x + r.w, r.y + r.h, k);
  ctx.arcTo(r.x + r.w, r.y + r.h, r.x, r.y + r.h, k);
  ctx.arcTo(r.x, r.y + r.h, r.x, r.y, k);
  ctx.arcTo(r.x, r.y, r.x + r.w, r.y, k);
  ctx.closePath();
}

function text(ctx: DrawContext, value: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign, bold = false) {
  ctx.font = font(size, bold);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.fillText(value, x, y);
}

/**
 * 頭の主の行の文字の大きさ。週の帯と同じく、3文字以上の名前（「4限のあと」「バイトのあと」）は1段小さく（0.75倍）し、
 * それでも頭の幅に収まらなければ収まる大きさ（1文字を1字幅とみなす）まで小さくする（T-41・T-79「3.」）
 */
export function headMainSize(value: string, main: number, width: number): number {
  if (value.length <= 2) return main;
  return Math.min(main * 0.75, Math.floor(width / value.length));
}

/** 頭の2行（太い主の行と、薄い副の行）。fit（頭に使える幅）を渡すと、主の行を名前の長さで小さくする（時間帯の頭だけ） */
function label(ctx: DrawContext, lines: [string, string], x: number, center: number, layout: Layout, align: CanvasTextAlign, fit?: number) {
  const { main, sub } = layout.font;
  text(ctx, lines[0], x, center - sub * 0.6, fit === undefined ? main : headMainSize(lines[0], main, fit), IMAGE_COLORS.ink, align, true);
  text(ctx, lines[1], x, center + main * 0.6, sub, IMAGE_COLORS["ink-muted"], align);
}

/** 日の頭：「11/24」と曜日（「今日」とは書かない。画像は今日を過ぎても見られるため） */
function dayLines(date: string): [string, string] {
  const [, m, d] = date.split("-").map(Number);
  return [`${m}/${d}`, WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()] ?? ""];
}

/** 時間帯の頭：本人の今の名前（「4限のあと」。T-41）と時刻 */
function presetLines(presets: Presets, preset: PresetName, full: boolean): [string, string] {
  const { start, end } = presets[preset];
  return [rowLabel(presets, preset), full ? `${start}〜${end}` : start];
}

const CELL_FILL: Record<ImageCell["look"], string> = {
  lit: IMAGE_COLORS["lamp-soft"],
  empty: IMAGE_COLORS.surface,
  past: IMAGE_COLORS["surface-sunken"],
};

/** 画像を描く。canvas の大きさは IMAGE_SIZES に合わせておく（prepare は呼ぶ側） */
export function drawWeekImage(ctx: DrawContext, input: DrawInput) {
  const layout = LAYOUTS[input.format];
  const size = IMAGE_SIZES[input.format];
  const { card, inset, head, side, gap } = layout;

  ctx.fillStyle = IMAGE_COLORS.bg;
  ctx.fillRect(0, 0, size.width, size.height);

  // サービスの名前（左に灯りの丸）と見出し
  const { brand } = layout;
  ctx.fillStyle = IMAGE_COLORS.lamp;
  ctx.beginPath();
  ctx.arc(brand.x + brand.dot, brand.y, brand.dot, 0, Math.PI * 2);
  ctx.fill();
  text(ctx, SERVICE_NAME, brand.x + brand.dot * 2 + brand.dot, brand.y, brand.size, IMAGE_COLORS.ink, "left", true);
  text(ctx, imageTitle(input.dates), layout.title.x, layout.title.y, layout.title.size, IMAGE_COLORS.ink, layout.title.align, true);

  // 表の面
  roundRect(ctx, card, layout.radius.card);
  ctx.fillStyle = IMAGE_COLORS.surface;
  ctx.fill();

  const days = input.dates;
  const columns = layout.daysAs === "columns" ? days.length : PRESET_NAMES.length;
  const rows = layout.daysAs === "columns" ? PRESET_NAMES.length : days.length;
  const x0 = card.x + inset + side;
  const y0 = card.y + inset + head;
  const cellW = (card.w - inset * 2 - side - gap * (columns - 1)) / columns;
  const cellH = (card.h - inset * 2 - head - gap * (rows - 1)) / rows;
  const colX = (c: number) => x0 + c * (cellW + gap);
  const rowY = (r: number) => y0 + r * (cellH + gap);
  const headCenter = card.y + inset + head / 2;
  const sideX = card.x + inset;

  // 列の頭と行の頭
  for (let c = 0; c < columns; c++) {
    const preset = layout.daysAs !== "columns";
    const lines = preset ? presetLines(input.presets, PRESET_NAMES[c] ?? "day", layout.fullTime) : dayLines(days[c] ?? "");
    label(ctx, lines, colX(c) + cellW / 2, headCenter, layout, "center", preset ? cellW : undefined);
  }
  for (let r = 0; r < rows; r++) {
    const preset = layout.daysAs === "columns";
    const lines = preset ? presetLines(input.presets, PRESET_NAMES[r] ?? "day", layout.fullTime) : dayLines(days[r] ?? "");
    label(ctx, lines, sideX, rowY(r) + cellH / 2, layout, "left", preset ? side - gap : undefined);
  }

  // マス
  const cells = new Map(input.cells.map((c) => [cellKey(c.date, c.preset), c]));
  days.forEach((date, d) => {
    PRESET_NAMES.forEach((preset, p) => {
      const cell = cells.get(cellKey(date, preset));
      const look = cell?.look ?? "empty";
      const [c, r] = layout.daysAs === "columns" ? [d, p] : [p, d];
      const rect = { x: colX(c), y: rowY(r), w: cellW, h: cellH };
      roundRect(ctx, rect, layout.radius.cell);
      ctx.fillStyle = CELL_FILL[look];
      ctx.fill();
      if (look !== "past") {
        ctx.strokeStyle = look === "lit" ? IMAGE_COLORS["lamp-line"] : IMAGE_COLORS.line;
        ctx.lineWidth = look === "lit" ? 4 : 2;
        ctx.stroke();
      }
      if (cell?.text) text(ctx, cell.text, rect.x + rect.w / 2, rect.y + rect.h / 2, layout.font.cell, IMAGE_COLORS.ink, "center", true);
    });
  });

  text(ctx, input.site, layout.site.x, layout.site.y, layout.site.size, IMAGE_COLORS["ink-muted"], layout.site.align);
}
