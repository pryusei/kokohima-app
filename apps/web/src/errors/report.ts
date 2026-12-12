import { CLIENT_ERROR_NAMES, type ClientErrorKind, type ClientErrorName, type ClientErrorReport, type ClientErrorRoute } from "@kokohima/shared";
import { ApiError } from "../api/client";
import { isSheetPath, TAB_PATHS } from "../router";

// 画面のエラーを集めて送る（docs/specs/T-18-client-errors.md「2.」〜「4.」）。
// 送るのは決めた値の一覧から選んだ4項目（種類・例外の名前・ID を伏せた画面の経路・アプリのバージョン）だけ。
// 例外のメッセージ・スタック・URL の query とフラグメント・トークン・表示名・User-Agent は送らない

export const CLIENT_ERRORS_PATH = "/api/v1/client-errors";
/** 1ページ（読み込みから次の読み込みまで）で送る上限 */
export const MAX_REPORTS_PER_PAGE = 10;

/** ID を持つシートの経路（router.ts の isSheetPath の ID の位置を :id に伏せる） */
const SHEET_WITH_ID = /^\/(broadcasts|invites|meetups|friends)\/[^/]+$/;

/** そのままの値で送る経路（下のタブ以外。仕様書の `route` の表） */
const FIXED_ROUTES: readonly ClientErrorRoute[] = [
  "/invites/new",
  "/broadcasts/new",
  "/welcome",
  "/notifications",
  "/settings",
  "/settings/calendar",
  "/settings/presets",
  "/settings/notifications",
  "/settings/install",
  "/settings/account",
  "/settings/contact",
  "/settings/blocks",
  "/login",
  "/invite",
  "/auth/complete",
  "/privacy",
  "/terms",
];

/** location.pathname を `route` の値に当てはめる（query とフラグメントは渡さない）。どれにも当たらなければ other */
export function routeOf(pathname: string): ClientErrorRoute {
  if ((TAB_PATHS as readonly string[]).includes(pathname)) return pathname as ClientErrorRoute;
  if ((FIXED_ROUTES as readonly string[]).includes(pathname)) return pathname as ClientErrorRoute;
  if (isSheetPath(pathname)) {
    const group = SHEET_WITH_ID.exec(pathname)?.[1];
    if (group) return `/${group}/:id` as ClientErrorRoute;
  }
  return "other";
}

/** Error（DOMException を含む）のときだけ name を読み、一覧にあればその値。ほかは other */
export function nameOf(error: unknown): ClientErrorName {
  const isError = error instanceof Error || (typeof DOMException !== "undefined" && error instanceof DOMException);
  if (!isError) return "other";
  const name = (error as Error).name;
  return (CLIENT_ERROR_NAMES as readonly string[]).includes(name) ? (name as ClientErrorName) : "other";
}

/** 送ったものの鍵（kind＋name＋route）と、扱った例外（描画の例外を error として重ねて送らない） */
let sentKeys = new Set<string>();
let sentErrors = new WeakSet<object>();

/** テストの間で、1ページの間の状態を戻す */
export function resetClientErrorReporting() {
  sentKeys = new Set();
  sentErrors = new WeakSet();
}

const isObject = (v: unknown): v is object => (typeof v === "object" && v !== null) || typeof v === "function";

/**
 * エラーを1件送る。ApiError（API の失敗・通信できない）とオフラインの間は送らず、1回・10件の枠も使わない。
 * 同じ kind＋name＋route は1ページで1回、全部で10件まで。送る処理の失敗は握りつぶし、もう一度送らない
 */
export function reportClientError(kind: ClientErrorKind, error: unknown): void {
  try {
    if (error instanceof ApiError) return;
    // オフラインの間は送らないので、同じ例外の印も付けない（つながってからもう一度起きたら送れるように）
    if (!navigator.onLine) return;
    if (isObject(error)) {
      if (sentErrors.has(error)) return;
      sentErrors.add(error);
    }
    const report: ClientErrorReport = { kind, name: nameOf(error), route: routeOf(window.location.pathname), appVersion: __APP_VERSION__ };
    const key = `${report.kind}|${report.name}|${report.route}`;
    if (sentKeys.has(key) || sentKeys.size >= MAX_REPORTS_PER_PAGE) return;
    sentKeys.add(key);
    // apiFetch は使わない（アクセストークンを付けず、401 で更新しない）。sendBeacon・no-cors は使わない（仕様書「4.」）
    void fetch(CLIENT_ERRORS_PATH, {
      method: "POST",
      keepalive: true,
      credentials: "omit",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(report),
    }).catch(() => undefined);
  } catch {
    // 送る処理の失敗は握りつぶす（エラーの報告がエラーを生んでループしないように）
  }
}

/** 描画の例外として送る（ErrorBoundary から）。同じ例外を error で重ねて送らない */
export const reportRenderError = (error: unknown) => reportClientError("render", error);

/**
 * window の error・unhandledrejection を集め始める（main.tsx で、zodConfig の直後に1回）。
 * error は次のタスクで送る（ErrorBoundary が捕まえた描画の例外が window にも流れたとき、先に render として覚えるため）
 */
export function startErrorReporting(target: Window = window): void {
  target.addEventListener("error", (event: ErrorEvent) => {
    const error: unknown = event.error;
    setTimeout(() => reportClientError("error", error), 0);
  });
  target.addEventListener("unhandledrejection", (event: PromiseRejectionEvent) => {
    reportClientError("unhandled_rejection", event.reason);
  });
}
