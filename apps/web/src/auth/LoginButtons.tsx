import { SIGNUP_SRC_PARAM_PATTERN } from "@kokohima/shared";
import { isAppShell } from "../native/shell";
import { buttonClass } from "../ui/Button";
import { AppleLogo, GoogleLogo } from "./ProviderLogos";
import { Reassurance } from "./Reassurance";

// ログインのボタン（docs/specs/T-32-line-login.md「6. 画面」）。ログインの画面と招待の受け口で同じ並びにする。
// LINE を最初に置く（招待は LINE で届き、LINE の中のブラウザでも外に出ずにログインできるため）。Google は残す

export type LoginProvider = "line" | "google" | "apple";

/**
 * ログインの開始の URL。retry は失敗後の再試行（T-124 決めたこと5）。src はログインの画面の `?src=`（来た元）で、
 * 形が合うときだけ足す（docs/specs/T-125-signup-src-fix.md 決めたこと5）。決めた種類かはサーバーが確かめる
 */
export const loginStartUrl = (provider: LoginProvider, returnTo: string, { retry = false, src }: { retry?: boolean; src?: string | null } = {}) =>
  `/api/v1/auth/${provider}/start?returnTo=${encodeURIComponent(returnTo)}${retry ? "&retry=1" : ""}${
    src && SIGNUP_SRC_PARAM_PATTERN.test(src) ? `&src=${src}` : ""
  }`;

/** iOS のアプリでログインできるようになるまで（T-73）の、ボタンの代わりの一文（docs/specs/T-72-ios-app.md 決めたこと9） */
export const APP_LOGIN_PENDING = "アプリでのログインは、次の更新で使えるようになります";

export function LoginButtons({
  returnTo,
  retryProvider,
  src,
}: {
  returnTo: string;
  /** 失敗したプロバイダ（T-124 決めたこと7）。LINE のときは再試行として開始する */
  retryProvider?: LoginProvider;
  /** ログインの画面の `?src=`（T-125 決めたこと5）。開始の URL に載せる */
  src?: string | null;
}) {
  if (isAppShell()) {
    return (
      <p role="status" className="text-s text-ink-muted">
        {APP_LOGIN_PENDING}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {/* ボタンの上に安心の3つ（docs/specs/T-95-login-reassurance.md 決めたこと1）。ログインの画面と、招待・グループ・誘いのリンクの受け口で同じ */}
      <div className="pb-1">
        <Reassurance />
      </div>
      {/* LINE の決まりの色（緑の地に白の太字）。トークンは index.css の brand-line。色は variant だけで決め、クラスを重ねない */}
      <a
        data-provider="line-login"
        className={buttonClass("line", { block: true })}
        href={loginStartUrl("line", returnTo, { retry: retryProvider === "line", src })}
      >
        LINEでログイン
      </a>
      <a className={buttonClass("google", { block: true })} href={loginStartUrl("google", returnTo, { src })}>
        <GoogleLogo />
        Googleでログイン
      </a>
      {/* Sign in with Apple は VITE_APPLE_LOGIN_ENABLED が "1" のときだけ（T-12）。本番のビルドでは文字列ごと落ちる */}
      {import.meta.env.VITE_APPLE_LOGIN_ENABLED === "1" && (
        <a
          data-provider="apple-login"
          className={buttonClass("apple", { block: true })}
          href={loginStartUrl("apple", returnTo, { src })}
        >
          <AppleLogo />
          Appleでログイン
        </a>
      )}
    </div>
  );
}
