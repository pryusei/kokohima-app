// CSP のために、ほかのモジュールより先に Zod の設定を読む
import "./zodConfig";
import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { AuthProvider } from "./auth/AuthProvider";
import { startInstallListener } from "./install/install";
import { startAppLinkListener } from "./native/appLinks";
import { interceptExternalLinkClick } from "./native/openExternal";
import { isAppShell } from "./native/shell";
import { registerServiceWorker } from "./notifications/push";
import { createQueryClient } from "./queryClient";
import { navigate } from "./router";
import "./index.css";

registerServiceWorker();
startInstallListener();
// iOS のアプリの中だけ：外のリンクを WebView で開かない・Universal Links で届いた経路を開く（docs/specs/T-72-ios-app.md「4.」「5.」）
if (isAppShell()) {
  document.addEventListener("click", (event) => interceptExternalLinkClick(event));
  void startAppLinkListener((path) => navigate(path)).catch(() => undefined);
}

const root = document.getElementById("root");
if (!root) throw new Error("root element not found");

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={createQueryClient()}>
      {/* ログインの完了画面では、完了のAPIがトークンを返すので起動時の更新はしない */}
      <AuthProvider skipInitialRefresh={window.location.pathname === "/auth/complete"}>
        <App />
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
);
