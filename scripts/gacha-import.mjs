// 暇つぶしガチャの中身の取り込み（docs/specs/T-84-gacha.md「データ」）。
//   node scripts/gacha-import.mjs packages/shared/src/gacha/items.source.md
// 司令塔から渡る表（Markdown）を読み、packages/shared/src/gacha/items.json を書く。
// 知らない値・列の数の違い・番号の重なりは止める。今の items.json にあって表から消えた番号は、消さずに retired: true にする
// （一度出した番号は変えない・使い回さない。シェアされた URL が開けなくならないように）
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** 表の見出しの並び（v2） */
export const GACHA_TABLE_COLUMNS = ["#", "タイトル", "説明", "時間", "予算", "人数", "場所", "誘い文句", "レア"];

/** 誘い文句がないことを表す表の値 */
const NONE = "―";

const cellsOf = (line) => {
  const t = line.trim();
  if (!t.startsWith("|") || !t.endsWith("|")) return null;
  return t
    .slice(1, -1)
    .split("|")
    .map((c) => c.trim());
};

/** 表示の名前 → 値（GACHA_BUDGET_LABELS などを逆に引く） */
const reverse = (labels) => new Map(Object.entries(labels).map(([value, label]) => [label, value]));

/**
 * 表を読んで中身の配列にする。形が違えば Error を投げる（行の番号つき）。値の検証（文字数など）は gachaItemsSchema で別に行う
 * @param {string} markdown
 * @param {{ budget: Record<string, string>; people: Record<string, string>; place: Record<string, string> }} labels
 */
export function parseGachaTable(markdown, labels) {
  const lines = markdown.split(/\r?\n/);
  const head = lines.findIndex((l) => {
    const cells = cellsOf(l);
    return cells !== null && cells[0] === "#";
  });
  if (head < 0) throw new Error("表の見出し（| # | タイトル | … |）がありません");
  const header = cellsOf(lines[head]);
  if (JSON.stringify(header) !== JSON.stringify(GACHA_TABLE_COLUMNS)) {
    throw new Error(`表の見出しが違います：${header.join(" | ")}（${GACHA_TABLE_COLUMNS.join(" | ")} のはず）`);
  }
  const sep = cellsOf(lines[head + 1] ?? "");
  if (!sep || sep.length !== GACHA_TABLE_COLUMNS.length || !sep.every((c) => /^:?-+:?$/.test(c))) {
    throw new Error(`${head + 2}行め：表の区切りの行がありません`);
  }
  const budgets = reverse(labels.budget);
  const people = reverse(labels.people);
  const places = reverse(labels.place);
  const items = [];
  const seen = new Set();
  for (let i = head + 2; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === "") break;
    const at = `${i + 1}行め`;
    const cells = cellsOf(line);
    if (!cells) break;
    if (cells.length !== GACHA_TABLE_COLUMNS.length) {
      throw new Error(`${at}：列の数が ${cells.length}（${GACHA_TABLE_COLUMNS.length} のはず）`);
    }
    const [idText, title, description, duration, budgetText, peopleText, placeText, inviteText, rareText] = cells;
    if (!/^[1-9][0-9]{0,4}$/.test(idText)) throw new Error(`${at}：番号が正しくありません（${idText}）`);
    const id = Number(idText);
    if (seen.has(id)) throw new Error(`${at}：番号 ${id} が重なっています`);
    seen.add(id);
    const budget = budgets.get(budgetText);
    if (!budget) throw new Error(`${at}：知らない予算（${budgetText}）`);
    const who = people.get(peopleText);
    if (!who) throw new Error(`${at}：知らない人数（${peopleText}）`);
    const place = places.get(placeText);
    if (!place) throw new Error(`${at}：知らない場所（${placeText}）`);
    if (rareText !== "" && rareText !== "★") throw new Error(`${at}：レアの欄は「★」か空（${rareText}）`);
    if (inviteText === "") throw new Error(`${at}：誘い文句が空（ないときは「${NONE}」）`);
    items.push({
      id,
      title,
      description,
      duration,
      budget,
      people: who,
      place,
      invite: inviteText === NONE ? null : inviteText,
      rare: rareText === "★",
    });
  }
  if (items.length === 0) throw new Error("表に行がありません");
  return items.sort((a, b) => a.id - b.id);
}

/**
 * 今の items.json にあって、新しい表にない番号を retired: true で残す。表にある番号は表のとおり（retired を外す）
 * @param {Array<{ id: number }>} previous
 * @param {Array<{ id: number }>} next
 */
export function keepRetired(previous, next) {
  const ids = new Set(next.map((it) => it.id));
  const retired = previous.filter((it) => !ids.has(it.id)).map((it) => ({ ...it, retired: true }));
  return [...next, ...retired].sort((a, b) => a.id - b.id);
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const ITEMS_JSON = join(root, "packages/shared/src/gacha/items.json");

async function main() {
  const source = resolve(process.argv[2] ?? join(root, "packages/shared/src/gacha/items.source.md"));
  // 表示の名前とスキーマは packages/shared の1か所（Node の型の除去で .ts をそのまま読む）
  const { GACHA_LABELS, gachaItemsSchema } = await import(pathToFileURL(join(root, "packages/shared/src/schemas/gacha.ts")).href);
  const parsed = parseGachaTable(readFileSync(source, "utf8"), GACHA_LABELS);
  const previous = existsSync(ITEMS_JSON) ? JSON.parse(readFileSync(ITEMS_JSON, "utf8")) : [];
  const items = keepRetired(previous, parsed);
  const checked = gachaItemsSchema.safeParse(items);
  if (!checked.success) {
    throw new Error(`中身がスキーマに合いません：${JSON.stringify(checked.error.issues.slice(0, 5))}`);
  }
  writeFileSync(ITEMS_JSON, `${JSON.stringify(items, null, 2)}\n`);
  const retired = items.filter((it) => it.retired).length;
  console.log(`${ITEMS_JSON} に ${items.length} 件を書きました（外した結果 ${retired} 件・レア ${items.filter((it) => it.rare).length} 件）`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((e) => {
    console.error(`::error::${e instanceof Error ? e.message : e}`);
    process.exit(1);
  });
}
