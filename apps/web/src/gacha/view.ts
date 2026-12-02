import type { GachaData, GachaItem } from "./model";

// 結果のカードの描画（docs/specs/T-84-gacha.md「振る舞い 1.」の2、セキュリティの要件3）。
// textContent と要素の組み立てだけで描く（HTML の文字列から要素を作る API は ESLint で止めている）。形はビルドの HTML（apps/web/gacha/render.ts）と同じ

type Child = Node | string;

export function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className: string | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const e = doc.createElement(tag);
  if (className) e.className = className;
  for (const c of children) e.append(typeof c === "string" ? doc.createTextNode(c) : c);
  return e;
}

/** 番号「No.37」（「No.」は小さく。読み上げは「No.37」） */
const number = (doc: Document, id: number) => el(doc, "p", "g-no", el(doc, "span", "g-no-label", "No."), String(id));

export const tagsOf = (it: GachaItem, labels: GachaData["labels"]) => [
  it.duration,
  labels.budget[it.budget],
  labels.people[it.people],
  labels.place[it.place],
];

/** 結果のカードの中身を作り直す */
export function renderCard(card: HTMLElement, it: GachaItem, labels: GachaData["labels"]): void {
  const doc = card.ownerDocument;
  card.className = it.rare ? "g-card is-rare" : "g-card";
  const top = el(doc, "div", "g-top", number(doc, it.id));
  if (it.rare) top.append(el(doc, "span", "g-badge", "レア"));
  card.replaceChildren(
    top,
    el(doc, "h2", "g-h", it.title),
    el(doc, "p", "g-d", it.description),
    el(doc, "ul", "g-tags", ...tagsOf(it, labels).map((t) => el(doc, "li", null, t))),
  );
}

/** 外した結果のカード（もう一度引くのは、カードの下の「自分もガチャを回す」） */
export function renderRetiredCard(card: HTMLElement, id: number): void {
  const doc = card.ownerDocument;
  card.className = "g-card is-retired";
  card.replaceChildren(
    el(doc, "div", "g-top", number(doc, id)),
    el(doc, "h2", "g-h", "この結果は終わりました"),
    el(doc, "p", "g-d", "もう一度引いて、ほかの暇つぶしを見つけてください。"),
  );
}

/** リールに流す1枚（見出しだけ。読み上げない） */
export const reelItem = (doc: Document, it: GachaItem) => el(doc, "div", "g-mini", el(doc, "span", null, it.title));
