// SPA（apps/web の index.html）の経路の表（docs/specs/T-87-seo-basics.md 決めたこと3）。
// Worker はこの表にあるパスだけ index.html を返し、表にも静的なファイルにもないパスは 404 にする（ソフト404をやめる）。
// 画面の振り分け（apps/web/src/App.tsx）を変えたら、ここも同じにする（apps/web/src/spaRoutes.test.ts で突き合わせる）。
// ID のある経路は形だけで決め、存在を確かめない（ログインの有無・データの有無で応答を変えない）

/** そのままの経路（`/` は Worker がログインの Cookie で紹介のページと分ける。T-44） */
export const SPA_EXACT_PATHS = [
  "/",
  "/availability",
  "/invites",
  "/friends",
  "/login",
  "/auth/complete",
  "/invite",
  "/kokodou",
  "/ring",
  // グループのリンクの受け口（画面の言葉に合わせて /group。前に作った /ring も開く。docs/specs/T-68-ring-group.md 決めたこと2）
  "/group",
  "/privacy",
  "/terms",
  "/welcome",
  // 名前を決めた直後の最初の一歩（docs/specs/T-93-first-step.md）
  "/start",
  "/notifications",
  "/settings",
  "/invites/new",
  "/broadcasts/new",
] as const;

/** ID などの1つの区切りを持つ経路。`/settings/<1つ>` は、知らなければ画面が設定のトップに移す（T-81） */
export const SPA_PATH_PATTERNS: readonly RegExp[] = [
  /^\/invites\/[^/]+$/,
  /^\/broadcasts\/[^/]+$/,
  /^\/meetups\/[^/]+$/,
  /^\/friends\/[^/]+$/,
  /^\/rings\/[^/]+$/,
  /^\/settings\/[^/]+$/,
];

/** SPA の経路か（パスはデコードせずに見る） */
export function isSpaPath(pathname: string): boolean {
  return (SPA_EXACT_PATHS as readonly string[]).includes(pathname) || SPA_PATH_PATTERNS.some((re) => re.test(pathname));
}
