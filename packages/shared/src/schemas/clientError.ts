import * as z from "zod";

// 画面のエラーの報告（docs/specs/T-18-client-errors.md「API」）。自由な文字列は受けず、どの項目も決めた値の一覧から選ぶ
// （画面の側の誤りで個人情報が入っても、サーバーで止まるように）。画面・API・API のログの許可リストで同じ値を使う

export const CLIENT_ERROR_KINDS = ["error", "unhandled_rejection", "render", "push_subscribe", "sw_register", "chunk_load"] as const;
export type ClientErrorKind = (typeof CLIENT_ERROR_KINDS)[number];

export const CLIENT_ERROR_NAMES = [
  "TypeError",
  "RangeError",
  "SyntaxError",
  "ReferenceError",
  "AbortError",
  "NotAllowedError",
  "InvalidStateError",
  "QuotaExceededError",
  "SecurityError",
  "NetworkError",
  "ZodError",
  "Error",
  "other",
] as const;
export type ClientErrorName = (typeof CLIENT_ERROR_NAMES)[number];

/**
 * ID を伏せた画面の経路（apps/web/src/App.tsx と router.ts の振り分けと同じ。仕様書の `route` の表）。
 * 画面の経路を足したら、この一覧と仕様書の表を同じPRで直す
 */
export const CLIENT_ERROR_ROUTES = [
  // 下のタブ
  "/",
  "/availability",
  "/invites",
  "/friends",
  // URL を持つシート
  "/invites/new",
  "/broadcasts/new",
  "/invites/:id",
  "/broadcasts/:id",
  "/meetups/:id",
  "/friends/:id",
  // ログインしてから開く画面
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
  // ログインの状態によらず開く画面
  "/login",
  "/invite",
  "/auth/complete",
  "/privacy",
  "/terms",
  "other",
] as const;
export type ClientErrorRoute = (typeof CLIENT_ERROR_ROUTES)[number];

/** アプリのバージョン：git の短い SHA か、UTC のビルドの日時 YYYYMMDDHHmm */
export const APP_VERSION_PATTERN = /^([0-9a-f]{7,12}|\d{12})$/;

export const clientErrorReportSchema = z
  .object({
    kind: z.enum(CLIENT_ERROR_KINDS),
    name: z.enum(CLIENT_ERROR_NAMES),
    route: z.enum(CLIENT_ERROR_ROUTES),
    appVersion: z.string().regex(APP_VERSION_PATTERN),
  })
  .strict();
export type ClientErrorReport = z.infer<typeof clientErrorReportSchema>;
