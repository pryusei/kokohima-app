import type { ReactNode } from "react";
import { SIGNUP_SRC_PARAM_PATTERN } from "@kokohima/shared";
import { isAppShell } from "../native/shell";
import { buttonClass } from "../ui/Button";
import { AppleLogo, GoogleLogo } from "./ProviderLogos";
import { Reassurance } from "./Reassurance";

// ログインのボタン（docs/specs/T-32-line-login.md「6. 画面」、docs/specs/T-117-login-wording.md）。ログインの画面と招待の受け口で同じ並びにする。
// LINE を最初に置く（招待は LINE で届き、LINE の中のブラウザでも外に出ずにログインできるため）。Google は残す
// 初めての人も登録済みの人も同じボタンなので、文言は「〜ではじめる」にする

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

/**
 * 各ボタンの下の、受け取るものの一文（docs/specs/T-117-login-wording.md 決めたこと3）。
 * 実際に求めている scope と一致させる（apps/api/src/identity/infra/oidc.ts）：
 * LINE は openid だけ（bot_prompt なし）、Google は openid と email。
 * Apple の一文は、Apple を止めたビルドの JS に残らないよう、下のフラグの分岐の中に書く
 */
export const PROVIDER_NOTES = {
  line: "LINEから受け取るのは、ログイン用のIDだけ。友だちリスト・名前・アイコンは受け取らず、公式アカウントの友だち追加もありません。",
  google: "Googleから受け取るのは、ログイン用のIDとメールアドレスだけ。カレンダーの権限はここでは求めません。",
} as const;

/** 誰に見えるかの一文（F-07。ここ暇は友達にだけ見え、友達ごとに見せない相手も選べる） */
export const VISIBILITY_NOTE = "あなたのここ暇（暇な時間）は、ここ暇でつながった友達にだけ見えます。";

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
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3">
        {/* LINE の決まりの色（緑の地に白の太字）。トークンは index.css の brand-line。色は variant だけで決め、クラスを重ねない */}
        <ProviderButton note={PROVIDER_NOTES.line}>
          <a data-provider="line-login" className={buttonClass("line", { block: true })} href={loginStartUrl("line", returnTo, { retry: retryProvider === "line", src })}>
            LINEではじめる
          </a>
        </ProviderButton>
        <ProviderButton note={PROVIDER_NOTES.google}>
          <a className={buttonClass("google", { block: true })} href={loginStartUrl("google", returnTo, { src })}>
            <GoogleLogo />
            Googleではじめる
          </a>
        </ProviderButton>
        {/* Sign in with Apple は VITE_APPLE_LOGIN_ENABLED が "1" のときだけ（T-12）。本番のビルドでは文字列ごと落ちる */}
        {import.meta.env.VITE_APPLE_LOGIN_ENABLED === "1" && (
          <ProviderButton note="Appleから受け取るのは、ログイン用のIDとメールアドレスだけ。">
            <a data-provider="apple-login" className={buttonClass("apple", { block: true })} href={loginStartUrl("apple", returnTo, { src })}>
              <AppleLogo />
              Appleではじめる
            </a>
          </ProviderButton>
        )}
      </div>
      <p className="text-s text-ink-muted">{VISIBILITY_NOTE}</p>
      {/* ボタンの下にチェック付きの文で安心の3つ（T-95、T-117 決めたこと4）。ログインの画面と、招待・グループ・誘いのリンクの受け口で同じ */}
      <Reassurance />
    </div>
  );
}

function ProviderButton({ note, children }: { note: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      {children}
      <p className="text-xs text-ink-muted">{note}</p>
    </div>
  );
}
