import { drawWeekImage, IMAGE_SIZES, type DrawInput } from "./shareImage";

// 画像を canvas に描いて PNG にする（docs/specs/T-79-availability-image.md「1.」「3.」）。
// シート（ShareImageSheet）からだけ読む。画像は端末の中だけで作り、サーバーに送らない

/** canvas を画像の大きさにして描く。2D の context を使えなければ false */
export function renderToCanvas(canvas: HTMLCanvasElement, input: DrawInput): boolean {
  const { width, height } = IMAGE_SIZES[input.format];
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;
  drawWeekImage(ctx, input);
  return true;
}

/** data: URL（base64）を Blob に直す。CSP の connect-src で fetch(data:) は使えないので、自分で組み立てる */
export function dataUrlToBlob(url: string, type: string): Blob | null {
  const comma = url.indexOf(",");
  if (!url.startsWith(`data:${type};base64,`) || comma < 0) return null;
  const binary = atob(url.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}

/**
 * canvas を PNG にする。toBlob ではなく toDataURL（その場で作る）を使う。
 * toBlob はブラウザの手が空いたときに作るので、画面が動いている間は1〜5秒待つことがあり、
 * その間「画像を保存」が押せなかった（docs/specs/T-79-availability-image.md 決めたこと1）
 */
export async function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob | null> {
  try {
    return dataUrlToBlob(canvas.toDataURL("image/png"), "image/png");
  } catch {
    return null;
  }
}
