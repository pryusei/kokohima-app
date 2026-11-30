import { animate, BADGE_IN, CARD_DON, HUH, reelHold, reelSpin, SPRING } from "./motion";
import {
  cryptoRandomInt,
  FILTER_KEYS,
  NO_FILTERS,
  pickItem,
  readFilters,
  resultFromPath,
  resultPath,
  filterQuery,
  type FilterKey,
  type Filters,
  type GachaData,
  type GachaItem,
} from "./model";
import { liveText, lineShareHref, resultUrl, sendText, xShareHref } from "./share";
import { donSounds, type Sound } from "./sound";
import { advance, currentStage, IDLE, planStages, skip, startMotion, type Motion } from "./stages";
import { el, reelItem, renderCard, renderRetiredCard } from "./view";

// 暇つぶしガチャの画面（docs/specs/T-84-gacha.md「振る舞い 1.」「2.」「2b.」）。React を使わない素の TypeScript。
// - 描画は textContent と要素の組み立てだけ。URL・クエリの値は決めた一覧と照らしてだけ使い、DOM に入れない（セキュリティの要件3）
// - 端末のストレージ・Cookie・ネットワークの取得を使わない。抽選は端末の中（crypto.getRandomValues）
// - 開くと1件を出して URL を /gacha/r/<id> に置き換え（replaceState）、引き直しは pushState、戻る・進むで前の結果（popstate）

export type GachaDeps = {
  data: GachaData;
  sound: Sound;
  /** prefers-reduced-motion: reduce か（演出のたびに読む） */
  reducedMotion: () => boolean;
  random?: (n: number) => number;
  /** レアの紙吹雪。止める関数を返す */
  confetti?: (canvas: HTMLCanvasElement) => () => void;
  now?: () => number;
};

/** 演出を止めた押下のあと、この時間の中の click は次の操作にしない（スキップに使った押下が「引き直す」にならないように） */
const SWALLOW_MS = 600;
const TOAST_MS = 1800;
const ROLL_EVERY_MS = 50;
const REEL_FILLERS = 7;
const FILTER_NAMES: Record<FilterKey, string> = { budget: "予算", people: "人数", place: "場所" };

export function startGacha(doc: Document, deps: GachaDeps): { destroy(): void } {
  const win = doc.defaultView ?? window;
  const { data, sound } = deps;
  const random = deps.random ?? cryptoRandomInt;
  const now = deps.now ?? (() => Date.now());
  const $ = <T extends HTMLElement = HTMLElement>(id: string) => {
    const found = doc.getElementById(id);
    if (!found) throw new Error(`#${id} がありません`);
    return found as T;
  };
  const machine = $("gacha-machine");
  const reel = $("gacha-reel");
  const card = $("gacha-card");
  const strip = $("gacha-strip");
  const roll = $("gacha-roll");
  const huh = $("gacha-huh");
  const canvas = $<HTMLCanvasElement>("gacha-confetti");
  const lever = $<HTMLButtonElement>("gacha-pull");
  const live = $("gacha-live");
  const send = $("gacha-send");
  const quote = $("gacha-quote");
  const sendShare = $<HTMLButtonElement>("gacha-send-share");
  const sendLine = $<HTMLAnchorElement>("gacha-send-line");
  const soundButton = $<HTMLButtonElement>("gacha-sound");
  const soundState = $("gacha-sound-state");
  const filtersBox = $("gacha-filters");
  const empty = $("gacha-empty");
  const shares = $("gacha-shares");
  const xLink = $<HTMLAnchorElement>("gacha-x");
  const shareButton = $<HTMLButtonElement>("gacha-share");
  const toastBox = $("gacha-toast");
  const windows = [...machine.querySelectorAll<HTMLElement>(".g-windows > span")];
  const listen = new AbortController();
  const on = (target: EventTarget, type: string, f: (e: Event) => void, capture = false) =>
    target.addEventListener(type, f, { capture, signal: listen.signal });

  const canShare = () => typeof win.navigator.share === "function";

  let filters: Filters = readFilters(win.location.search, data);
  /** 今出ている結果（外した結果を出しているときは null） */
  let shown: GachaItem | null = null;
  let shownId: number | null = null;
  let motion: Motion = IDLE;
  /** 演出の途中の結果と、はじめて開いたときの形か */
  let pending: { item: GachaItem; first: boolean } | null = null;
  let reelLength = 0;
  let timers: ReturnType<typeof setTimeout>[] = [];
  let rollTimer: ReturnType<typeof setInterval> | null = null;
  let anims: Animation[] = [];
  let stopConfetti: (() => void) | null = null;
  let swallowUntil = 0;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  const later = (ms: number, f: () => void) => timers.push(setTimeout(f, ms));
  const keep = (a: Animation | null) => {
    if (a) anims.push(a);
  };
  const stopRoll = () => {
    if (rollTimer !== null) clearInterval(rollTimer);
    rollTimer = null;
    roll.textContent = "";
  };
  /** 段の途中の動き・タイマーを止める（紙吹雪は stopConfetti で別に止める） */
  const cancelStage = () => {
    for (const t of timers) clearTimeout(t);
    timers = [];
    for (const a of anims) a.cancel();
    anims = [];
    stopRoll();
  };
  const cancelAll = () => {
    cancelStage();
    stopConfetti?.();
    stopConfetti = null;
  };

  const lightWindows = (n: number) => windows.forEach((w, i) => w.classList.toggle("is-on", (i * 7) % 11 < n));

  function toast(text: string) {
    toastBox.textContent = text;
    toastBox.classList.add("is-show");
    if (toastTimer !== null) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastBox.classList.remove("is-show"), TOAST_MS);
  }

  async function copy(text: string) {
    try {
      await win.navigator.clipboard.writeText(text);
      toast("コピーしました");
    } catch {
      toast("コピーできませんでした");
    }
  }

  async function share(payload: ShareData) {
    try {
      await win.navigator.share(payload);
    } catch {
      // 閉じた（AbortError）・送れなかったときは何も出さない
    }
  }

  /** 演出の途中は、前の結果の「今暇な友達に送る」とシェアを薄くして操作できなくする（読み上げからも外す） */
  function setWaiting(waiting: boolean) {
    for (const box of [send, shares]) {
      box.classList.toggle("is-waiting", waiting);
      box.toggleAttribute("inert", waiting);
      if (waiting) box.setAttribute("aria-hidden", "true");
      else box.removeAttribute("aria-hidden");
    }
  }

  /** 結果の下の操作（友達に送る・シェア）を、出ている結果に合わせる */
  function updateActions(it: GachaItem | null) {
    setWaiting(false);
    const text = it ? sendText(it) : null;
    send.hidden = text === null;
    lever.textContent = it ? "引き直す" : "もう一度引く";
    // 誘い文句がない結果（1人で）と外した結果は、「引き直す」が主のボタン
    lever.classList.toggle("is-primary", text === null);
    if (it && text !== null) {
      quote.textContent = it.invite;
      sendShare.hidden = !canShare();
      sendLine.hidden = canShare();
      sendLine.href = lineShareHref(text);
    }
    shares.hidden = it === null;
    if (it) xLink.href = xShareHref(it);
    shareButton.hidden = it === null || !canShare();
  }

  /** 結果を出す（ドンの段の形）。pop：跳ねて収まる動き。full：音とレアの演出（紙吹雪・札） */
  function reveal(it: GachaItem, { pop, full, ms = 300 }: { pop: boolean; full: boolean; ms?: number }) {
    stopRoll();
    renderCard(card, it, data.labels);
    card.removeAttribute("aria-hidden");
    reel.classList.remove("is-spinning");
    strip.replaceChildren();
    machine.classList.remove("is-flicker", "is-hold", "is-rare-hold");
    lightWindows(it.rare ? 11 : 4);
    shown = it;
    shownId = it.id;
    updateActions(it);
    const effects = !deps.reducedMotion();
    if (pop && effects) keep(animate(card, CARD_DON, { duration: ms, easing: SPRING }));
    if (!full) return;
    for (const kind of donSounds(it.rare)) sound.play(kind);
    if (it.rare && effects) {
      keep(animate(card.querySelector(".g-badge"), BADGE_IN, { duration: 380, easing: "cubic-bezier(.2,.9,.3,1.4)" }));
      card.classList.add("is-flash");
      stopConfetti?.();
      stopConfetti = (deps.confetti ?? (() => () => undefined))(canvas);
    }
  }

  /** 演出が終わった（またはスキップした）：結果を読み上げる（1回だけ） */
  function settle() {
    motion = IDLE;
    const done = pending;
    pending = null;
    if (done) live.textContent = liveText(done.item);
  }

  function beginSpin(it: GachaItem, ms: number) {
    const pool = data.items.filter((x) => !x.retired && x.id !== it.id && x.id !== shownId);
    const fillers: GachaItem[] = [];
    for (let i = 0; i < REEL_FILLERS && pool.length > 0; i++) fillers.push(...pool.splice(Math.floor(Math.random() * pool.length), 1));
    const seq = [...(shown ? [shown] : []), ...fillers, it];
    reelLength = seq.length;
    strip.replaceChildren(...seq.map((x) => reelItem(doc, x)));
    reel.classList.add("is-spinning");
    // 演出の途中の見出しは読ませない（リールは aria-hidden、カードも隠す）
    card.setAttribute("aria-hidden", "true");
    machine.classList.add("is-flicker");
    setWaiting(true);
    sound.play("spin", ms);
    const ids = data.items.map((x) => x.id);
    rollTimer = setInterval(() => {
      roll.textContent = `No.${ids[Math.floor(Math.random() * ids.length)] ?? it.id}`;
    }, ROLL_EVERY_MS);
    keep(animate(strip, reelSpin(reelLength), { duration: ms, easing: "cubic-bezier(.12,.65,.3,1)", fill: "forwards" }));
  }

  function beginHold(it: GachaItem, ms: number) {
    machine.classList.remove("is-flicker");
    machine.classList.add(it.rare ? "is-rare-hold" : "is-hold");
    sound.play("hold", ms);
    if (it.rare) keep(animate(huh, HUH, { duration: ms }));
    keep(animate(strip, reelHold(reelLength), { duration: ms, easing: "ease-in-out", fill: "forwards" }));
  }

  function runStage() {
    const stage = currentStage(motion);
    const p = pending;
    if (!stage || !p) {
      settle();
      return;
    }
    if (stage.name === "spin") beginSpin(p.item, stage.ms);
    else if (stage.name === "hold") beginHold(p.item, stage.ms);
    else reveal(p.item, { pop: true, full: !p.first, ms: stage.ms });
    later(stage.ms, () => {
      motion = advance(motion);
      if (motion.playing) runStage();
      else settle();
    });
  }

  /** 結果を出す。first：はじめて開いたとき・戻る進むで出すとき（ドンの段だけ、音なし） */
  function show(it: GachaItem, first: boolean) {
    cancelAll();
    card.classList.remove("is-flash");
    empty.hidden = true;
    pending = { item: it, first };
    const stages = planStages({ rare: it.rare, first, reducedMotion: deps.reducedMotion() });
    if (first && stages.length > 0) {
      // はじめて開いたとき（と戻る・進む）のドンは、結果がもう見えている飾り。押下を止めない（スキップの対象にしない）。
      // 読み上げはドンが終わってから
      motion = IDLE;
      const ms = stages.reduce((sum, s) => sum + s.ms, 0);
      reveal(it, { pop: true, full: false, ms });
      later(ms, settle);
      return;
    }
    motion = startMotion(stages);
    if (!motion.playing) {
      reveal(it, { pop: false, full: !first });
      settle();
      return;
    }
    runStage();
  }

  function showRetired(id: number) {
    cancelAll();
    motion = IDLE;
    pending = null;
    renderRetiredCard(card, id);
    shown = null;
    shownId = id;
    lightWindows(4);
    updateActions(null);
    live.textContent = `No.${id} この結果は終わりました`;
  }

  /** スキップ：すぐに結果（ドンの段の最後の形）。音と紙吹雪は出さない（ドンの段で始まった紙吹雪も止める） */
  function finish() {
    if (!motion.playing || !pending) return;
    const p = pending;
    motion = skip(motion);
    cancelAll();
    card.classList.remove("is-flash");
    reveal(p.item, { pop: false, full: false });
    settle();
  }

  const currentPath = () => (shownId !== null ? `/gacha/r/${shownId}` : win.location.pathname);

  function draw() {
    if (motion.playing) {
      finish();
      return;
    }
    const next = pickItem(data.items, filters, shown?.id ?? null, data.budgets, random);
    if (!next) {
      empty.hidden = false;
      win.history.replaceState(null, "", `${currentPath()}${filterQuery(filters)}`);
      return;
    }
    if (shown !== null && next.id === shown.id) {
      // 当てはまるのが今の結果だけ：演出も履歴も増やさず、クエリだけ直す
      empty.hidden = true;
      win.history.replaceState(null, "", resultPath(next.id, filters));
      return;
    }
    win.history.pushState(null, "", resultPath(next.id, filters));
    show(next, false);
  }

  // 絞り込み（値は決めた一覧から作る。URL の値は描画しない）
  const chips = new Map<FilterKey, HTMLButtonElement[]>();
  function updateChips() {
    for (const [k, list] of chips) for (const b of list) b.setAttribute("aria-pressed", String((b.dataset.value || null) === filters[k]));
  }
  function setFilter(k: FilterKey, value: string | null) {
    filters = { ...filters, [k]: value };
    updateChips();
    draw();
  }
  const options: Record<FilterKey, readonly string[]> = { budget: data.budgets, people: data.people, place: data.places };
  for (const k of FILTER_KEYS) {
    const labels = data.labels[k] as Record<string, string>;
    const make = (value: string | null, label: string) => {
      const b = el(doc, "button", "g-chip", label);
      b.type = "button";
      b.dataset.value = value ?? "";
      on(b, "click", () => setFilter(k, value));
      return b;
    };
    const list = [make(null, "指定なし"), ...options[k].map((v) => make(v, labels[v] ?? v))];
    chips.set(k, list);
    filtersBox.append(el(doc, "div", "g-frow", el(doc, "span", "g-flabel", FILTER_NAMES[k]), ...list));
  }
  updateChips();

  on(lever, "click", () => draw());
  on($("gacha-clear"), "click", () => {
    filters = NO_FILTERS;
    updateChips();
    empty.hidden = true;
    draw();
  });
  on(soundButton, "click", () => {
    const isOn = sound.toggle();
    // 名前は「音」のまま。状態は aria-pressed で伝え、見た目の「入／切」は読ませない
    soundButton.setAttribute("aria-pressed", String(isOn));
    soundState.textContent = isOn ? "：入" : "：切";
  });
  on(sendShare, "click", () => {
    const text = shown ? sendText(shown) : null;
    if (text !== null) void share({ text });
  });
  on($("gacha-copy-invite"), "click", () => {
    const text = shown ? sendText(shown) : null;
    if (text !== null) void copy(text);
  });
  on($("gacha-copy-link"), "click", () => {
    if (shown) void copy(resultUrl(shown.id));
  });
  on(shareButton, "click", () => {
    if (shown) void share({ title: "暇つぶしガチャ", text: `今日の暇つぶし No.${shown.id}：${shown.title}`, url: resultUrl(shown.id) });
  });

  // スキップ：演出のあいだ、どこを押しても・キーを押しても、すぐ結果。音の切り替えは除く
  const isSoundToggle = (t: EventTarget | null) => t instanceof Node && soundButton.contains(t);
  on(doc, "pointerdown", (e) => {
    if (!motion.playing || isSoundToggle(e.target)) return;
    finish();
    swallowUntil = now() + SWALLOW_MS;
  }, true);
  on(doc, "click", (e) => {
    if (swallowUntil === 0) return;
    const swallow = now() < swallowUntil;
    swallowUntil = 0;
    if (!swallow) return;
    e.stopPropagation();
    e.preventDefault();
  }, true);
  on(doc, "keydown", (e) => {
    if (!motion.playing || isSoundToggle(e.target)) return;
    finish();
    // Enter・Space はこのあと click になる（ボタンの上なら「引き直す」）。それを次の抽選にしない
    const key = (e as KeyboardEvent).key;
    if (key === "Enter" || key === " ") swallowUntil = now() + SWALLOW_MS;
  });

  /** URL（パス・クエリ）から結果を出す。番号が正しくなければ新しく引いて、URL を置き換える */
  function fromLocation(first: boolean) {
    filters = readFilters(win.location.search, data);
    updateChips();
    const it = resultFromPath(win.location.pathname, data.items);
    if (it?.retired) {
      showRetired(it.id);
      return;
    }
    if (it) {
      show(it, first);
      return;
    }
    // 条件に合うものがない URL でも、結果は1件出す（「この条件の暇つぶしは、まだありません」と条件を外すボタンを添える）
    const fit = pickItem(data.items, filters, null, data.budgets, random);
    const next = fit ?? pickItem(data.items, NO_FILTERS, null, data.budgets, random);
    if (!next) return;
    win.history.replaceState(null, "", resultPath(next.id, filters));
    show(next, first);
    empty.hidden = fit !== null;
  }

  on(win, "popstate", () => fromLocation(true));

  // JavaScript があるときだけの操作を見せる
  for (const e of [soundButton, lever, filtersBox]) e.hidden = false;
  fromLocation(true);

  return {
    destroy() {
      cancelAll();
      if (toastTimer !== null) clearTimeout(toastTimer);
      listen.abort();
    },
  };
}
