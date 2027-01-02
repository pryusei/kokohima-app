# T-122 仕様書：プライバシー ポリシーと利用規約を静的HTMLで出す

- 状態：下書き
- タスク票：docs/tasks/REGISTRY.md の T-122
- Issue：#426
- 関係する仕様書：T-19-privacy-terms.md（本文）、T-44-landing.md（静的ページの配信）、T-87-seo-basics.md（SPAの経路の表・404）

## 概要

`/privacy` と `/terms` を、JavaScriptなしのHTML取得でも本文が読める静的ページにする。表示・文言・URLは現行どおり変えない。

きっかけはGoogle OAuth同意画面の確認で、プライバシーポリシーが「十分なコンテンツがありません」と判定されたこと（2026-12-12）。実測では `/privacy`・`/terms` はどちらも1,277バイトのSPAシェル（`<div id="root"></div>`のみ）で、本文はJSレンダリング後にしか出ない。Googleの確認システムはその本文を読めず、空ページと判定している。本文自体は十分にあるため、直すのは中身ではなく配信方式である。

## 決めたこと

1. **本文の原文は今のコンポーネントのまま**（`apps/web/src/pages/PrivacyPage.tsx` / `TermsPage.tsx`、`legal.ts`、`@kokohima/shared` のRETENTION）。静的HTMLはビルド時に原文コンポーネントからプリレンダリングして作り、文言を複製して二重管理にしない。
2. **生成物は `dist/privacy.html` / `dist/terms.html`**。中身は、ビルド済みの `index.html` の `#root` の中にプリレンダリングした本文を入れたもの。JSが動く環境では今までどおりSPAが描画し直す（表示は現行どおり）。JSなし・クローラではHTML内の本文がそのまま読める。
3. **プリレンダリングはViteのSSRビルドで行う**（`vite build --ssr legal/prerender.tsx` で入口を作り、Nodeで実行して `dist/` に書き出す）。Vite設定（vite.config.ts）から原文コンポーネントを直接importする方式は使わない。`@kokohima/shared` のexportsがTypeScriptソースを指しており、設定のバンドルでは外部化されてNodeが読めないため（実測済み）。
4. **title・meta description・canonicalを静的HTMLに入れる**。titleは画面の題と同じ「プライバシー ポリシー｜ここ暇」「利用規約｜ここ暇」。canonicalは `https://kokohima.app/privacy` / `https://kokohima.app/terms`。
5. **Workerの振り分け**：`/privacy` と `/terms` はSPAの入口（index.html）ではなく、静的アセットの `privacy.html` / `terms.html` をそのまま返す（`html_handling` の既定で `/privacy` で取れる。紹介のページ・ガチャと同じ方式）。アプリ内の遷移（SPAの画面切り替え）は今までどおりで、経路の表（`packages/shared/src/spaRoutes.ts`）は変えない。
6. **iOSのアプリ用のビルド（--mode app）には入れない**。紹介のページ・ガチャ・robots.txtと同じ扱い。アプリ内では今までどおりSPAの画面で出す。
7. **ビルドの検査（check-web-dist）に静的HTMLの検査を足す**。`privacy.html` / `terms.html` があり、制定日の行・title・canonical・本文の目印（プライバシーは「預かる情報」、規約は「第1条」）を含むこと。生成が壊れたままデプロイされるのを止める。
8. **SPAで別の経路に移ったら、静的HTMLが足したcanonical・meta descriptionを取り除く**。静的HTMLが足す2つの要素には、目印としてそのページのパスを付ける（`data-legal-head="/privacy"` など）。SPAは経路が変わるたびに、今の経路のものでない目印付きの要素を head から取り除く（`apps/web/src/legalHead.ts`）。規約からポリシーへ移ったときなどに、前のページのcanonical・説明文が残らないようにする。SPAの中で戻ってきたときに付け直すことはしない（ほかのSPA画面と同じく、canonical・説明文なし）。
9. **プリレンダリングは書き出したら明示的に終える**。原文コンポーネントが読み込むモジュール（`src/auth/refresh.ts` の BroadcastChannel など）が Node のイベントループを生かし続け、ビルドが終わらないため。SSRビルドには public の中身を写さない。

## 振る舞い

- `curl https://kokohima.app/privacy`（JSなし）で、制定日の行・「預かる情報」・Googleから受け取る情報の扱いなど本文全体が読める。`/terms` も同じく第1条から第13条まで読める。
- ブラウザで開いたときの表示・戻るボタンの動き・画面の題は現行どおり。
- ログインの有無で応答を変えない（今までどおり誰でも読める）。
- 保存する情報・外に渡すもの・委託先・Cookie・保存期間は変えない。本文の文言も変えない。

## API・データ

- APIの追加・変更なし。データの追加・変更なし。マイグレーションなし。

## 認可と秘匿

- 公開ページの配信方式だけの変更。ログイン・個人情報には触れない。

## テスト計画

### 単体テスト（実装PRで必須）
- [ ] 静的HTMLの組み立て（`apps/web/legal/render.ts`）：#rootへの本文の差し込み、title・meta description・canonicalの付与、差し込み口がないテンプレートでは止まること
- [ ] Workerの振り分け：`/privacy`・`/terms` は静的アセットをそのまま返し、SPAの入口（`/`）を取りに行かないこと
- [ ] check-web-distの検査（`apps/api/scripts/lib/legal.mjs`）：本文・制定日・canonicalが欠けたHTML、別のページを指すcanonicalを問題として出すこと
- [ ] 静的HTML由来の要素の後始末（`apps/web/src/legalHead.ts`）：同じページでは残し、ほかの経路に移ったら目印付きの要素だけを取り除くこと
- [ ] 既存のlegal系テスト（legal.test.tsx）とspaRoutes.test.tsが通ること

### E2Eテスト
- 対象なし。画面の表示と遷移は現行どおりで、既存のE2Eがそのまま守る。JSなしで本文が読めることは、ビルド成果物の検査（check-web-dist）とデプロイ後のcurlで確かめる。

## スコープ外

- Google Search Consoleの所有権確認と、OAuth同意画面の再提出（オーナーの作業。所有権確認から24時間待って再提出する）
- 本文の文言の見直し（T-19・T-77の範囲）
- ほかのSPA画面の静的化

## 確認事項（合意前に解消する）

- なし

## 変更履歴
| 日付 | 変更内容 | 理由 |
| --- | --- | --- |
| 2026-12-12 | 初版 | Google OAuth確認でプライバシーポリシーがコンテンツ不足と判定されたため（Issue #426） |
| 2026-12-13 | 決めたこと8（SPAで移ったあとのcanonical・説明文の後始末）・9（プリレンダリングの終え方）を追加 | 相互レビューで、SPAで移ったあとに前のページのcanonicalが残ること、ビルドが終わらないことが分かったため |
