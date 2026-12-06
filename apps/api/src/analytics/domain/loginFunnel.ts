import { inAppBrowserOf } from "@kokohima/shared";

// ログインの画面から登録までの間の段（docs/specs/T-85-signup-funnel.md 決めたこと1〜3、「データ」）。
// 純粋な関数だけを置く（Cloudflare・D1・Hono・fetch を import しない）。User-Agent・URL のクエリは返さない（決めた値だけ）

/** 数える段（決めたこと1） */
export const FUNNEL_STEPS = ["login_view", "auth_start", "callback_ok", "callback_fail"] as const;
export type FunnelStep = (typeof FUNNEL_STEPS)[number];

/** ログインの画面へのリンクの `?from=`（決めたこと2）。ほかは other */
export const LOGIN_FROMS = ["lp_header", "lp_hero", "lp_end"] as const;
export const LOGIN_FROM_VALUES = [...LOGIN_FROMS, "other"] as const;
export type LoginFrom = (typeof LOGIN_FROM_VALUES)[number];

/** 列 `browser` の値（決めたこと3。youtube は T-101 で足した）。どのアプリ内ブラウザでもなければ normal */
export const FUNNEL_BROWSERS = ["line", "x", "instagram", "tiktok", "facebook", "youtube", "normal"] as const;
export type FunnelBrowser = (typeof FUNNEL_BROWSERS)[number];

/** callback_ok の detail（利用者を新しく作ったか） */
export type CallbackOkDetail = "new" | "existing";

/** ログインの方法（login_view のほかの段の provider） */
export type FunnelProvider = "google" | "apple" | "line";

/** 表の1行の鍵のうち、日とブラウザを除いたもの。provider と detail は決めた値だけ（「データ」。callback_fail の detail は login_failed の理由） */
export type FunnelRow =
  | { step: "login_view"; provider: ""; detail: LoginFrom }
  | { step: "auth_start"; provider: FunnelProvider; detail: "" }
  | { step: "callback_ok"; provider: FunnelProvider; detail: CallbackOkDetail }
  | { step: "callback_fail"; provider: FunnelProvider; detail: string };

/** `?from=` の1つめの値が決めた3つのどれかならそれ、ほか（付いていない・知らない値）は other */
export function loginFrom(url: URL): LoginFrom {
  const from = url.searchParams.get("from");
  return from !== null && (LOGIN_FROMS as readonly string[]).includes(from) ? (from as LoginFrom) : "other";
}

/** 要求の User-Agent から、アプリ内ブラウザの種類（T-82 の inAppBrowserOf。null は normal） */
export const funnelBrowser = (userAgent: string | null | undefined): FunnelBrowser => inAppBrowserOf(userAgent) ?? "normal";

/** callback_ok の detail */
export const callbackOkDetail = (created: boolean): CallbackOkDetail => (created ? "new" : "existing");
