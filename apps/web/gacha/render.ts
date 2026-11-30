// 暇つぶしガチャの静的な HTML を作る（docs/specs/T-84-gacha.md「振る舞い 3.」）。ビルドの Vite のプラグイン（vitePlugin.ts）から呼ぶ。
// ファイルを読み書きしない純粋な関数だけを置き、単体テスト（render.test.ts）で確かめる。
// データの文は固定でも、必ず HTML の文字として逃がしてから入れる（セキュリティの要件3）

import {
  GACHA_BUDGETS,
  GACHA_LABELS,
  GACHA_PEOPLE,
  GACHA_PLACES,
  type GachaItem,
} from "../../../packages/shared/src/gacha/index";

/** 本番のオリジン。OGP の URL とシェアの URL に使う（クローラーと X は絶対 URL を求める） */
export const GACHA_ORIGIN = "https://kokohima.app";

/** ひな形（gacha.html）の差し込み口。ビルドでどれも置き換えるので、出来上がりの HTML にコメントは残らない */
export const SLOT = {
  head: "<!--gacha:head-->",
  card: "<!--gacha:card-->",
  data: "<!--gacha:data-->",
} as const;

/** 画面の JavaScript に渡すデータ（`<script type="application/json" id="gacha-data">`）。画面は Zod を読まないので、表示の名前もここで渡す */
export type GachaPageData = {
  items: GachaItem[];
  budgets: readonly string[];
  people: readonly string[];
  places: readonly string[];
  labels: typeof GACHA_LABELS;
};

export const pageData = (items: GachaItem[]): GachaPageData => ({
  items,
  budgets: GACHA_BUDGETS,
  people: GACHA_PEOPLE,
  places: GACHA_PLACES,
  labels: GACHA_LABELS,
});

/** HTML の文字として逃がす（要素の中身と、引用符で囲んだ属性の値の両方に使える） */
export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
}

/** `<script type="application/json">` に入れる JSON。`</script>` や `<!--` で抜け出せないよう、< > & と行の区切りの文字を \u で書く */
export function jsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

export const resultPath = (id: number) => `/gacha/r/${id}`;
export const ogImageUrl = (id: number | "default") => `${GACHA_ORIGIN}/gacha/og/${id}.jpg`;

type Head = { title: string; description: string; image: string; url: string; noindex?: boolean };

export function renderHead(h: Head): string {
  const meta = (attr: "name" | "property", key: string, content: string) =>
    `<meta ${attr}="${key}" content="${escapeHtml(content)}" />`;
  return [
    `<title>${escapeHtml(h.title)}</title>`,
    meta("name", "description", h.description),
    ...(h.noindex ? [meta("name", "robots", "noindex")] : []),
    meta("property", "og:type", "website"),
    meta("property", "og:site_name", "ここ暇"),
    meta("property", "og:locale", "ja_JP"),
    meta("property", "og:title", h.title),
    meta("property", "og:description", h.description),
    meta("property", "og:image", h.image),
    meta("property", "og:image:width", "1200"),
    meta("property", "og:image:height", "630"),
    meta("property", "og:url", h.url),
    meta("name", "twitter:card", "summary_large_image"),
  ].join("\n    ");
}

/** 結果のカードの小さな札（時間・予算・人数・屋内／屋外）。画面の JavaScript（src/gacha/view.ts）と同じ並び */
export const tagsOf = (it: GachaItem) => [
  it.duration,
  GACHA_LABELS.budget[it.budget],
  GACHA_LABELS.people[it.people],
  GACHA_LABELS.place[it.place],
];

/** 結果のカード。画面の JavaScript（src/gacha/view.ts の renderCard）と同じ形 */
export function renderCard(it: GachaItem): string {
  const badge = it.rare ? `<span class="g-badge">レア</span>` : "";
  const tags = tagsOf(it)
    .map((t) => `<li>${escapeHtml(t)}</li>`)
    .join("");
  return (
    `<article class="g-card${it.rare ? " is-rare" : ""}" id="gacha-card">` +
    `<div class="g-top"><p class="g-no"><span class="g-no-label">No.</span>${it.id}</p>${badge}</div>` +
    `<h2 class="g-h">${escapeHtml(it.title)}</h2>` +
    `<p class="g-d">${escapeHtml(it.description)}</p>` +
    `<ul class="g-tags">${tags}</ul>` +
    `</article>`
  );
}

/** 外した結果のカード（「この結果は終わりました」と、もう一度引くリンク） */
export function renderRetiredCard(id: number): string {
  return (
    `<article class="g-card is-retired" id="gacha-card">` +
    `<div class="g-top"><p class="g-no"><span class="g-no-label">No.</span>${id}</p></div>` +
    `<h2 class="g-h">この結果は終わりました</h2>` +
    `<p class="g-d">もう一度引いて、ほかの暇つぶしを見つけてください。</p>` +
    `<p class="g-card-link"><a class="g-btn g-btn-primary" href="/gacha">もう一度引く</a></p>` +
    `</article>`
  );
}

const DRAWING_CARD = `<article class="g-card is-drawing" id="gacha-card"><p class="g-drawing">引いています</p></article>`;

const NOT_FOUND_CARD =
  `<article class="g-card is-retired" id="gacha-card">` +
  `<h2 class="g-h">この結果はありません</h2>` +
  `<p class="g-d">URL の番号が違うか、まだない結果です。</p>` +
  `<p class="g-card-link"><a class="g-btn g-btn-primary" href="/gacha">ガチャを引く</a></p>` +
  `</article>`;

export const GACHA_DESCRIPTION = "開いたらすぐ、今日の暇つぶしが1件出るガチャ。引き直しと、予算・人数・屋内／屋外の絞り込みができます。";

export type GachaPage = { kind: "draw" } | { kind: "result"; item: GachaItem } | { kind: "notFound" };

/** 画面の JavaScript と、それを読み込むための modulepreload を外す（404 のページは JavaScript なしの静的なページ） */
const stripScripts = (html: string) =>
  html.replace(/<script\b[^>]*>[\s\S]*?<\/script>\s*/gi, "").replace(/<link\b[^>]*rel="modulepreload"[^>]*>\s*/gi, "");

/**
 * ひな形（ビルドした gacha.html）から1ページを作る。差し込み口がなければ Error（ひな形とプラグインの食い違いに気づくため）
 * @param template ビルドした dist/gacha.html の中身（vite がスクリプトと CSS の URL を書き換えたもの）
 */
export function renderGachaPage(template: string, page: GachaPage, items: GachaItem[]): string {
  for (const slot of Object.values(SLOT)) {
    if (template.split(slot).length !== 2) throw new Error(`gacha.html に差し込み口 ${slot} がちょうど1つありません`);
  }
  let head: string;
  let card: string;
  if (page.kind === "result") {
    const it = page.item;
    if (it.retired) {
      head = renderHead({
        title: `No.${it.id}（終わりました） | 暇つぶしガチャ`,
        description: "この結果は終わりました。もう一度引いて、ほかの暇つぶしを見つけてください。",
        image: ogImageUrl("default"),
        url: `${GACHA_ORIGIN}${resultPath(it.id)}`,
      });
      card = renderRetiredCard(it.id);
    } else {
      head = renderHead({
        title: `No.${it.id} ${it.title} | 暇つぶしガチャ`,
        description: it.description,
        image: ogImageUrl(it.id),
        url: `${GACHA_ORIGIN}${resultPath(it.id)}`,
      });
      card = renderCard(it);
    }
  } else if (page.kind === "draw") {
    head = renderHead({ title: "暇つぶしガチャ | ここ暇", description: GACHA_DESCRIPTION, image: ogImageUrl("default"), url: `${GACHA_ORIGIN}/gacha` });
    card = DRAWING_CARD;
  } else {
    head = renderHead({
      title: "この結果はありません | 暇つぶしガチャ",
      description: GACHA_DESCRIPTION,
      image: ogImageUrl("default"),
      url: `${GACHA_ORIGIN}/gacha`,
      noindex: true,
    });
    card = NOT_FOUND_CARD;
  }
  const data = page.kind === "notFound" ? "" : `<script type="application/json" id="gacha-data">${jsonForScript(pageData(items))}</script>`;
  // 置き換えの文字列の $ を特別に扱わせない（関数で返す）
  const out = template
    .replace(SLOT.head, () => head)
    .replace(SLOT.card, () => card)
    .replace(SLOT.data, () => data);
  return page.kind === "notFound" ? stripScripts(out) : out;
}
