// 管理画面の入口の設定（docs/specs/T-118-admin-dashboard.md 決めたこと2・3）。純粋な関数だけ。
// Cloudflare Access が付ける JWT の確かめ方（発行者・宛先）と、見てよいメールアドレスの一覧を、Worker の設定の値から作る。
// 値がそろわない・形が合わないときは null（管理画面を開かない＝ないページと同じ 404 にする）

/** Access のチームのドメイン（`<チーム名>.cloudflareaccess.com`）。ほかのホストの鍵を取りに行かないよう、形を決める */
const TEAM_DOMAIN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/;
/** Access のアプリの宛先（AUD タグ。16進の文字列） */
const AUD = /^[0-9a-f]{32,128}$/;

export type AdminAccessConfig = {
  /** JWT の発行者（`https://<チーム名>.cloudflareaccess.com`） */
  issuer: string;
  /** 署名の公開鍵の一覧（JWKS）の URL */
  certsUrl: string;
  /** JWT の宛先（Access のアプリの AUD タグ） */
  audience: string;
  /** 見てよいメールアドレス（小文字） */
  emails: ReadonlySet<string>;
};

/** カンマ区切りのメールアドレスを、小文字の集合にする。`@` のないもの・空は捨てる */
export function parseAdminEmails(value: string | undefined): Set<string> {
  const out = new Set<string>();
  for (const part of (value ?? "").split(",")) {
    const email = part.trim().toLowerCase();
    if (/^[^\s@]+@[^\s@]+$/.test(email)) out.add(email);
  }
  return out;
}

/** 3つの設定の値から、確かめ方を作る。どれかが欠けている・形が合わないなら null */
export function adminAccessConfig(values: {
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  ADMIN_EMAILS?: string;
}): AdminAccessConfig | null {
  const team = (values.ACCESS_TEAM_DOMAIN ?? "").trim().toLowerCase();
  const audience = (values.ACCESS_AUD ?? "").trim().toLowerCase();
  const emails = parseAdminEmails(values.ADMIN_EMAILS);
  if (!TEAM_DOMAIN.test(team) || !AUD.test(audience) || emails.size === 0) return null;
  return { issuer: `https://${team}`, certsUrl: `https://${team}/cdn-cgi/access/certs`, audience, emails };
}

/** JWT の中のメールアドレスが、見てよい一覧にあるか（大文字小文字は区別しない） */
export const isAllowedEmail = (config: AdminAccessConfig, email: unknown) =>
  typeof email === "string" && config.emails.has(email.trim().toLowerCase());

/** 管理画面のパス。Access のアプリも同じパス（`kokohima.app/admin`。その下も含む）を守る */
export const ADMIN_PATH = "/admin";

/** 管理画面として扱うパス（`/admin` と `/admin/`）。ほかの `/admin/...` は今までどおり 404 */
export const isAdminPath = (pathname: string) => pathname === ADMIN_PATH || pathname === `${ADMIN_PATH}/`;
