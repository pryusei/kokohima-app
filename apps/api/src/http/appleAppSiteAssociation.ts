import { API_CSP, COMMON_HEADERS } from "./securityHeaders";

// iOS のアプリの Universal Links のための apple-app-site-association（docs/specs/T-72-ios-app.md「API」）。
// Apple が決めたパスで Apple の CDN が取りに来るので、/api/v1/ の外に置き、D1 は読まない

export const APPLE_APP_SITE_ASSOCIATION_PATH = "/.well-known/apple-app-site-association";

/** iOS のアプリの Bundle ID（T-72 決めたこと6） */
export const IOS_BUNDLE_ID = "app.kokohima";

/** Apple の Team ID の形（英大文字と数字の10文字）。空や E2E の `e2e-unused` は当てはまらない */
const TEAM_ID = /^[A-Z0-9]{10}$/;

/**
 * アプリで開く経路（T-72 決めたこと11）。上から順に当てはめ、最初に当たったもので決まる。
 * `/auth/` を外すのは、OAuth のコールバックを今までどおりブラウザで受けるため
 */
export const APP_LINK_COMPONENTS = [
  { "/": "/api/*", exclude: true },
  { "/": "/auth/*", exclude: true },
  { "/": "/landing*", exclude: true },
  // 暇つぶしガチャはアプリに入れない（ブラウザで開く。docs/specs/T-84-gacha.md「振る舞い 5.」）
  { "/": "/gacha", exclude: true },
  { "/": "/gacha/*", exclude: true },
  { "/": "/privacy", exclude: true },
  { "/": "/terms", exclude: true },
  { "/": "/.well-known/*", exclude: true },
  { "/": "*" },
] as const;

export function appleAppSiteAssociationBody(teamId: string) {
  return { applinks: { details: [{ appIDs: [`${teamId}.${IOS_BUNDLE_ID}`], components: APP_LINK_COMPONENTS }] } };
}

function withHeaders(res: Response): Response {
  for (const [k, v] of Object.entries(COMMON_HEADERS)) res.headers.set(k, v);
  res.headers.set("Content-Security-Policy", API_CSP);
  return res;
}

/** GET・HEAD は Team ID があれば JSON、なければ本文のない404。ほかのメソッドは本文のない405。リダイレクトしない */
export function appleAppSiteAssociation(method: string, teamId: string | undefined): Response {
  if (method !== "GET" && method !== "HEAD") {
    return withHeaders(new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } }));
  }
  if (!teamId || !TEAM_ID.test(teamId)) return withHeaders(new Response(null, { status: 404 }));
  const body = method === "HEAD" ? null : JSON.stringify(appleAppSiteAssociationBody(teamId));
  return withHeaders(
    new Response(body, {
      status: 200,
      headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=3600" },
    }),
  );
}
