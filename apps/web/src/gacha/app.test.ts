import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GACHA_ITEMS, type GachaItem } from "@kokohima/shared/gacha";
import { pageData, renderGachaPage } from "../../gacha/render";
import { startGacha } from "./app";
import type { GachaData } from "./model";
import { createSound, type Sound } from "./sound";

// 暇つぶしガチャの画面（jsdom。docs/specs/T-84-gacha.md「テスト計画」の「画面」「読み上げ」「描画」）。
// ページはビルドと同じ関数（apps/web/gacha/render.ts）で、リポジトリの gacha.html から作る

const template = readFileSync(join(import.meta.dirname, "../../gacha.html"), "utf8");
const ITEMS = [...GACHA_ITEMS];
const byId = (id: number) => ITEMS.find((it) => it.id === id) as GachaItem;
const RARE = ITEMS.find((it) => it.rare) as GachaItem;
const SOLO = ITEMS.find((it) => it.people === "solo" && !it.rare) as GachaItem;
const TOGETHER = ITEMS.find((it) => it.people === "together" && !it.rare) as GachaItem;
/** エラー色・赤を思わせるクラス */
const ERROR_CLASS = /error|danger|alert|warn|red|destructive/i;

let app: { destroy(): void } | null = null;

type Options = {
  path?: string;
  items?: GachaItem[];
  reducedMotion?: boolean;
  random?: (n: number) => number;
  sound?: Sound;
  confetti?: (canvas: HTMLCanvasElement) => () => void;
};

/** ページを読み込んで、画面の JavaScript を動かす（innerHTML を使わず、DOMParser で作った文書と入れ替える） */
function open({ path = "/gacha", items = ITEMS, reducedMotion = false, random = () => 0, sound, confetti }: Options = {}) {
  const parsed = new DOMParser().parseFromString(renderGachaPage(template, { kind: "draw" }, items), "text/html");
  document.replaceChild(document.importNode(parsed.documentElement, true), document.documentElement);
  history.replaceState(null, "", path);
  const data = JSON.parse(document.getElementById("gacha-data")?.textContent ?? "null") as GachaData;
  app = startGacha(document, {
    data,
    sound: sound ?? createSound(() => undefined),
    reducedMotion: () => reducedMotion,
    random,
    confetti: confetti ?? (() => () => undefined),
  });
  return data;
}

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const cardNo = () => $("gacha-card").querySelector(".g-no")?.textContent;
const cardTitle = () => $("gacha-card").querySelector("h2")?.textContent;
const lever = () => $("gacha-pull") as HTMLButtonElement;
const serialized = () => new XMLSerializer().serializeToString(document);
const chip = (label: string, row: number) =>
  [...$("gacha-filters").querySelectorAll<HTMLButtonElement>(".g-frow")[row]?.querySelectorAll("button") ?? []].find((b) => b.textContent === label) as HTMLButtonElement;
const pressed = () => [...$("gacha-filters").querySelectorAll<HTMLButtonElement>("button[aria-pressed=true]")].map((b) => b.textContent);
const classesIn = (el: Element) => [el, ...el.querySelectorAll("*")].flatMap((e) => [...e.classList]);

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  app?.destroy();
  app = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const k of ["share", "clipboard"]) Reflect.deleteProperty(navigator, k);
});

describe("開く", () => {
  it("/gacha を開くと1件出て、URL が /gacha/r/<id> になり、履歴が増えない", () => {
    const before = history.length;
    open({ random: () => 36 });
    expect(location.pathname).toBe("/gacha/r/37");
    expect(history.length).toBe(before);
    expect(cardNo()).toBe("No.37");
    expect(cardTitle()).toBe(byId(37).title);
    // JavaScript があるときだけの操作が見える
    expect(lever().hidden).toBe(false);
    expect($("gacha-filters").hidden).toBe(false);
    expect($("gacha-sound").hidden).toBe(false);
  });

  it("/gacha/r/<id> を開くと、その結果を出す（抽選しない）。絞り込みのクエリは保つ", () => {
    const random = vi.fn(() => 0);
    open({ path: "/gacha/r/12?budget=u500", random });
    expect(cardNo()).toBe("No.12");
    expect(location.pathname + location.search).toBe("/gacha/r/12?budget=u500");
    expect(random).not.toHaveBeenCalled();
    expect(pressed()).toEqual(["500円以内", "指定なし", "指定なし"]);
  });

  it("はじめて開いたときも、結果が出たあとに aria-live で1回だけ読む", () => {
    open({ path: "/gacha/r/37" });
    expect($("gacha-live").textContent).toBe("");
    vi.advanceTimersByTime(300);
    expect($("gacha-live").textContent).toBe(`No.37 ${byId(37).title}`);
    expect($("gacha-live").getAttribute("aria-live")).toBe("polite");
  });

  it("はじめて開いたときのドン（約300ms）の途中の押下は止めない：すぐ押した「引き直す」で次を引く", () => {
    open({ path: "/gacha/r/37", random: () => 0 });
    const before = history.length;
    lever().dispatchEvent(new Event("pointerdown", { bubbles: true }));
    lever().click();
    expect(history.length).toBe(before + 1);
    expect(location.pathname).toBe("/gacha/r/1");
  });

  it("外した結果（retired）は「この結果は終わりました」と、もう一度引くボタン", () => {
    const items = ITEMS.map((it) => (it.id === 5 ? { ...it, retired: true as const } : it));
    open({ path: "/gacha/r/5", items, random: () => 0 });
    expect(cardTitle()).toBe("この結果は終わりました");
    expect(lever().textContent).toBe("もう一度引く");
    expect($("gacha-send").hidden).toBe(true);
    lever().click();
    vi.runAllTimers();
    expect(location.pathname).toBe("/gacha/r/1");
    expect(lever().textContent).toBe("引き直す");
  });
});

describe("引き直す", () => {
  it("別の1件が出て、URL が進む（pushState）。戻ると前の結果", () => {
    open({ path: "/gacha/r/37", random: () => 0 });
    vi.runAllTimers();
    const before = history.length;
    lever().click();
    expect(location.pathname).toBe("/gacha/r/1");
    expect(history.length).toBe(before + 1);
    vi.advanceTimersByTime(1300);
    expect(cardNo()).toBe("No.1");
    // 戻る（jsdom の history.back は popstate を出さないので、URL を戻して popstate を送る）
    history.replaceState(null, "", "/gacha/r/37");
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(cardNo()).toBe("No.37");
  });

  it("2秒以内に次の結果が出る。読み上げは演出のあとに1回で、リールの見出しは aria-hidden", () => {
    open({ path: "/gacha/r/37", random: () => 1 });
    vi.runAllTimers();
    const live = $("gacha-live");
    const changes: string[] = [];
    new MutationObserver(() => changes.push(live.textContent ?? "")).observe(live, { childList: true, characterData: true, subtree: true });
    lever().click();
    vi.advanceTimersByTime(400);
    // 回している途中：リールに見出しが流れ、カードとリールは読み上げない
    expect($("gacha-strip").getAttribute("aria-hidden")).toBe("true");
    expect($("gacha-strip").children.length).toBeGreaterThan(2);
    expect($("gacha-card").getAttribute("aria-hidden")).toBe("true");
    expect($("gacha-roll").getAttribute("aria-hidden")).toBe("true");
    vi.advanceTimersByTime(1600);
    const it = byId(2);
    expect(cardNo()).toBe("No.2");
    expect($("gacha-card").hasAttribute("aria-hidden")).toBe(false);
    expect($("gacha-strip").children).toHaveLength(0);
    return Promise.resolve().then(() => {
      expect(changes).toEqual([`No.2 ${it.title}`]);
      expect(document.activeElement).toBe(document.body);
    });
  });

  it("レアは読み上げに「（レア）」、札「レア」（エラー色のクラスがない）", () => {
    const index = ITEMS.filter((it) => it.id !== 1).findIndex((it) => it.id === RARE.id);
    open({ path: "/gacha/r/1", random: () => index });
    vi.runAllTimers();
    lever().click();
    vi.advanceTimersByTime(2000);
    expect(cardNo()).toBe(`No.${RARE.id}`);
    expect($("gacha-card").querySelector(".g-badge")?.textContent).toBe("レア");
    expect($("gacha-live").textContent).toBe(`No.${RARE.id} ${RARE.title}（レア）`);
    expect(classesIn($("gacha-card")).filter((c) => ERROR_CLASS.test(c))).toEqual([]);
  });
});

describe("スキップ", () => {
  it("演出の途中で画面を押すとすぐ結果。その押下の click は次の引き直しにならない", () => {
    open({ path: "/gacha/r/37", random: () => 0 });
    vi.runAllTimers();
    lever().click();
    vi.advanceTimersByTime(200);
    expect($("gacha-strip").children.length).toBeGreaterThan(0);
    const before = history.length;
    lever().dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(cardNo()).toBe("No.1");
    expect($("gacha-strip").children).toHaveLength(0);
    expect($("gacha-live").textContent).toBe(`No.1 ${byId(1).title}`);
    lever().click();
    expect(history.length).toBe(before);
    expect(location.pathname).toBe("/gacha/r/1");
    // そのあとの押下は、ふつうに引き直す
    vi.advanceTimersByTime(1000);
    lever().click();
    expect(history.length).toBe(before + 1);
  });

  it("「引き直す」をもう一度押す・キーを押すと、すぐ結果（演出の途中で次の抽選は始めない）", () => {
    open({ path: "/gacha/r/37", random: () => 0 });
    vi.runAllTimers();
    lever().click();
    const before = history.length;
    lever().click();
    expect(history.length).toBe(before);
    expect(cardNo()).toBe("No.1");
    lever().click();
    vi.advanceTimersByTime(100);
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect($("gacha-strip").children).toHaveLength(0);
  });

  it("ドンの段でスキップすると、始まった紙吹雪も止める", () => {
    const stop = vi.fn();
    const confetti = vi.fn(() => stop);
    const index = ITEMS.filter((it) => it.id !== 1).findIndex((it) => it.id === RARE.id);
    open({ path: "/gacha/r/1", random: () => index, confetti });
    vi.runAllTimers();
    lever().click();
    vi.advanceTimersByTime(1250);
    expect(confetti).toHaveBeenCalledTimes(1);
    expect(stop).not.toHaveBeenCalled();
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(stop).toHaveBeenCalledTimes(1);
    expect($("gacha-card").classList.contains("is-flash")).toBe(false);
    expect(cardNo()).toBe(`No.${RARE.id}`);
  });

  it("演出の途中は、前の結果の「今暇な友達に送る」とシェアを薄くして操作できなくし、結果が出たら新しい結果で出す", () => {
    open({ path: `/gacha/r/${TOGETHER.id}`, random: () => 0 });
    vi.runAllTimers();
    lever().click();
    vi.advanceTimersByTime(100);
    for (const id of ["gacha-send", "gacha-shares"]) {
      expect($(id).hasAttribute("inert"), id).toBe(true);
      expect($(id).getAttribute("aria-hidden"), id).toBe("true");
      expect($(id).classList.contains("is-waiting"), id).toBe(true);
    }
    vi.advanceTimersByTime(1300);
    const next = byId(Number(location.pathname.split("/").pop()));
    expect($("gacha-shares").hasAttribute("inert")).toBe(false);
    expect($("gacha-shares").hasAttribute("aria-hidden")).toBe(false);
    expect($("gacha-send").hidden).toBe(next.invite === null);
    if (next.invite !== null) {
      expect($("gacha-send").hasAttribute("inert")).toBe(false);
      expect($("gacha-quote").textContent).toBe(next.invite);
    }
  });

  it("音の切り替えを押しても、演出は止まらない", () => {
    open({ path: "/gacha/r/37", random: () => 0 });
    vi.runAllTimers();
    lever().click();
    vi.advanceTimersByTime(100);
    $("gacha-sound").dispatchEvent(new Event("pointerdown", { bubbles: true }));
    $("gacha-sound").click();
    expect($("gacha-strip").children.length).toBeGreaterThan(0);
    expect($("gacha-sound").getAttribute("aria-pressed")).toBe("true");
  });

  it("動きを減らす設定では、すぐ結果（タイマーを待たない）", () => {
    open({ path: "/gacha/r/37", reducedMotion: true, random: () => 0 });
    expect($("gacha-live").textContent).toBe(`No.37 ${byId(37).title}`);
    lever().click();
    expect(cardNo()).toBe("No.1");
    expect($("gacha-strip").children).toHaveLength(0);
    expect($("gacha-live").textContent).toBe(`No.1 ${byId(1).title}`);
  });
});

describe("絞り込み", () => {
  it("変えるとその条件で引き直し、クエリに入れて、引き直しても保つ", () => {
    open({ path: "/gacha/r/37", random: () => 0 });
    vi.runAllTimers();
    chip("屋内", 2).click();
    vi.runAllTimers();
    expect(location.search).toBe("?place=indoor");
    expect(byId(Number(location.pathname.split("/").pop())).place).toBe("indoor");
    lever().click();
    vi.runAllTimers();
    expect(location.search).toBe("?place=indoor");
    expect(pressed()).toEqual(["指定なし", "指定なし", "屋内"]);
  });

  it("当てはまるのが今の結果だけなら、演出も履歴も増やさず、クエリだけ直す", () => {
    const items = ITEMS.map((it) => ({ ...it, place: it.id === 37 ? ("indoor" as const) : ("outdoor" as const) }));
    open({ path: "/gacha/r/37", items, random: () => 0 });
    vi.runAllTimers();
    const before = history.length;
    chip("屋内", 2).click();
    expect(history.length).toBe(before);
    expect(location.pathname + location.search).toBe("/gacha/r/37?place=indoor");
    expect($("gacha-strip").children).toHaveLength(0);
    expect($("gacha-card").hasAttribute("aria-hidden")).toBe(false);
    expect($("gacha-empty").hidden).toBe(true);
    expect(cardNo()).toBe("No.37");
  });

  it("当てはまるものがないときは静かな文と、条件を外すボタン（エラー色のクラスがない）", () => {
    const items = ITEMS.map((it) => ({ ...it, place: "outdoor" as const }));
    open({ path: "/gacha/r/37", items, random: () => 0 });
    vi.runAllTimers();
    chip("屋内", 2).click();
    const empty = $("gacha-empty");
    expect(empty.hidden).toBe(false);
    expect(empty.textContent).toContain("この条件の暇つぶしは、まだありません");
    expect(classesIn(empty).filter((c) => ERROR_CLASS.test(c))).toEqual([]);
    expect(location.search).toBe("?place=indoor");
    expect(cardNo()).toBe("No.37");
    $("gacha-clear").click();
    vi.runAllTimers();
    expect(empty.hidden).toBe(true);
    expect(location.search).toBe("");
    expect(pressed()).toEqual(["指定なし", "指定なし", "指定なし"]);
  });
});

describe("送る・シェア・本体への導線", () => {
  it("送客のリンクは https://kokohima.app/?src=gacha（同じオリジンの /?src=gacha）", () => {
    open();
    const href = $("gacha-home").getAttribute("href") ?? "";
    expect(new URL(href, "https://kokohima.app/gacha/r/1").href).toBe("https://kokohima.app/?src=gacha");
    expect($("gacha-home").textContent).toBe("暇が合う日を見つける");
  });

  it("誘い文句がある結果：「今暇な友達に送る」がカードのすぐ下の最初の操作で、Web Share API に送る文が渡る", () => {
    const share = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "share", { value: share, configurable: true });
    open({ path: `/gacha/r/${TOGETHER.id}` });
    vi.runAllTimers();
    const send = $("gacha-send");
    expect(send.hidden).toBe(false);
    expect(send.querySelector("h2")?.textContent).toBe("今暇な友達に送る");
    expect($("gacha-quote").textContent).toBe(TOGETHER.invite);
    // 台（カードと引き直す）のあと、最初の操作の欄
    const after = [...document.querySelectorAll("main > *")].filter((e) => !(e as HTMLElement).hidden && e.id !== "gacha-live");
    expect(after.map((e) => e.id).slice(0, 2)).toEqual(["gacha-machine", "gacha-send"]);
    expect($("gacha-send-line").hidden).toBe(true);
    ($("gacha-send-share") as HTMLButtonElement).click();
    const text = `${TOGETHER.invite}\n暇つぶしガチャ No.${TOGETHER.id}：${TOGETHER.title}\nhttps://kokohima.app/gacha/r/${TOGETHER.id}?src=friend`;
    expect(share).toHaveBeenCalledWith({ text });
    // 「共有」も出る
    expect($("gacha-share").hidden).toBe(false);
    expect(lever().classList.contains("is-primary")).toBe(false);
  });

  it("Web Share API がなければ「LINEで送る」（line.me の共有の URL）", () => {
    open({ path: `/gacha/r/${TOGETHER.id}` });
    vi.runAllTimers();
    const line = $("gacha-send-line") as HTMLAnchorElement;
    expect(line.hidden).toBe(false);
    expect($("gacha-send-share").hidden).toBe(true);
    const text = `${TOGETHER.invite}\n暇つぶしガチャ No.${TOGETHER.id}：${TOGETHER.title}\nhttps://kokohima.app/gacha/r/${TOGETHER.id}?src=friend`;
    expect(line.getAttribute("href")).toBe(`https://line.me/R/share?text=${encodeURIComponent(text)}`);
    expect(line.rel).toContain("noopener");
    expect($("gacha-share").hidden).toBe(true);
  });

  it("「誘い文句をコピー」でクリップボードに同じ文、「リンクをコピー」で結果の URL。できたら「コピーしました」", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    open({ path: `/gacha/r/${TOGETHER.id}` });
    vi.runAllTimers();
    $("gacha-copy-invite").click();
    await vi.waitFor(() => expect($("gacha-toast").textContent).toBe("コピーしました"));
    expect(writeText).toHaveBeenCalledWith(`${TOGETHER.invite}\n暇つぶしガチャ No.${TOGETHER.id}：${TOGETHER.title}\nhttps://kokohima.app/gacha/r/${TOGETHER.id}?src=friend`);
    $("gacha-copy-link").click();
    await vi.waitFor(() => expect(writeText).toHaveBeenLastCalledWith(`https://kokohima.app/gacha/r/${TOGETHER.id}`));
  });

  it("誘い文句がない結果（1人で）では送る欄が出ず、「引き直す」が主のボタン", () => {
    open({ path: `/gacha/r/${SOLO.id}` });
    vi.runAllTimers();
    expect($("gacha-send").hidden).toBe(true);
    expect(lever().classList.contains("is-primary")).toBe(true);
  });

  it("X でシェア：文と URL を encodeURIComponent で。レアは「（レア）」", () => {
    open({ path: `/gacha/r/${RARE.id}` });
    vi.runAllTimers();
    const href = ($("gacha-x") as HTMLAnchorElement).getAttribute("href") ?? "";
    const u = new URL(href);
    expect(u.origin + u.pathname).toBe("https://x.com/intent/post");
    expect(u.searchParams.get("text")).toBe(`今日の暇つぶし No.${RARE.id}：${RARE.title}（レア） #暇つぶしガチャ`);
    expect(u.searchParams.get("url")).toBe(`https://kokohima.app/gacha/r/${RARE.id}`);
  });
});

describe("端末に置かない・外に出さない", () => {
  it("ストレージ・Cookie に書かず、fetch を呼ばない。音の設定も覚えない", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const getItem = vi.spyOn(Storage.prototype, "getItem");
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.reject(new Error("no")));
    const cookie = document.cookie;
    open({ random: () => 3 });
    vi.runAllTimers();
    $("gacha-sound").click();
    chip("無料", 0).click();
    vi.runAllTimers();
    lever().click();
    vi.runAllTimers();
    expect(setItem).not.toHaveBeenCalled();
    expect(getItem).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(document.cookie).toBe(cookie);
    // 開き直すと音は切
    app?.destroy();
    open();
    expect($("gacha-sound").getAttribute("aria-pressed")).toBe("false");
    expect($("gacha-sound").textContent).toBe("音：切");
  });

  it("音のボタンの名前は「音」のまま。状態は aria-pressed で伝え、見た目の「入／切」は読ませない", () => {
    open();
    const button = $("gacha-sound");
    const state = $("gacha-sound-state");
    const name = () => [...button.childNodes].filter((n) => !(n instanceof Element && n.getAttribute("aria-hidden") === "true")).map((n) => n.textContent).join("");
    expect(name()).toBe("音");
    expect(state.getAttribute("aria-hidden")).toBe("true");
    button.click();
    expect(name()).toBe("音");
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(state.textContent).toBe("：入");
    button.click();
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(state.textContent).toBe("：切");
  });

  it("音：入にするまで AudioContext を作らない", () => {
    const ctor = vi.fn(() => undefined);
    open({ sound: createSound(ctor) });
    vi.runAllTimers();
    lever().click();
    vi.runAllTimers();
    expect(ctor).not.toHaveBeenCalled();
    $("gacha-sound").click();
    expect(ctor).toHaveBeenCalledTimes(1);
  });
});

describe("描画（セキュリティの要件3）", () => {
  it.each(["0", "-1", "1.5", "abc", "<script>", "999999", "%3Cimg%3E", "101"])(
    "結果の番号に %s を入れても結果を出さず（新しく引く）、その文字が DOM に入らない",
    (bad) => {
      open({ path: `/gacha/r/${bad}`, random: () => 4 });
      expect(location.pathname).toBe("/gacha/r/5");
      expect(cardNo()).toBe("No.5");
      const body = document.body.textContent ?? "";
      if (!["0", "1.5", "-1"].includes(bad)) expect(body).not.toContain(bad);
      expect(serialized()).not.toContain("<script>");
      expect(serialized()).not.toContain("%3Cimg");
      expect(document.querySelector("img")).toBeNull();
    },
  );

  it("絞り込みのクエリに知らない値・<script> を入れても「指定なし」で、その文字が DOM に入らない", () => {
    open({ path: "/gacha?budget=%3Cscript%3Ealert(1)%3C%2Fscript%3E&people=pair&place=%3Cimg%20src%3Dx%3E", random: () => 0 });
    expect(pressed()).toEqual(["指定なし", "指定なし", "指定なし"]);
    expect(location.search).toBe("");
    const text = serialized();
    for (const s of ["alert(1)", "pair", "<img", "src=x", "<script>"]) expect(text).not.toContain(s);
  });

  it("データの文に <b> などがあっても、HTML として解釈されず文字のまま出る", () => {
    const evil = { ...(ITEMS[0] as GachaItem), title: "<b>太字</b><img src=x onerror=alert(1)>", description: "<i>説明</i>", people: "together" as const, invite: "<u>誘う</u>" };
    open({ path: "/gacha/r/1", items: [evil, ...ITEMS.slice(1)] });
    vi.runAllTimers();
    expect(cardTitle()).toBe(evil.title);
    expect($("gacha-card").querySelector("b, img, i")).toBeNull();
    expect($("gacha-quote").textContent).toBe("<u>誘う</u>");
    expect(document.querySelector("u, img")).toBeNull();
    expect($("gacha-live").textContent).toBe(`No.1 ${evil.title}`);
  });

  it("埋め込んだデータは pageData の形", () => {
    const data = open();
    expect(data).toEqual(JSON.parse(JSON.stringify(pageData(ITEMS))));
  });
});
