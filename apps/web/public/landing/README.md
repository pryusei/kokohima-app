# 紹介のページの画像

紹介のページ（`apps/web/landing.html`）の「実際の画面」の画像です（docs/specs/T-78-landing-real-screens.md「3.」）。

- `minna.webp`：「みんな」の画面（390×756 を2倍で撮ったもの）
- `week.webp`：「ここ暇」の週の帯（390×490 を2倍で撮ったもの）

E2E の環境の見本の利用者（ゆう・あや・けんた・みお）で、暗い表示で撮っています（Issue #353）。本番の利用者のデータは入っていません。
画面の見た目が大きく変わったら、`pnpm exec playwright test -c scripts/landing-screens.config.ts` で撮り直します（E2E と同じく API と画面を起動します。CI では回しません）。

- `og.jpg`：リンクを貼ったときの絵（OGP の `og:image`。docs/specs/T-87-seo-basics.md 決めたこと5）。本番と同じ形（`pnpm --filter api dev:assets`）で、ログインしていない `/` の最初の1画面を 1200×630・JPEG（品質 85）で撮ったもの。最初の1画面の見た目が大きく変わったら撮り直します。
- `invite-og.jpg`：リンクの受け口（`/invite`・`/group`・`/ring`・`/kokodou`）を貼ったときの絵（docs/specs/T-94-invite-share-preview.md 決めたこと2）。画面を撮ったものではなく、絵のページ（`scripts/invite-og-page.ts`）を `pnpm exec playwright test -c scripts/invite-og.config.ts` で 1200×630・JPEG（品質 85）に撮ったもの。人の名前・本物のデータは入っていません。
