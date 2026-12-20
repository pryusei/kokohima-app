import { withOpenExternalBrowser } from "../line/line";
import { InAppBrowserNotice } from "../line/InAppBrowserNotice";
import { LoginButtons, type LoginProvider } from "../auth/LoginButtons";
import { isAppShell } from "../native/shell";
import { LegalLinks } from "./LegalDocument";
import { useDocumentTitle } from "../ui/documentTitle";
// ログイン画面（docs/specs/T-01-auth.md、キャンバス「2 ログイン」、docs/specs/T-117-login-wording.md）

export const LOGIN_HEADING = "無料ではじめる";
export const LOGIN_LEAD = "初めての方も、LINEかGoogleでアカウントを作れます。";
/** LINE と Google は別のアカウントになり、まとめられない（T-32 決めたこと5・利用規約 第3条）ので、前回と同じ方法を選んでもらう */
export const LOGIN_RETURNING = "登録済みの方は、前回と同じ方法（LINEまたはGoogle）でログインしてください。別の方法だと、別のアカウントになります。";
/**
 * ログインのあとに何が起きるか。新しい人は表示名を決める（名前の画面 T-31）。そのあと /start（T-93）か開こうとしていた画面に進み、
 * ここ暇を置かずに「みんな」へ進んでもよいので、置くことを必須に読ませない
 */
export const LOGIN_NEXT = "初めての方は、ログインのあとに表示名を決めます。暇な時間は、あとからでも置けます。";

export function LoginPage({ search }: { search: string }) {
  useDocumentTitle("ログイン");
  const params = new URLSearchParams(search);
  const failed = params.get("error") === "login_failed";
  // 失敗したプロバイダ（T-124 決めたこと6・7）。知らない値は無視する
  const providerParam = params.get("provider");
  const failedProvider: LoginProvider | undefined =
    failed && (providerParam === "line" || providerParam === "google" || providerParam === "apple")
      ? providerParam
      : undefined;
  const withdrawn = params.get("withdrawn") === "1";
  const returnTo = params.get("returnTo") ?? "/";
  // 来た元（紹介のページのログインのリンクに Worker が足したもの）を、ログインの開始に載せる（docs/specs/T-125-signup-src-fix.md 決めたこと5）
  const src = params.get("src");

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-8 px-6 py-12">
      <div className="flex flex-col gap-4">
        <Windows />
        <h1 className="text-xxl font-bold">ここ暇</h1>
        <p className="text-ink-muted">
          この時間なら、誘っていいよ。
          <br />
          暇な時間を友達に見せて、気軽に誘い合えます。
        </p>
      </div>
      {withdrawn && (
        <p role="status" className="rounded-m bg-surface-sunken px-4 py-3">
          今まで使ってくれてありがとう。またいつでも待ってるね。
        </p>
      )}
      {failed && (
        // 断りや失敗は赤やエラー色で驚かせない
        <p role="status" className="rounded-m bg-surface-sunken px-4 py-3">
          ログインできませんでした。もう一度お試しください。
          {failedProvider === "line" && (
            <>
              <br />
              LINEアプリに切り替わって戻れなかったのかもしれません。もう一度押すと、このブラウザの中で続けられる方法で試します。
            </>
          )}
        </p>
      )}
      {/* アプリ内ブラウザの帯（LINE は T-28、X・Instagram・TikTok・Facebook は T-82「4.」、YouTube は T-101） */}
      <InAppBrowserNotice reopenHref={withOpenExternalBrowser(`${window.location.pathname}${search}`)} />
      {isAppShell() ? (
        // iOS のアプリではまだログインできないので、ボタンの代わりの一文だけ。登録・ログインの説明は出さない（T-117 決めたこと6）
        <>
          <h2 className="sr-only">ログイン</h2>
          <LoginButtons returnTo={returnTo} retryProvider={failedProvider} src={src} />
        </>
      ) : (
        // 初めての人が「ログイン」で引き返さないよう、登録もここでできると先に言う（docs/specs/T-117-login-wording.md 決めたこと1・5）
        <section aria-labelledby="login-heading" className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <h2 id="login-heading" className="text-xl font-bold">
              {LOGIN_HEADING}
            </h2>
            <p>{LOGIN_LEAD}</p>
            <p className="text-s text-ink-muted">{LOGIN_RETURNING}</p>
          </div>
          <LoginButtons returnTo={returnTo} retryProvider={failedProvider} src={src} />
          <p>{LOGIN_NEXT}</p>
        </section>
      )}
      {/* 同意はこの1行で取る。チェックボックスも同意の記録もない（docs/specs/T-19-privacy-terms.md 決めたこと7） */}
      <LegalLinks consent />
    </main>
  );
}

/** 夜の窓。いくつかだけ灯っている（表紙と同じ形） */
export function Windows() {
  const lit = [1, 5];
  return (
    <div aria-hidden="true" className="grid w-fit grid-cols-3 gap-2">
      {Array.from({ length: 6 }, (_, i) => (
        <span key={i} className={`h-5 w-7 rounded-s ${lit.includes(i) ? "bg-lamp" : "bg-line"}`} />
      ))}
    </div>
  );
}
