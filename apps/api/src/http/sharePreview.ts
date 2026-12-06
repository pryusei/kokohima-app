// リンクの受け口（/invite・/group・/ring・/kokodou）を LINE などに貼ったときのカード（docs/specs/T-94-invite-share-preview.md 決めたこと1〜3）。
// クローラーは JavaScript を動かさないので、Worker が SPA の index.html の <head> に固定の OGP と description を足す。
// 招待の鍵は URL の # の後ろでサーバーに届かないので、中身はいつも同じ（送った人の名前・グループの名前・日時は入れない）。
// 要求のパス・クエリ・ヘッダーは HTML に入れない（反射しない）

/** カードの絵（1200×630 の JPEG。scripts/invite-og.spec.ts で作る） */
export const SHARE_PREVIEW_IMAGE = "https://kokohima.app/landing/invite-og.jpg";

export const SHARE_PREVIEW_DESCRIPTION = "予定は見せずに、暇な時間だけ友達と共有。無料・アプリ不要";

const INVITE_TITLE = "友達から、ここ暇の招待が届いています";

/** 受け口ごとのカードの題。招待リンク・グループのリンクは「招待」、誘いのリンクは「誘い」（invitation-domain の用語） */
export const SHARE_PREVIEW_TITLES: Readonly<Record<string, string>> = {
  "/invite": INVITE_TITLE,
  "/group": INVITE_TITLE,
  "/ring": INVITE_TITLE,
  "/kokodou": "友達から、ここ暇の誘いが届いています",
};

/** カードを足す受け口か（パスはデコードせずに、完全に一致するものだけ） */
export const isSharePreviewPath = (pathname: string) => Object.hasOwn(SHARE_PREVIEW_TITLES, pathname);

const escapeAttr = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

/** <head> の終わりに足す meta の HTML（固定の値だけ） */
export function sharePreviewMeta(title: string): string {
  const tags: [kind: "name" | "property", key: string, value: string][] = [
    ["name", "description", SHARE_PREVIEW_DESCRIPTION],
    ["property", "og:type", "website"],
    ["property", "og:site_name", "ここ暇"],
    ["property", "og:locale", "ja_JP"],
    ["property", "og:title", title],
    ["property", "og:description", SHARE_PREVIEW_DESCRIPTION],
    ["property", "og:image", SHARE_PREVIEW_IMAGE],
    ["property", "og:image:width", "1200"],
    ["property", "og:image:height", "630"],
    ["name", "twitter:card", "summary_large_image"],
  ];
  return tags.map(([kind, key, value]) => `<meta ${kind}="${key}" content="${escapeAttr(value)}" />`).join("");
}

/**
 * 受け口の index.html にカードの meta を足す。HTML の 200 の本文があるときだけ（HEAD・304・ほかの型はそのまま）。
 * 中身が変わるので Content-Length と ETag は外す（index.html の ETag のまま 304 で古いカードを返さない）
 */
export function withSharePreview(pathname: string, res: Response): Response {
  const title = SHARE_PREVIEW_TITLES[pathname];
  if (!title || res.status !== 200 || !res.body || !(res.headers.get("Content-Type") ?? "").startsWith("text/html")) return res;
  const meta = sharePreviewMeta(title);
  const out = new HTMLRewriter()
    .on("head", {
      element(head) {
        head.append(meta, { html: true });
      },
    })
    .transform(res);
  const headers = new Headers(out.headers);
  headers.delete("Content-Length");
  headers.delete("ETag");
  return new Response(out.body, { status: out.status, statusText: out.statusText, headers });
}
