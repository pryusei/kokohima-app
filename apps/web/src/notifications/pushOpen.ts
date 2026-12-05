import { isNotificationPath } from "@kokohima/shared";
import { openFromOutside } from "../router";
import { isAppShell } from "../native/shell";

// プッシュを押したとき、開いている窓の中で行き先へ移る（docs/specs/T-104-push-open-target.md「2.」）。
// Service Worker（public/sw.js）が窓を前に出してから { type: "kokohima:open", path } を送る。
// 再読み込みしないので、メモリのアクセストークンと開いていた画面の状態はそのまま

export const OPEN_MESSAGE = "kokohima:open";

/** 受け取った知らせが決めた形の行き先なら、その画面へ移る。今と同じ画面なら何もしない */
export function handlePushOpenMessage(data: unknown): void {
  if (!data || typeof data !== "object") return;
  const { type, path } = data as { type?: unknown; path?: unknown };
  if (type !== OPEN_MESSAGE || !isNotificationPath(path)) return;
  if (window.location.pathname + window.location.search === path) return;
  // メール・Universal Links から開いたのと同じく、外から開いた扱い（閉じると goBack の fallback へ移る）
  openFromOutside(path);
}

export function startPushOpenListener(): void {
  // iOS のアプリの WebView では Service Worker を登録しない（push.ts の registerServiceWorker と同じ）
  if (isAppShell()) return;
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker.addEventListener("message", (event) => handlePushOpenMessage(event.data));
  // addEventListener では、読み込みが終わるまで知らせが届かない。今から受け取る
  navigator.serviceWorker.startMessages?.();
}
