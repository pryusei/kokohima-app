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

export const canvasToPng = (canvas: HTMLCanvasElement) =>
  new Promise<Blob | null>((resolve) => {
    try {
      canvas.toBlob(resolve, "image/png");
    } catch {
      resolve(null);
    }
  });
