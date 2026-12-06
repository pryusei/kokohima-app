// CSP のために、ほかのモジュールより先に Zod の設定を読む
import "./zodConfig";
// 画面のエラーを集め始める（Service Worker の登録より前。docs/specs/T-18-client-errors.md「2.」）
import "./errors/listen";
import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { AuthProvider } from "./auth/AuthProvider";
import { ErrorBoundary } from "./errors/ErrorBoundary";
import { startInstallListener } from "./install/install";
import { startAppShell } from "./native/startAppShell";
import { registerServiceWorker } from "./notifications/push";
import { startPushOpenListener } from "./notifications/pushOpen";
import { createQueryClient } from "./queryClient";
import "./index.css";

registerServiceWorker();
startPushOpenListener();
startInstallListener();
startAppShell();

const root = document.getElementById("root");
if (!root) throw new Error("root element not found");

createRoot(root).render(
  <StrictMode>
    {/* 描画の例外（AuthProvider の中も）を捕まえ、TanStack Query に頼らずに静かな画面を出す（T-18） */}
    <ErrorBoundary>
      <QueryClientProvider client={createQueryClient()}>
        {/* ログインの完了画面では、完了のAPIがトークンを返すので起動時の更新はしない */}
        <AuthProvider skipInitialRefresh={window.location.pathname === "/auth/complete"}>
          <App />
        </AuthProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>,
);
