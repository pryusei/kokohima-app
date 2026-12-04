import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GACHA_ITEMS, type GachaItem } from "@kokohima/shared/gacha";
import { pageData, renderGachaPage } from "../../gacha/render";
import { RECENT_KEY, startGacha } from "./app";
import { DEX_KEY, dailyPick, jstDay } from "./collection";
import type { GachaData } from "./model";
import { createSound, type Sound } from "./sound";

// 暇つぶしガチャの画面（jsdom。docs/specs/T-84-gacha.md「テスト計画」、docs/specs/T-86-gacha-spin.md「テスト計画」の「画面」）。
// ページはビルドと同じ関数（apps/web/gacha/render.ts）で、リポジトリの gacha.html から作る（/gacha ははじめの画面、/gacha/r/<id> は結果のページ）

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
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
  dexStorage?: Pick<Storage, "getItem" | "setItem"> | null;
  now?: () => number;
};

/** sessionStorage の代わり（中身を見られるように） */
function memoryStorage(init: Record<string, string> = {}) {
  const map = new Map(Object.entries(init));
  return {
    map,
    getItem: vi.fn((k: string) => map.get(k) ?? null),
    setItem: vi.fn((k: string, v: string) => void map.set(k, v)),
  };
}

/** ページを読み込んで、画面の JavaScript を動かす（innerHTML を使わず、DOMParser で作った文書と入れ替える） */
function open({ path = "/gacha", items = ITEMS, reducedMotion = false, random = () => 0, sound, confetti, storage = memoryStorage(), dexStorage = null, now }: Options = {}) {
  // ビルドと同じ：データにある番号の /gacha/r/<id> は結果のページ、ほかははじめの画面（ない番号は本番では Worker が /gacha に移す）
  const m = /^\/gacha\/r\/([1-9][0-9]{0,4})(?:\?|$)/.exec(path);
  const item = m ? items.find((it) => it.id === Number(m[1])) : undefined;
  const page = item ? ({ kind: "result", item } as const) : ({ kind: "draw" } as const);
  const parsed = new DOMParser().parseFromString(renderGachaPage(template, page, items), "text/html");
  document.replaceChild(document.importNode(parsed.documentElement, true), document.documentElement);
  history.replaceState(null, "", path);
  const data = JSON.parse(document.getElementById("gacha-data")?.textContent ?? "null") as GachaData;
  app = startGacha(document, {
    data,
    sound: sound ?? createSound(() => undefined),
    reducedMotion: () => reducedMotion,
    random,
    confetti: confetti ?? (() => () => undefined),
    storage: () => storage,
    dexStorage: () => dexStorage,
    ...(now ? { now } : {}),
  });
  return data;
}

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const cardNo = () => $("gacha-card").querySelector(".g-no")?.textContent;
const cardTitle = () => $("gacha-card").querySelector("h2")?.textContent;
const lever = () => $("gacha-pull") as HTMLButtonElement;
const count = () => $("gacha-count").textContent;
const shownId = () => Number(/\/gacha\/r\/(\d+)$/.exec(location.pathname)?.[1] ?? 0);
/** 回して演出を最後まで進める */
const spin = () => {
  lever().click();
  vi.runAllTimers();
};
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

describe("はじめの画面（/gacha。T-86 決めたこと1・2）", () => {
  it("開いても結果を出さない。URL は /gacha のまま。ボタン「ガチャを回す」と件数、条件の札はすべて「指定なし」", () => {
    const random = vi.fn(() => 0);
    open({ random });
    expect(location.pathname).toBe("/gacha");
    expect(cardNo()).toBeUndefined();
    expect($("gacha-card").classList.contains("is-idle")).toBe(true);
    expect(random).not.toHaveBeenCalled();
    expect(lever().textContent).toBe("ガチャを回す");
    expect(lever().disabled).toBe(false);
    expect(count()).toBe(`条件に合うネタ ${ITEMS.filter((it) => !it.retired).length}件から1つ`);
    expect(pressed()).toEqual(["指定なし", "指定なし", "指定なし"]);
    // 条件は折りたたまずに出し、ボタンは条件の下
    expect($("gacha-more").hidden).toBe(false);
    expect(($("gacha-more") as HTMLDetailsElement).open).toBe(true);
    expect($("gacha-more").classList.contains("is-flat")).toBe(true);
    expect($("gacha-more").compareDocumentPosition($("gacha-pullbox")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect($("gacha-sound").hidden).toBe(false);
    for (const id of ["gacha-send", "gacha-shares"]) expect($(id).hidden, id).toBe(true);
    expect(document.querySelector(".g-lead")?.textContent).toBe("条件を選んで回すと、今日の暇つぶしが1つ出ます。");
    expect(document.getElementById("gacha-own")).toBeNull();
    // 回さない人への出口（送客）
    expect($("gacha-home").getAttribute("href")).toBe("/?src=gacha");
  });

  it("URL のクエリ（絞り込み）は読まない。<script> などを入れても DOM に入らない", () => {
    open({ path: "/gacha?budget=free&people=solo&place=indoor" });
    expect(pressed()).toEqual(["指定なし", "指定なし", "指定なし"]);
    app?.destroy();
    open({ path: "/gacha?budget=%3Cscript%3Ealert(1)%3C%2Fscript%3E&people=pair&place=%3Cimg%20src%3Dx%3E" });
    expect(pressed()).toEqual(["指定なし", "指定なし", "指定なし"]);
    const text = serialized();
    for (const s of ["alert(1)", "pair", "<img", "src=x", "<script>"]) expect(text).not.toContain(s);
  });

  it("件数は条件を変えるとすぐ変わり、変えても引かない", () => {
    open();
    chip("屋内", 2).click();
    const indoor = ITEMS.filter((it) => !it.retired && it.place === "indoor").length;
    expect(count()).toBe(`条件に合うネタ ${indoor}件から1つ`);
    expect(pressed()).toEqual(["指定なし", "指定なし", "屋内"]);
    expect(cardNo()).toBeUndefined();
    expect(location.pathname).toBe("/gacha");
  });

  it("0件ならボタンを押せなくし、静かな文（エラー色のクラスがない）", () => {
    const items = ITEMS.map((it) => ({ ...it, place: "outdoor" as const }));
    open({ items });
    chip("屋内", 2).click();
    expect(lever().disabled).toBe(true);
    expect(count()).toBe("条件に合うネタがありません。条件をゆるめてみてください");
    expect(classesIn($("gacha-pullbox")).filter((c) => ERROR_CLASS.test(c))).toEqual([]);
    lever().click();
    vi.runAllTimers();
    expect(cardNo()).toBeUndefined();
    chip("指定なし", 2).click();
    expect(lever().disabled).toBe(false);
  });
});

describe("回す（T-86 決めたこと3〜6）", () => {
  it("回すと条件に合う結果が出て、URL が /gacha/r/<id>（クエリなし・履歴が増えない）。結果の画面の並びになる", () => {
    open({ random: () => 3 });
    chip("屋内", 2).click();
    chip("1人", 1).click();
    const before = history.length;
    spin();
    const it = byId(shownId());
    expect(it.place).toBe("indoor");
    expect(it.people).toBe("solo");
    expect(cardNo()).toBe(`No.${it.id}`);
    expect(location.search).toBe("");
    expect(history.length).toBe(before);
    expect(lever().textContent).toBe("もう一回引く");
    // 並び：台 → もう一回引く → 送る → シェア → 条件を変える（折りたたみ）
    const order = ["gacha-machine", "gacha-pullbox", "gacha-send", "gacha-shares", "gacha-more", "gacha-home"].map($);
    for (let i = 1; i < order.length; i++) expect((order[i - 1] as Node).compareDocumentPosition(order[i] as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(($("gacha-more") as HTMLDetailsElement).open).toBe(false);
    expect($("gacha-more").classList.contains("is-flat")).toBe(false);
    expect($("gacha-more").querySelector("summary")?.textContent).toBe("条件を変える");
    expect($("gacha-shares").hidden).toBe(false);
  });

  it("どの条件の組み合わせでも、出た結果は条件を満たす", () => {
    for (const [b, p, pl] of [["無料", "誰かと", "屋外"], ["1,000円以内", "1人", "指定なし"], ["500円以内", "指定なし", "屋内"]] as const) {
      for (let r = 0; r < 5; r++) {
        app?.destroy();
        open({ random: (n) => (r * 7) % n });
        chip(b, 0).click();
        chip(p, 1).click();
        chip(pl, 2).click();
        spin();
        const it = byId(shownId());
        const labels = [b, p, pl];
        if (labels[1] !== "指定なし") expect(it.people === "solo" ? "1人" : "誰かと").toBe(labels[1]);
        if (labels[2] !== "指定なし") expect(it.place === "indoor" ? "屋内" : "屋外").toBe(labels[2]);
        const limit = { 無料: 0, "500円以内": 1, "1,000円以内": 2 }[b];
        expect(["free", "u500", "u1000", "u3000"].indexOf(it.budget)).toBeLessThanOrEqual(limit);
      }
    }
  });

  it("1回目の演出は1.2秒以内、2回目（もう一回引く）は0.5秒以内。読み上げは演出のあとに1回、リールは aria-hidden", () => {
    open({ random: () => 1 });
    const live = $("gacha-live");
    lever().click();
    vi.advanceTimersByTime(300);
    expect($("gacha-strip").getAttribute("aria-hidden")).toBe("true");
    expect($("gacha-strip").children.length).toBeGreaterThan(2);
    expect($("gacha-card").getAttribute("aria-hidden")).toBe("true");
    expect(live.textContent).toBe("");
    vi.advanceTimersByTime(900);
    const first = shownId();
    expect(cardNo()).toBe(`No.${first}`);
    expect($("gacha-card").hasAttribute("aria-hidden")).toBe(false);
    expect(live.textContent).toBe(`No.${first} ${byId(first).title}${byId(first).rare ? "（レア）" : ""}`);
    lever().click();
    vi.advanceTimersByTime(100);
    expect($("gacha-strip").children.length).toBeGreaterThan(0);
    vi.advanceTimersByTime(400);
    expect($("gacha-strip").children).toHaveLength(0);
    expect(shownId()).not.toBe(first);
    expect(live.textContent).toContain(`No.${shownId()} `);
    expect(document.activeElement).toBe(document.body);
  });

  it("レアは読み上げに「（レア）」、札「レア」（エラー色のクラスがない）", () => {
    const index = ITEMS.filter((it) => !it.retired).findIndex((it) => it.id === RARE.id);
    open({ random: () => index });
    spin();
    expect(cardNo()).toBe(`No.${RARE.id}`);
    expect($("gacha-card").querySelector(".g-badge")?.textContent).toBe("レア");
    expect($("gacha-live").textContent).toBe(`No.${RARE.id} ${RARE.title}（レア）`);
    expect(classesIn($("gacha-card")).filter((c) => ERROR_CLASS.test(c))).toEqual([]);
  });

  it("キーボードで押したときもフォーカスはボタンに残る（結果の並びに動かしても）", () => {
    open({ random: () => 0 });
    lever().focus();
    expect(document.activeElement).toBe(lever());
    spin();
    expect(cardNo()).toBe("No.1");
    expect(document.activeElement).toBe(lever());
  });

  it("結果の画面の主のボタン：誘い文句がある結果は「今暇な友達に送る」、ない結果（1人で）は「もう一回引く」", () => {
    const active = ITEMS.filter((it) => !it.retired);
    open({ random: () => active.findIndex((it) => it.id === TOGETHER.id) });
    expect(lever().classList.contains("is-primary")).toBe(true);
    spin();
    expect($("gacha-send").hidden).toBe(false);
    expect(lever().classList.contains("is-primary")).toBe(false);
    app?.destroy();
    open({ random: () => active.findIndex((it) => it.id === SOLO.id) });
    spin();
    expect($("gacha-send").hidden).toBe(true);
    expect(lever().classList.contains("is-primary")).toBe(true);
  });

  it("「条件を変える」で札を変えても自動では引かない（件数だけ変わる）", () => {
    open({ random: () => 0 });
    spin();
    const id = shownId();
    chip("屋外", 2).click();
    vi.runAllTimers();
    expect(shownId()).toBe(id);
    expect(cardNo()).toBe(`No.${id}`);
    expect(count()).toBe(`条件に合うネタ ${ITEMS.filter((it) => !it.retired && it.place === "outdoor").length}件から1つ`);
  });
});

describe("直近の5件（T-86 決めたこと4）", () => {
  it("出た番号を新しい順に5件まで sessionStorage に置き、候補が6件以上なら除く", () => {
    const storage = memoryStorage({ [RECENT_KEY]: JSON.stringify([1, 2, 3, 4, 5]) });
    open({ random: () => 0, storage });
    spin();
    expect(shownId()).toBe(6);
    expect(JSON.parse(storage.map.get(RECENT_KEY) ?? "[]")).toEqual([6, 1, 2, 3, 4]);
    spin();
    expect(shownId()).toBe(5);
    expect(JSON.parse(storage.map.get(RECENT_KEY) ?? "[]")).toEqual([5, 6, 1, 2, 3]);
  });

  it("候補が5件以下なら除かない（今の結果だけ除く）", () => {
    const items = ITEMS.map((it) => ({ ...it, place: it.id <= 3 ? ("indoor" as const) : ("outdoor" as const) }));
    const storage = memoryStorage({ [RECENT_KEY]: JSON.stringify([1, 2, 3]) });
    open({ items, random: () => 0, storage });
    chip("屋内", 2).click();
    spin();
    expect(shownId()).toBe(1);
    spin();
    expect(shownId()).toBe(2);
  });

  it("sessionStorage が使えない・壊れていても、止まらずに引ける", () => {
    const broken = { getItem: () => "{oops", setItem: () => undefined };
    open({ random: () => 0, storage: broken });
    spin();
    expect(shownId()).toBe(1);
    app?.destroy();
    const throwing = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceeded");
      },
    };
    open({ random: () => 0, storage: throwing });
    spin();
    expect(shownId()).toBe(1);
    app?.destroy();
    open({ random: () => 0, storage: null });
    spin();
    expect(shownId()).toBe(1);
  });
});

describe("スキップ", () => {
  it("演出の途中で画面を押すとすぐ結果（押した時点で決めた結果と同じ）。その押下の click は次の抽選にならない", () => {
    const random = vi.fn(() => 4);
    open({ random });
    lever().click();
    expect(random).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(200);
    expect($("gacha-strip").children.length).toBeGreaterThan(0);
    lever().dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(cardNo()).toBe("No.5");
    expect(location.pathname).toBe("/gacha/r/5");
    expect($("gacha-strip").children).toHaveLength(0);
    expect($("gacha-live").textContent).toBe(`No.5 ${byId(5).title}`);
    lever().click();
    vi.runAllTimers();
    expect(random).toHaveBeenCalledTimes(1);
    expect(cardNo()).toBe("No.5");
    // そのあとの押下は、ふつうに引く
    vi.advanceTimersByTime(1000);
    lever().click();
    expect(random).toHaveBeenCalledTimes(2);
  });

  it("「もう一回引く」をもう一度押す・キーを押すと、すぐ結果（演出の途中で次の抽選は始めない）", () => {
    const random = vi.fn(() => 0);
    open({ random });
    spin();
    lever().click();
    lever().click();
    expect(random).toHaveBeenCalledTimes(2);
    expect($("gacha-strip").children).toHaveLength(0);
    lever().click();
    vi.advanceTimersByTime(100);
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect($("gacha-strip").children).toHaveLength(0);
  });

  it("ドンの段でスキップすると、始まった紙吹雪も止める", () => {
    const stop = vi.fn();
    const confetti = vi.fn(() => stop);
    const index = ITEMS.filter((it) => !it.retired).findIndex((it) => it.id === RARE.id);
    open({ random: () => index, confetti });
    lever().click();
    vi.advanceTimersByTime(1000);
    expect(confetti).toHaveBeenCalledTimes(1);
    expect(stop).not.toHaveBeenCalled();
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(stop).toHaveBeenCalledTimes(1);
    expect($("gacha-card").classList.contains("is-flash")).toBe(false);
    expect(cardNo()).toBe(`No.${RARE.id}`);
  });

  it("演出の途中は、前の結果の「今暇な友達に送る」とシェアを薄くして操作できなくし、結果が出たら新しい結果で出す", () => {
    const index = ITEMS.filter((it) => !it.retired).findIndex((it) => it.id === TOGETHER.id);
    open({ random: () => index });
    spin();
    lever().click();
    vi.advanceTimersByTime(100);
    for (const id of ["gacha-send", "gacha-shares"]) {
      expect($(id).hasAttribute("inert"), id).toBe(true);
      expect($(id).getAttribute("aria-hidden"), id).toBe("true");
      expect($(id).classList.contains("is-waiting"), id).toBe(true);
    }
    vi.advanceTimersByTime(500);
    const next = byId(shownId());
    expect($("gacha-shares").hasAttribute("inert")).toBe(false);
    expect($("gacha-shares").hasAttribute("aria-hidden")).toBe(false);
    expect($("gacha-send").hidden).toBe(next.invite === null);
  });

  it("音の切り替えを押しても、演出は止まらない", () => {
    open({ random: () => 0 });
    lever().click();
    vi.advanceTimersByTime(100);
    $("gacha-sound").dispatchEvent(new Event("pointerdown", { bubbles: true }));
    $("gacha-sound").click();
    expect($("gacha-strip").children.length).toBeGreaterThan(0);
    expect($("gacha-sound").getAttribute("aria-pressed")).toBe("true");
  });

  it("動きを減らす設定では、すぐ結果（タイマーを待たない）", () => {
    open({ reducedMotion: true, random: () => 0 });
    lever().click();
    expect(cardNo()).toBe("No.1");
    expect($("gacha-strip").children).toHaveLength(0);
    expect($("gacha-live").textContent).toBe(`No.1 ${byId(1).title}`);
    expect(location.pathname).toBe("/gacha/r/1");
  });
});

describe("/gacha/r/<id> を直接開いたとき（T-86 決めたこと7）", () => {
  it("すぐ結果と「暇つぶしガチャでこれが出ました」「自分もガチャを回す」（/gacha）。抽選しない。条件・件数・音は出さない", () => {
    const random = vi.fn(() => 0);
    const storage = memoryStorage();
    open({ path: "/gacha/r/12?src=friend", random, storage });
    expect(cardNo()).toBe("No.12");
    expect(random).not.toHaveBeenCalled();
    expect(document.querySelector(".g-lead")?.textContent).toBe("暇つぶしガチャでこれが出ました");
    const own = $("gacha-own") as HTMLAnchorElement;
    expect(own.textContent).toBe("自分もガチャを回す");
    expect(own.getAttribute("href")).toBe("/gacha");
    for (const id of ["gacha-pullbox", "gacha-more", "gacha-sound"]) expect($(id).hidden, id).toBe(true);
    expect($("gacha-shares").hidden).toBe(false);
    expect(location.pathname + location.search).toBe("/gacha/r/12?src=friend");
    // 直接開いた結果は、直近の記録に入れない
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it("結果が出たあとに aria-live で1回だけ読む（ドンは飾りで約300ms）", () => {
    open({ path: "/gacha/r/37" });
    expect($("gacha-live").textContent).toBe("");
    vi.advanceTimersByTime(300);
    expect($("gacha-live").textContent).toBe(`No.37 ${byId(37).title}`);
    expect($("gacha-live").getAttribute("aria-live")).toBe("polite");
  });

  it("外した結果（retired）は「この結果は終わりました」と「自分もガチャを回す」。上の小さな文は出さない", () => {
    const items = ITEMS.map((it) => (it.id === 5 ? { ...it, retired: true as const } : it));
    open({ path: "/gacha/r/5", items });
    expect(cardTitle()).toBe("この結果は終わりました");
    expect($("gacha-live").textContent).toBe("No.5 この結果は終わりました");
    expect(document.querySelector(".g-lead")).toBeNull();
    expect($("gacha-own").getAttribute("href")).toBe("/gacha");
    expect($("gacha-send").hidden).toBe(true);
    expect($("gacha-shares").hidden).toBe(true);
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
    // 台と「自分もガチャを回す」のあと、最初の操作の欄
    const after = [...document.querySelectorAll("main > *")].filter((e) => !(e as HTMLElement).hidden && e.id !== "gacha-live");
    expect(after.map((e) => e.id || e.className).slice(0, 3)).toEqual(["gacha-machine", "g-own", "gacha-send"]);
    expect($("gacha-send-line").hidden).toBe(true);
    ($("gacha-send-share") as HTMLButtonElement).click();
    const text = `ガチャでこれ出たからやろう！\n${TOGETHER.invite}\n暇つぶしガチャ No.${TOGETHER.id}：${TOGETHER.title}\nhttps://kokohima.app/gacha/r/${TOGETHER.id}?src=friend`;
    expect(share).toHaveBeenCalledWith({ text });
    // 「共有」も出る
    expect($("gacha-share").hidden).toBe(false);
  });

  it("Web Share API がなければ「LINEで送る」（line.me の共有の URL）", () => {
    open({ path: `/gacha/r/${TOGETHER.id}` });
    vi.runAllTimers();
    const line = $("gacha-send-line") as HTMLAnchorElement;
    expect(line.hidden).toBe(false);
    expect($("gacha-send-share").hidden).toBe(true);
    const text = `ガチャでこれ出たからやろう！\n${TOGETHER.invite}\n暇つぶしガチャ No.${TOGETHER.id}：${TOGETHER.title}\nhttps://kokohima.app/gacha/r/${TOGETHER.id}?src=friend`;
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
    expect(writeText).toHaveBeenCalledWith(`ガチャでこれ出たからやろう！\n${TOGETHER.invite}\n暇つぶしガチャ No.${TOGETHER.id}：${TOGETHER.title}\nhttps://kokohima.app/gacha/r/${TOGETHER.id}?src=friend`);
    $("gacha-copy-link").click();
    await vi.waitFor(() => expect(writeText).toHaveBeenLastCalledWith(`https://kokohima.app/gacha/r/${TOGETHER.id}`));
  });

  it("誘い文句がない結果（1人で）では送る欄が出ない", () => {
    open({ path: `/gacha/r/${SOLO.id}` });
    vi.runAllTimers();
    expect($("gacha-send").hidden).toBe(true);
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
  it("localStorage・Cookie に書かず、fetch を呼ばない。sessionStorage には直近の番号だけ。音の設定も覚えない", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const getItem = vi.spyOn(Storage.prototype, "getItem");
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.reject(new Error("no")));
    const cookie = document.cookie;
    const storage = memoryStorage();
    open({ random: () => 3, storage });
    $("gacha-sound").click();
    chip("無料", 0).click();
    spin();
    spin();
    expect(setItem).not.toHaveBeenCalled();
    expect(getItem).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(document.cookie).toBe(cookie);
    expect([...storage.map.keys()]).toEqual([RECENT_KEY]);
    expect(JSON.parse(storage.map.get(RECENT_KEY) ?? "null")).toEqual(expect.arrayContaining([expect.any(Number)]));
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
    spin();
    expect(ctor).not.toHaveBeenCalled();
    $("gacha-sound").click();
    expect(ctor).toHaveBeenCalledTimes(1);
  });
});

describe("描画（セキュリティの要件3）", () => {
  it.each(["0", "-1", "1.5", "abc", "<script>", "999999", "%3Cimg%3E", "201"])(
    "結果の番号に %s を入れても結果を出さず（はじめの画面。URL は /gacha）、その文字が DOM に入らない",
    (bad) => {
      const random = vi.fn(() => 4);
      open({ path: `/gacha/r/${bad}`, random });
      expect(location.pathname).toBe("/gacha");
      expect(cardNo()).toBeUndefined();
      expect(random).not.toHaveBeenCalled();
      const body = document.body.textContent ?? "";
      if (!["0", "1.5", "-1"].includes(bad)) expect(body).not.toContain(bad);
      expect(serialized()).not.toContain("<script>");
      expect(serialized()).not.toContain("%3Cimg");
      expect(document.querySelector("img")).toBeNull();
    },
  );

  it("sessionStorage に入れた値（<script> など）は DOM に入らない", () => {
    const storage = memoryStorage({ [RECENT_KEY]: '["<script>alert(1)</script>", 3]' });
    open({ random: () => 0, storage });
    spin();
    expect(serialized()).not.toContain("alert(1)");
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

// v3（docs/specs/T-90-gacha-v3.md「テスト計画」の「画面」）
describe("v3：図鑑・10連・今日の当たり・排出率・自社広告", () => {
  const NOW = Date.parse("2026-12-04T03:00:00Z");
  const DAILY = dailyPick(ITEMS, jstDay(NOW)) as GachaItem;
  const indexOf = (id: number) => ITEMS.filter((it) => !it.retired).findIndex((it) => it.id === id);
  const notDaily = (n: number) => (ITEMS[0]?.id === DAILY.id ? 1 : 0) % n;

  it("引いた結果は図鑑（kh_gacha_dex）に残り、頭のボタンに進み具合（○/200）が出る", () => {
    const dex = memoryStorage({ [DEX_KEY]: "[5]" });
    open({ random: notDaily, dexStorage: dex, now: () => NOW });
    expect($("gacha-dex-open").hidden).toBe(false);
    expect($("gacha-dex-count").textContent).toBe("1/200");
    spin();
    const id = shownId();
    expect(JSON.parse(dex.map.get(DEX_KEY) ?? "[]")).toEqual([...new Set([5, id])].sort((a, b) => a - b));
    expect($("gacha-dex-count").textContent).toBe(`${id === 5 ? 1 : 2}/200`);
  });

  it("図鑑の画面：進み具合・カテゴリの内訳・全件。未所持は伏せ字とヒントで、見出しの文字は DOM に入らない", () => {
    const owned = ITEMS[0] as GachaItem;
    const locked = ITEMS[1] as GachaItem;
    open({ dexStorage: memoryStorage({ [DEX_KEY]: JSON.stringify([owned.id]) }), now: () => NOW });
    $("gacha-dex-open").click();
    expect($("gacha-dex").hidden).toBe(false);
    expect($("gacha-dex-open").getAttribute("aria-expanded")).toBe("true");
    expect($("gacha-dex-total").textContent).toBe("1/200");
    expect([...$("gacha-dex-cats").children].map((li) => li.textContent)).toEqual(
      expect.arrayContaining([expect.stringMatching(/^レア \d+\/10$/), expect.stringMatching(/^1人 \d+\/70$/), expect.stringMatching(/^誰かと \d+\/130$/)]),
    );
    const cards = [...$("gacha-dexlist").children];
    expect(cards).toHaveLength(200);
    expect(cards[0]?.textContent).toContain(owned.title);
    expect(cards[1]?.classList.contains("is-locked")).toBe(true);
    expect(cards[1]?.textContent).toContain("？？？");
    expect(cards[1]?.textContent).toContain("ヒント：");
    expect($("gacha-dexlist").textContent).not.toContain(locked.title);
    $("gacha-dex-open").click();
    expect($("gacha-dex").hidden).toBe(true);
  });

  it("10連：条件に合う10件が並び、新しいものに NEW。図鑑に足し、台には一番の1件を出す", () => {
    const dex = memoryStorage();
    let n = 0;
    open({ random: (len) => n++ % len, dexStorage: dex, now: () => NOW });
    chip("屋内", 2).click();
    ($("gacha-ten") as HTMLButtonElement).click();
    vi.runAllTimers();
    const cards = [...$("gacha-tenlist").children];
    expect(cards).toHaveLength(10);
    expect($("gacha-tenbox").hidden).toBe(false);
    for (const c of cards) expect(byId(Number(c.querySelector(".g-tenno")?.textContent?.slice(3))).place).toBe("indoor");
    expect(cards.filter((c) => c.querySelector(".g-new")).length).toBeGreaterThan(0);
    // 同じ番号の NEW は1枚だけ
    const newIds = cards.filter((c) => c.querySelector(".g-new")).map((c) => c.querySelector(".g-tenno")?.textContent);
    expect(new Set(newIds).size).toBe(newIds.length);
    expect((JSON.parse(dex.map.get(DEX_KEY) ?? "[]") as number[]).length).toBeGreaterThanOrEqual(1);
    expect(cardNo()).toMatch(/^No\.\d+$/);
    expect(location.pathname).toMatch(/^\/gacha\/r\/\d+$/);
    // 1回引くと10連の一覧は隠れる
    lever().click();
    vi.runAllTimers();
    expect($("gacha-tenbox").hidden).toBe(true);
  });

  it("10連で同じ結果が2回出ても、NEW は最初の1枚だけ", () => {
    open({ random: () => 0, dexStorage: memoryStorage(), now: () => NOW });
    ($("gacha-ten") as HTMLButtonElement).click();
    vi.runAllTimers();
    const cards = [...$("gacha-tenlist").children];
    expect(cards).toHaveLength(10);
    expect(cards.filter((c) => c.querySelector(".g-new"))).toHaveLength(1);
    expect($("gacha-dex-count").textContent).toBe("1/200");
  });

  it("排出率をボタンの下に出す（条件で絞った中の件数の割合）", () => {
    open({ now: () => NOW });
    expect($("gacha-rates").textContent).toBe("排出率：レア 5.0%（10件）・ノーマル 95.0%（190件）。どの1件も同じ確率");
  });

  it("今日の当たり：日本時間の日付で決まる1件を出し、引けたら特別版のカード。シェアの文にも入る", () => {
    open({ random: () => indexOf(DAILY.id), now: () => NOW });
    expect($("gacha-daily").textContent).toContain(`今日の当たり：No.${DAILY.id}「${DAILY.title}」`);
    spin();
    expect(shownId()).toBe(DAILY.id);
    expect($("gacha-card").classList.contains("is-daily")).toBe(true);
    expect($("gacha-card").querySelector(".g-badge-daily")?.textContent).toBe("今日の当たり");
    expect($("gacha-live").textContent).toContain("（今日の当たり）");
    const text = new URL(($("gacha-x") as HTMLAnchorElement).href).searchParams.get("text") ?? "";
    expect(text).toContain("今日の当たりを引いた！ 図鑑 1/200");
    expect(classesIn($("gacha-card")).filter((c) => ERROR_CLASS.test(c))).toEqual([]);
  });

  it("開いたまま日本時間の日付をまたいだら、引く前とタブに戻ったときに今日の当たりを決め直す", () => {
    let t = Date.parse("2026-12-04T14:59:00Z"); // 日本時間 12/4 23:59
    const before = dailyPick(ITEMS, "2026-12-04") as GachaItem;
    const after = dailyPick(ITEMS, "2026-12-05") as GachaItem;
    expect(after.id).not.toBe(before.id);
    open({ random: () => indexOf(after.id), now: () => t });
    expect($("gacha-daily").textContent).toContain(`No.${before.id}「`);
    t = Date.parse("2026-12-04T15:01:00Z"); // 日本時間 12/5 0:01
    document.dispatchEvent(new Event("visibilitychange"));
    expect($("gacha-daily").textContent).toContain(`No.${after.id}「`);
    spin();
    expect(shownId()).toBe(after.id);
    expect($("gacha-card").classList.contains("is-daily")).toBe(true);
  });

  it("直接開いた結果は、今日の当たりでも特別版にせず、シェアの文に図鑑を足さない", () => {
    open({ path: `/gacha/r/${DAILY.id}`, now: () => NOW });
    expect($("gacha-card").classList.contains("is-daily")).toBe(false);
    const text = new URL(($("gacha-x") as HTMLAnchorElement).href).searchParams.get("text") ?? "";
    expect(text).not.toContain("図鑑");
  });

  it("自社広告：「PR・自社広告」と明示し、結果の下にだけ出す（はじめの画面では隠す）", () => {
    open({ random: notDaily, now: () => NOW });
    expect($("gacha-house").hidden).toBe(true);
    spin();
    expect($("gacha-house").hidden).toBe(false);
    expect($("gacha-house").querySelector(".g-pr")?.textContent).toBe("PR・自社広告");
    expect($("gacha-house").querySelector("a")?.getAttribute("href")).toBe("/?src=gacha");
    app?.destroy();
    open({ path: "/gacha/r/37", now: () => NOW });
    expect($("gacha-house").hidden).toBe(false);
    // 「これ、誰と行く？」のここ暇への導線は残す
    expect($("gacha-home").getAttribute("href")).toBe("/?src=gacha");
  });

  it("「誰かと」の結果：主の導線「ここ暇で今ヒマな友達にこのお題を送る」（/?src=gacha）を送る欄の最初に置く。自社広告の枠も残す", () => {
    open({ random: () => indexOf(TOGETHER.id), now: () => NOW });
    spin();
    expect(shownId()).toBe(TOGETHER.id);
    const cta = $("gacha-send-kokohima") as HTMLAnchorElement;
    expect($("gacha-send").hidden).toBe(false);
    expect(cta.textContent).toBe("ここ暇で今ヒマな友達にこのお題を送る");
    expect(cta.getAttribute("href")).toBe("/?src=gacha");
    expect(cta.classList.contains("g-btn-primary")).toBe(true);
    // 主の導線は1つ：送る・LINEで送るは副のボタン
    expect($("gacha-send-share").classList.contains("g-btn-primary")).toBe(false);
    expect($("gacha-send-line").classList.contains("g-btn-primary")).toBe(false);
    expect(cta.compareDocumentPosition($("gacha-send-line")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect($("gacha-house").hidden).toBe(false);
  });

  it("「1人」の結果には主の導線（送る欄）を出さない", () => {
    open({ random: () => indexOf(SOLO.id), now: () => NOW });
    spin();
    expect(shownId()).toBe(SOLO.id);
    expect($("gacha-send").hidden).toBe(true);
  });

  it("誘い文句のコピー：前置き「ガチャでこれ出たからやろう！」と、その結果の URL（受け取った人がガチャを開ける）を付ける", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    open({ random: () => indexOf(TOGETHER.id), now: () => NOW });
    spin();
    $("gacha-copy-invite").click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalled());
    const text = (writeText.mock.calls[0] as unknown as [string])[0];
    expect(text.split("\n")).toEqual([
      "ガチャでこれ出たからやろう！",
      TOGETHER.invite,
      `暇つぶしガチャ No.${TOGETHER.id}：${TOGETHER.title}`,
      `https://kokohima.app/gacha/r/${TOGETHER.id}?src=friend`,
    ]);
  });

  it("図鑑の置き場所が使えない・壊れていても止まらない", () => {
    const throwing = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceeded");
      },
    };
    open({ random: notDaily, dexStorage: throwing, now: () => NOW });
    spin();
    expect($("gacha-dex-count").textContent).toBe("1/200");
    app?.destroy();
    open({ random: notDaily, dexStorage: memoryStorage({ [DEX_KEY]: '{"x":"<script>"}' }), now: () => NOW });
    expect($("gacha-dex-count").textContent).toBe("0/200");
    expect(serialized()).not.toContain("<script>\"");
  });
});

