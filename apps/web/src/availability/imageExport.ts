import { isAppShell, publicOrigin } from "../native/shell";

// 画像の共有・保存と、使えるかの判定（docs/specs/T-79-availability-image.md「4.」「5.」）。
// 週の帯からも読むので、描く処理（imageCanvas.ts）は入れない（シートを開いたときだけ読む）。
// 画像は端末の中だけで作り、サーバーに送らない。ストレージにも書かない

/** 保存のあと、一時的な URL を捨てるまで */
export const REVOKE_AFTER_MS = 10_000;

/** ファイルの共有（Web Share API）を使えるか。share・canShare があり、PNG のファイルを渡せるときだけ */
export function canShareImageFiles(nav: Navigator | undefined = globalThis.navigator): boolean {
  if (!nav || typeof nav.share !== "function" || typeof nav.canShare !== "function") return false;
  try {
    return nav.canShare({ files: [new File([new Uint8Array()], "kokohima.png", { type: "image/png" })] });
  } catch {
    return false;
  }
}

/** 入口のボタンを出すか。アプリ（WKWebView）では保存ができないので、共有を使えるときだけ（「5.」） */
export const showShareImageEntry = () => !isAppShell() || canShareImageFiles();

/** 画像の保存を出すか（Web だけ。WKWebView は download のリンクを受け取らない） */
export const canSaveImage = () => !isAppShell();

/** 画像に書くサイトの名前（公開のオリジンのホスト名） */
export function siteName(): string {
  try {
    return new URL(publicOrigin()).host;
  } catch {
    return "kokohima.app";
  }
}

/** download を付けたリンクを押して保存する。一時的な URL は少しあとで捨てる */
export function saveImageFile(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.rel = "noopener";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
}

/** 本人が共有の画面を閉じた */
export const isShareAbort = (error: unknown) => typeof error === "object" && error !== null && (error as { name?: unknown }).name === "AbortError";
