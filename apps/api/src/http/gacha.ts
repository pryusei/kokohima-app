import { isGachaId } from "@kokohima/shared/gacha";

// 暇つぶしガチャの結果のページの振り分け（docs/specs/T-84-gacha.md「振る舞い 5.」、docs/specs/T-86-gacha-spin.md 決めたこと8、セキュリティの要件3・5）。
// `/gacha/r/<id>` は、番号が `^[1-9][0-9]{0,4}$` に合い、items.json にある番号のときだけ静的アセットに渡す。
// ほかは `/gacha` へ 302 で移す（SPA の index.html に落とさない。Location は固定で、要求の値を入れない）。Cookie は読まない・作らない
// （来た元の Cookie は worker.ts が 200 の応答にだけ置く。docs/specs/T-125-signup-src-fix.md 決めたこと3）

export const GACHA_RESULT_PREFIX = "/gacha/r/";

/** ない番号の移り先（はじめの画面） */
export const GACHA_TOP_PATH = "/gacha";

/** ガチャの結果のページの経路か（`/gacha/r` と `/gacha/r/` で始まるもの）。パスはデコードせずに見る */
export const isGachaResultPath = (pathname: string) => pathname === "/gacha/r" || pathname.startsWith(GACHA_RESULT_PREFIX);

export async function fetchGachaResult(request: Request, assets: Fetcher): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname.startsWith(GACHA_RESULT_PREFIX) && isGachaId(url.pathname.slice(GACHA_RESULT_PREFIX.length))) {
    return assets.fetch(request);
  }
  return new Response(null, { status: 302, headers: { Location: GACHA_TOP_PATH } });
}
