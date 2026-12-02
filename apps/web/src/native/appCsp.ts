// iOS のアプリ用のビルドの index.html に入れる CSP（docs/specs/T-72-ios-app.md「2.」）。
// 同梱したファイルには Worker のヘッダーが付かないので、Worker の画面の CSP（PAGE_CSP）から作る。
// 違いは、API と画像を公開のオリジンから読むことと、meta では効かない frame-ancestors を入れないことだけ

export function appCsp(pageCsp: string, apiOrigin: string): string {
  return pageCsp
    .split(";")
    .map((d) => d.trim())
    .filter((d) => d !== "" && !d.startsWith("frame-ancestors"))
    .map((d) => (d.startsWith("connect-src ") || d.startsWith("img-src ") ? `${d} ${apiOrigin}` : d))
    .join("; ");
}
