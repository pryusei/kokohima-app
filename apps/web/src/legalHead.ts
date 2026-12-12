// プライバシー ポリシーと利用規約の静的HTMLが head に足す canonical・meta description の目印
// （docs/specs/T-122-legal-static-pages.md 決めたこと8）。値はそのページのパス（/privacy・/terms）。
// SPA の画面切り替えでほかの経路に移ったら取り除き、前のページの canonical・説明文を残さない

export const LEGAL_HEAD_ATTR = "data-legal-head";

/** head にある静的HTML由来の要素のうち、今の経路のものでないものを取り除く */
export function dropStaleLegalHead(pathname: string, head: HTMLHeadElement = document.head): void {
  for (const el of Array.from(head.querySelectorAll(`[${LEGAL_HEAD_ATTR}]`))) {
    if (el.getAttribute(LEGAL_HEAD_ATTR) !== pathname) el.remove();
  }
}
