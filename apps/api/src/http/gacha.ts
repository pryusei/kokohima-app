import { isGachaId } from "@kokohima/shared/gacha";

// 暇つぶしガチャの結果のページの振り分け（docs/specs/T-84-gacha.md「振る舞い 5.」、セキュリティの要件3・5）。
// `/gacha/r/<id>` は、番号が `^[1-9][0-9]{0,4}$` に合い、items.json にある番号のときだけ静的アセットに渡す。
// ほかは gacha/404.html を 404 で返す（SPA の index.html に落とさない）。Cookie は読まない・作らない

export const GACHA_RESULT_PREFIX = "/gacha/r/";

/** `html_handling` の既定で `/gacha/404.html` は `/gacha/404` へリダイレクトされるので、`/gacha/404` で取る */
export const GACHA_NOT_FOUND_PATH = "/gacha/404";

/** ガチャの結果のページの経路か（`/gacha/r` と `/gacha/r/` で始まるもの）。パスはデコードせずに見る */
export const isGachaResultPath = (pathname: string) => pathname === "/gacha/r" || pathname.startsWith(GACHA_RESULT_PREFIX);

export async function fetchGachaResult(request: Request, assets: Fetcher): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname.startsWith(GACHA_RESULT_PREFIX) && isGachaId(url.pathname.slice(GACHA_RESULT_PREFIX.length))) {
    return assets.fetch(request);
  }
  // 条件付きの要求（If-None-Match など）にしない：304 にせず、いつも 404 の本文を返す
  url.pathname = GACHA_NOT_FOUND_PATH;
  url.search = "";
  const page = await assets.fetch(new Request(url, { method: request.method }));
  return new Response(page.body, {
    status: 404,
    headers: { "Content-Type": page.headers.get("Content-Type") ?? "text/html; charset=utf-8" },
  });
}
