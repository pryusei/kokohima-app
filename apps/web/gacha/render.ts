// 暇つぶしガチャの静的な HTML を作る（docs/specs/T-84-gacha.md「振る舞い 3.」、docs/specs/T-86-gacha-spin.md 決めたこと1・7）。ビルドの Vite のプラグイン（vitePlugin.ts）から呼ぶ。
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
  lead: "<!--gacha:lead-->",
  card: "<!--gacha:card-->",
  own: "<!--gacha:own-->",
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
    // og:url と同じ URL を canonical に（docs/specs/T-87-seo-basics.md 決めたこと5）
    `<link rel="canonical" href="${escapeHtml(h.url)}" />`,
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

/** 外した結果のカード（「この結果は終わりました」。もう一度引くのは、カードの下の「自分もガチャを回す」） */
export function renderRetiredCard(id: number): string {
  return (
    `<article class="g-card is-retired" id="gacha-card">` +
    `<div class="g-top"><p class="g-no"><span class="g-no-label">No.</span>${id}</p></div>` +
    `<h2 class="g-h">この結果は終わりました</h2>` +
    `<p class="g-d">もう一度引いて、ほかの暇つぶしを見つけてください。</p>` +
    `</article>`
  );
}

/** はじめの画面（/gacha）のカードの場所：結果を出さず、カプセルの絵だけ（T-86 決めたこと1） */
const IDLE_CARD =
  `<article class="g-card is-idle" id="gacha-card">` +
  `<div class="g-capsule" aria-hidden="true"></div>` +
  `<p class="g-idle">何が出るかな</p>` +
  `</article>`;

/** はじめの画面の見出しの下の説明 */
const IDLE_LEAD = `<p class="g-lead">条件を選んで回すと、今日の暇つぶしが1つ出ます。</p>`;
/** 直接開いた結果のページの、カードの上の小さな文（T-86 決めたこと7） */
const RESULT_LEAD = `<p class="g-lead">暇つぶしガチャでこれが出ました</p>`;
/** 直接開いた結果のページの主のボタン（/gacha へ。自動では回さない。JavaScript がなくても使える） */
const OWN_LINK = `<p class="g-own"><a class="g-lever is-primary" id="gacha-own" href="/gacha">自分もガチャを回す</a></p>`;

export const GACHA_DESCRIPTION = "条件を選んで回すと、今日の暇つぶしが1つ出るガチャ。予算・人数・屋内／屋外で絞れます。";

export type GachaPage = { kind: "draw" } | { kind: "result"; item: GachaItem };

/**
 * ひな形（ビルドした gacha.html）から1ページを作る。差し込み口がなければ Error（ひな形とプラグインの食い違いに気づくため）
 * @param template ビルドした dist/gacha.html の中身（vite がスクリプトと CSS の URL を書き換えたもの）
 */
export function renderGachaPage(template: string, page: GachaPage, items: GachaItem[]): string {
  for (const slot of Object.values(SLOT)) {
    if (template.split(slot).length !== 2) throw new Error(`gacha.html に差し込み口 ${slot} がちょうど1つありません`);
  }
  let head: string;
  let lead: string;
  let card: string;
  let own: string;
  if (page.kind === "result") {
    const it = page.item;
    own = OWN_LINK;
    if (it.retired) {
      head = renderHead({
        title: `No.${it.id}（終わりました） | 暇つぶしガチャ`,
        description: "この結果は終わりました。もう一度引いて、ほかの暇つぶしを見つけてください。",
        image: ogImageUrl("default"),
        url: `${GACHA_ORIGIN}${resultPath(it.id)}`,
      });
      lead = "";
      card = renderRetiredCard(it.id);
    } else {
      head = renderHead({
        title: `No.${it.id} ${it.title} | 暇つぶしガチャ`,
        description: it.description,
        image: ogImageUrl(it.id),
        url: `${GACHA_ORIGIN}${resultPath(it.id)}`,
      });
      lead = RESULT_LEAD;
      card = renderCard(it);
    }
  } else {
    head = renderHead({ title: "暇つぶしガチャ | ここ暇", description: GACHA_DESCRIPTION, image: ogImageUrl("default"), url: `${GACHA_ORIGIN}/gacha` });
    lead = IDLE_LEAD;
    card = IDLE_CARD;
    own = "";
  }
  const data = `<script type="application/json" id="gacha-data">${jsonForScript(pageData(items))}</script>`;
  // 置き換えの文字列の $ を特別に扱わせない（関数で返す）
  return template
    .replace(SLOT.head, () => head)
    .replace(SLOT.lead, () => lead)
    .replace(SLOT.card, () => card)
    .replace(SLOT.own, () => own)
    .replace(SLOT.data, () => data);
}
