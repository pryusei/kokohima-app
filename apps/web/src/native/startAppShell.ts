import { openFromOutside } from "../router";
import { startAppLinkListener } from "./appLinks";
import { interceptExternalLinkClick } from "./openExternal";
import { isAppShell } from "./shell";

/**
 * iOS のアプリの中だけ：外のリンクを WebView で開かない・Universal Links で届いた経路を外から開いた扱いで開く
 * （docs/specs/T-72-ios-app.md「振る舞い 4.」「5.」）。Web では何もしない
 */
export function startAppShell(): void {
  if (!isAppShell()) return;
  document.addEventListener("click", (event) => interceptExternalLinkClick(event));
  void startAppLinkListener((path) => openFromOutside(path)).catch(() => undefined);
}
