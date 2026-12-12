import { isAppShell } from "../native/shell";
import { buttonClass } from "../ui/Button";
import { AppleLogo, GoogleLogo } from "./ProviderLogos";
import { Reassurance } from "./Reassurance";

// ログインのボタン（docs/specs/T-32-line-login.md「6. 画面」）。ログインの画面と招待の受け口で同じ並びにする。
// LINE を最初に置く（招待は LINE で届き、LINE の中のブラウザでも外に出ずにログインできるため）。Google は残す

export type LoginProvider = "line" | "google" | "apple";

export const loginStartUrl = (provider: LoginProvider, returnTo: string, retry = false) =>
  `/api/v1/auth/${provider}/start?returnTo=${encodeURIComponent(returnTo)}${retry ? "&retry=1" : ""}`;

/** iOS のアプリでログインできるようになるまで（T-73）の、ボタンの代わりの一文（docs/specs/T-72-ios-app.md 決めたこと9） */
export const APP_LOGIN_PENDING = "アプリでのログインは、次の更新で使えるようになります";

export function LoginButtons({
  returnTo,
  retryProvider,
}: {
  returnTo: string;
  /** 失敗したプロバイダ（T-124 決めたこと7）。LINE のときは再試行として開始する */
  retryProvider?: LoginProvider;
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
        href={loginStartUrl("line", returnTo, retryProvider === "line")}
      >
        LINEでログイン
      </a>
      <a className={buttonClass("google", { block: true })} href={loginStartUrl("google", returnTo)}>
        <GoogleLogo />
        Googleでログイン
      </a>
      {/* Sign in with Apple は VITE_APPLE_LOGIN_ENABLED が "1" のときだけ（T-12）。本番のビルドでは文字列ごと落ちる */}
      {import.meta.env.VITE_APPLE_LOGIN_ENABLED === "1" && (
        <a
          data-provider="apple-login"
          className={buttonClass("apple", { block: true })}
          href={loginStartUrl("apple", returnTo)}
        >
          <AppleLogo />
          Appleでログイン
        </a>
      )}
    </div>
  );
}
