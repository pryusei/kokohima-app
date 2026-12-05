import { animate, BADGE_IN, CARD_DON, HUH, reelHold, reelSpin, SPRING } from "./motion";
import {
  candidates,
  cryptoRandomInt,
  FILTER_KEYS,
  NO_FILTERS,
  parseRecent,
  pickItem,
  pushRecent,
  resultFromPath,
  resultPath,
  type FilterKey,
  type Filters,
  type GachaData,
  type GachaItem,
} from "./model";
import { DEX_KEY, dailyPick, dexProgress, drawTen, headline, jstDay, maskTitle, parseDex, rates, serializeDex } from "./collection";
import { extrasText, liveText, lineShareHref, resultUrl, sendText, xShareHref, type ShareExtras } from "./share";
import { donSounds, type Sound } from "./sound";
import { advance, currentStage, IDLE, planStages, skip, startMotion, type Motion, type SpinKind } from "./stages";
import { el, reelItem, renderCard, renderRetiredCard } from "./view";

// 暇つぶしガチャの画面（docs/specs/T-84-gacha.md「振る舞い 1.」「2.」「2b.」、docs/specs/T-86-gacha-spin.md）。React を使わない素の TypeScript。
// - 描画は textContent と要素の組み立てだけ。URL の値は決めた形と照らしてだけ使い、DOM に入れない（セキュリティの要件3）
// - Cookie・ブラウザに残るストレージ・ネットワークの取得を使わない。抽選は端末の中（crypto.getRandomValues）。
//   直近に出た番号だけを、入口（main.ts）が渡すタブのストレージに置く（T-86 決めたこと4。値は数として確かめ、DOM に入れない）
// - 画面の状態は3つ（T-86「振る舞い 1.」）：はじめ（/gacha。結果を出さない）・結果（回したあと。URL を replaceState で /gacha/r/<id>）・
//   直接（/gacha/r/<id> を開いた。結果と「自分もガチャを回す」だけ）

export type GachaDeps = {
  data: GachaData;
  sound: Sound;
  /** prefers-reduced-motion: reduce か（演出のたびに読む） */
  reducedMotion: () => boolean;
  random?: (n: number) => number;
  /** 直近に出た番号を置く場所（タブのストレージ。main.ts が渡す）。使えなければ null か、投げる */
  storage?: () => Pick<Storage, "getItem" | "setItem"> | null;
  /** 図鑑を置く場所（このブラウザに残るストレージ。main.ts が渡す。docs/specs/T-90-gacha-v3.md）。使えなければ null か、投げる */
  dexStorage?: () => Pick<Storage, "getItem" | "setItem"> | null;
  /** レアの紙吹雪。止める関数を返す */
  confetti?: (canvas: HTMLCanvasElement) => () => void;
  now?: () => number;
};

/** 演出を止めた押下のあと、この時間の中の click は次の操作にしない（スキップに使った押下が「もう一回引く」にならないように） */
const SWALLOW_MS = 600;
const TOAST_MS = 1800;
const ROLL_EVERY_MS = 50;
const REEL_FILLERS = 7;
const FILTER_NAMES: Record<FilterKey, string> = { budget: "予算", people: "人数", place: "場所" };
/** 直近に出た番号の置き場所の名前（T-86「データ」） */
export const RECENT_KEY = "kh_gacha_recent";
const PULL_LABEL = { idle: "ガチャを回す", result: "もう一回引く" } as const;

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
  const pullBox = $("gacha-pullbox");
  const countText = $("gacha-count");
  const more = $<HTMLDetailsElement>("gacha-more");
  const tenButton = $<HTMLButtonElement>("gacha-ten");
  const tenBox = $("gacha-tenbox");
  const tenList = $("gacha-tenlist");
  const ratesText = $("gacha-rates");
  const dailyText = $("gacha-daily");
  const dexOpen = $<HTMLButtonElement>("gacha-dex-open");
  const dexCount = $("gacha-dex-count");
  const dexBox = $("gacha-dex");
  const dexTotal = $("gacha-dex-total");
  const dexCats = $("gacha-dex-cats");
  const dexList = $("gacha-dexlist");
  const house = $("gacha-house");
  const live = $("gacha-live");
  const send = $("gacha-send");
  const quote = $("gacha-quote");
  const sendShare = $<HTMLButtonElement>("gacha-send-share");
  const sendLine = $<HTMLAnchorElement>("gacha-send-line");
  const soundButton = $<HTMLButtonElement>("gacha-sound");
  const soundState = $("gacha-sound-state");
  const filtersBox = $("gacha-filters");
  const shares = $("gacha-shares");
  const xLink = $<HTMLAnchorElement>("gacha-x");
  const shareButton = $<HTMLButtonElement>("gacha-share");
  const toastBox = $("gacha-toast");
  const windows = [...machine.querySelectorAll<HTMLElement>(".g-windows > span")];
  const listen = new AbortController();
  const on = (target: EventTarget, type: string, f: (e: Event) => void, capture = false) =>
    target.addEventListener(type, f, { capture, signal: listen.signal });

  const canShare = () => typeof win.navigator.share === "function";

  /** 直近に出た番号を読む・書く。使えない・壊れているときは、除かずに選ぶ（止めない。T-86 決めたこと4） */
  const store = () => {
    try {
      return deps.storage?.() ?? null;
    } catch {
      return null;
    }
  };
  function loadRecent(): number[] {
    try {
      return parseRecent(store()?.getItem(RECENT_KEY) ?? null, data.items);
    } catch {
      return [];
    }
  }
  /** 図鑑（引いた結果の番号）。使えない・壊れているときは空として続ける（止めない） */
  const dexStore = () => {
    try {
      return deps.dexStorage?.() ?? null;
    } catch {
      return null;
    }
  };
  function loadDex(): Set<number> {
    try {
      return parseDex(dexStore()?.getItem(DEX_KEY) ?? null, data.items);
    } catch {
      return new Set();
    }
  }
  let owned = loadDex();
  /** 図鑑に足す。新しく足した番号を返す */
  function addToDex(ids: readonly number[]): Set<number> {
    const added = new Set(ids.filter((id) => !owned.has(id)));
    owned = new Set([...loadDex(), ...owned, ...ids]);
    try {
      dexStore()?.setItem(DEX_KEY, serializeDex(owned));
    } catch {
      // 置けなくても、このページの間は図鑑に出す
    }
    renderDexSummary();
    if (!dexBox.hidden) renderDex();
    return added;
  }
  /** 今日の当たり（日本時間の日付で全員に同じ。docs/specs/T-90-gacha-v3.md「4.」）。日付が変わったら決め直す（refreshDaily） */
  let dailyDay = jstDay(now());
  let daily = dailyPick(data.items, dailyDay);
  /** 開いたまま日本時間の日付をまたいだら、今日の当たりを決め直して出し直す（引く前・タブに戻ったとき） */
  function refreshDaily() {
    const day = jstDay(now());
    if (day === dailyDay) return;
    dailyDay = day;
    daily = dailyPick(data.items, day);
    renderDaily();
  }

  function saveRecent(id: number) {
    try {
      store()?.setItem(RECENT_KEY, JSON.stringify(pushRecent(loadRecent(), id)));
    } catch {
      // 置けなくても抽選は続ける
    }
  }

  let filters: Filters = NO_FILTERS;
  /** はじめ・結果・直接（T-86「振る舞い 1.」） */
  let mode: "idle" | "result" | "direct" = "idle";
  /** このページで回したか（1回目は1.2秒、2回目からは0.5秒の演出。T-86 決めたこと5） */
  let spun = false;
  /** 今出ている結果（外した結果を出しているときは null） */
  let shown: GachaItem | null = null;
  let shownId: number | null = null;
  let motion: Motion = IDLE;
  /** 演出の途中の結果と、その演出の種類（1回目・2回目から・直接開いたとき） */
  let pending: { item: GachaItem; kind: SpinKind } | null = null;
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
    // 結果の画面では、誘い文句がある結果は「今暇な友達に送る」が主、ない結果（1人で）は「もう一回引く」が主（T-84「振る舞い 1.」の3）
    if (mode === "result") lever.classList.toggle("is-primary", text === null);
    if (it && text !== null) {
      quote.textContent = it.invite;
      sendShare.hidden = !canShare();
      sendLine.hidden = canShare();
      sendLine.href = lineShareHref(text);
    }
    shares.hidden = it === null;
    if (it) xLink.href = xShareHref(it, extrasFor(it));
    shareButton.hidden = it === null || !canShare();
  }

  /** シェアの文に足すもの：自分で引いた結果だけ、図鑑の進み具合と今日の当たり（直接開いた人の結果には足さない） */
  function extrasFor(it: GachaItem): ShareExtras {
    if (mode === "direct") return {};
    const { owned: n, total } = dexProgress(owned, data.items);
    return { progress: { owned: n, total }, daily: it.id === daily?.id };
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
    // 今日の当たりを自分で引いたら特別版のカード（docs/specs/T-90-gacha-v3.md「4.」）
    if (mode !== "direct" && it.id === daily?.id) {
      card.classList.add("is-daily");
      card.querySelector(".g-top")?.append(el(doc, "span", "g-badge g-badge-daily", "今日の当たり"));
    }
    shown = it;
    shownId = it.id;
    if (mode !== "direct") enterResult(it.id);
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
    if (done) live.textContent = `${liveText(done.item)}${done.item.id === daily?.id && mode !== "direct" ? "（今日の当たり）" : ""}`;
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
    else reveal(p.item, { pop: true, full: true, ms: stage.ms });
    later(stage.ms, () => {
      motion = advance(motion);
      if (motion.playing) runStage();
      else settle();
    });
  }

  /** 結果を出す。direct：/gacha/r/<id> を開いたとき（ドンの段だけ、音なし）。first・repeat：回したとき */
  function show(it: GachaItem, kind: SpinKind) {
    cancelAll();
    card.classList.remove("is-flash");
    pending = { item: it, kind };
    const stages = planStages({ rare: it.rare, kind, reducedMotion: deps.reducedMotion() });
    if (kind === "direct" && stages.length > 0) {
      // 直接開いたときのドンは、結果がもう見えている飾り。押下を止めない（スキップの対象にしない）。読み上げはドンが終わってから
      motion = IDLE;
      const ms = stages.reduce((sum, s) => sum + s.ms, 0);
      reveal(it, { pop: true, full: false, ms });
      later(ms, settle);
      return;
    }
    motion = startMotion(stages);
    if (!motion.playing) {
      reveal(it, { pop: false, full: kind !== "direct" });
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

  /** 結果の画面にする（はじめて結果を出したとき）：URL を /gacha/r/<id> に置き換え（クエリなし・履歴を増やさない）、
   *  ボタンを結果のすぐ下に、条件を「条件を変える」の折りたたみにする（T-86 決めたこと6） */
  function enterResult(id: number) {
    win.history.replaceState(null, "", resultPath(id));
    if (mode === "result") return;
    mode = "result";
    // 箱を動かすとフォーカスが外れるので、ボタンにあったら戻す（読み上げのためにフォーカスは動かさない。T-84「2b.」）
    const hadFocus = pullBox.contains(doc.activeElement);
    machine.after(pullBox);
    pullBox.after(tenBox);
    shares.after(more);
    house.hidden = false;
    if (hadFocus) lever.focus({ preventScroll: true });
    more.classList.remove("is-flat");
    more.open = false;
    lever.textContent = PULL_LABEL.result;
  }

  /** 件数（条件に合うネタ ○件から1つ）。0件ならボタンを押せなくし、静かな文にする（T-86 決めたこと2） */
  function updateCount() {
    const n = candidates(data.items, filters, data.budgets).length;
    lever.disabled = n === 0;
    tenButton.disabled = n === 0;
    const r = rates(candidates(data.items, filters, data.budgets));
    ratesText.textContent = n === 0 ? "" : `排出率：レア ${r.rarePercent}%（${r.rare.owned}件）・ノーマル ${r.normalPercent}%（${r.normal.owned}件）。どの1件も同じ確率`;
    countText.textContent = n === 0 ? "条件に合うネタがありません。条件をゆるめてみてください" : `条件に合うネタ ${n}件から1つ`;
  }

  function draw() {
    if (motion.playing) {
      finish();
      return;
    }
    if (mode === "direct") return;
    refreshDaily();
    // 押した時点で結果を決めてから演出する（飛ばしても結果は変わらない）
    const next = pickItem(data.items, filters, loadRecent(), shown?.id ?? null, data.budgets, random);
    if (!next) {
      updateCount();
      return;
    }
    saveRecent(next.id);
    addToDex([next.id]);
    tenBox.hidden = true;
    const kind: SpinKind = spun ? "repeat" : "first";
    spun = true;
    show(next, kind);
  }

  /** 10連（docs/specs/T-90-gacha-v3.md「3.」）：条件に合うものから同じ確率で10回。一番の1件を台に出し、10件を下に並べる */
  function drawTenTimes() {
    if (motion.playing) {
      finish();
      return;
    }
    if (mode === "direct") return;
    refreshDaily();
    const before = new Set(owned);
    const ten = drawTen(data.items, filters, data.budgets, random);
    const best = headline(ten, before, daily?.id ?? null);
    if (!best) {
      updateCount();
      return;
    }
    const added = addToDex(ten.map((it) => it.id));
    saveRecent(best.id);
    // 同じ結果が2回出たら、NEW は最初の1枚だけ
    const newShown = new Set<number>();
    tenList.replaceChildren(
      ...ten.map((it) => {
        const isNew = added.has(it.id) && !newShown.has(it.id);
        if (isNew) newShown.add(it.id);
        const badges = [
          it.id === daily?.id ? el(doc, "span", "g-badge g-badge-daily", "今日の当たり") : null,
          it.rare ? el(doc, "span", "g-badge", "レア") : null,
          isNew ? el(doc, "span", "g-new", "NEW") : null,
        ].filter((b): b is HTMLSpanElement => b !== null);
        return el(doc, "li", it.rare ? "g-tencard is-rare" : "g-tencard", el(doc, "span", "g-tenno", `No.${it.id}`), el(doc, "span", "g-tentitle", it.title), ...badges);
      }),
    );
    tenBox.hidden = false;
    const kind: SpinKind = spun ? "repeat" : "first";
    spun = true;
    show(best, kind);
  }

  /** 図鑑の進み具合（頭のボタン） */
  function renderDexSummary() {
    const p = dexProgress(owned, data.items);
    dexCount.textContent = `${p.owned}/${p.total}`;
  }

  /** 図鑑の画面：進み具合・カテゴリの内訳・全件（未所持は伏せ字とヒント） */
  function renderDex() {
    const p = dexProgress(owned, data.items);
    dexTotal.textContent = `${p.owned}/${p.total}${p.owned === p.total ? "　コンプリート！" : ""}`;
    const cat = (label: string, t: { owned: number; total: number }) => el(doc, "li", null, `${label} ${t.owned}/${t.total}`);
    dexCats.replaceChildren(cat("レア", p.rare), cat("1人", p.solo), cat("誰かと", p.together), cat("屋内", p.indoor), cat("屋外", p.outdoor));
    dexList.replaceChildren(
      ...data.items
        .filter((it) => !it.retired)
        .map((it) => {
          const has = owned.has(it.id);
          const hint = `${data.labels.place[it.place]}・${data.labels.people[it.people]}・${data.labels.budget[it.budget]}`;
          const li = el(
            doc,
            "li",
            has ? (it.rare ? "g-dexcard is-rare" : "g-dexcard") : "g-dexcard is-locked",
            el(doc, "span", "g-tenno", `No.${it.id}`),
            el(doc, "span", "g-tentitle", has ? it.title : maskTitle(it.title)),
            el(doc, "span", "g-dexhint", has ? hint : `ヒント：${hint}`),
          );
          if (!has) li.setAttribute("aria-label", `No.${it.id} まだ引いていない（ヒント：${hint}）`);
          return li;
        }),
    );
  }

  function renderDaily() {
    if (!daily) return;
    dailyText.textContent = `今日の当たり：No.${daily.id}「${daily.title}」${owned.has(daily.id) ? "（図鑑に登録ずみ）" : ""}。引けたら特別版のカード`;
    dailyText.hidden = false;
  }

  // 絞り込み（値は決めた一覧から作る。URL の値は描画しない）
  const chips = new Map<FilterKey, HTMLButtonElement[]>();
  function updateChips() {
    for (const [k, list] of chips) for (const b of list) b.setAttribute("aria-pressed", String((b.dataset.value || null) === filters[k]));
  }
  /** 条件を変えても自動では引かない。件数だけ変わる（T-86 決めたこと2・6） */
  function setFilter(k: FilterKey, value: string | null) {
    filters = { ...filters, [k]: value };
    updateChips();
    updateCount();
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
  on(tenButton, "click", () => drawTenTimes());
  on(doc, "visibilitychange", () => {
    if (doc.visibilityState === "visible") refreshDaily();
  });
  on(dexOpen, "click", () => {
    const open = dexBox.hidden;
    if (open) renderDex();
    dexBox.hidden = !open;
    dexOpen.setAttribute("aria-expanded", String(open));
    if (open) dexBox.scrollIntoView?.({ block: "start" });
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
    if (shown) void share({ title: "暇つぶしガチャ", text: `今日の暇つぶし No.${shown.id}：${shown.title}${extrasText(extrasFor(shown))}`, url: resultUrl(shown.id) });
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
    // Enter・Space はこのあと click になる（ボタンの上なら「もう一回引く」）。それを次の抽選にしない
    const key = (e as KeyboardEvent).key;
    if (key === "Enter" || key === " ") swallowUntil = now() + SWALLOW_MS;
  });

  // 画面の状態を URL のパスで決める（クエリは読まない。T-86「振る舞い 5.」）
  const direct = resultFromPath(win.location.pathname, data.items);
  if (direct) {
    // 直接：結果と「自分もガチャを回す」（ビルドの HTML にある）。条件・件数・音は出さない
    mode = "direct";
    house.hidden = false;
    if (direct.retired) showRetired(direct.id);
    else show(direct, "direct");
  } else {
    // はじめ：結果を出さない。/gacha/r/<ない番号> は Worker が /gacha に移すが、念のため URL を /gacha にする
    if (win.location.pathname !== "/gacha") win.history.replaceState(null, "", "/gacha");
    more.classList.add("is-flat");
    more.open = true;
    lever.textContent = PULL_LABEL.idle;
    updateCount();
    // JavaScript があるときだけの操作を見せる
    for (const e of [soundButton, pullBox, more]) e.hidden = false;
    // 自社広告は結果の下にだけ出す（はじめの画面では隠す）
    house.hidden = true;
  }
  renderDexSummary();
  renderDaily();
  dexOpen.hidden = false;

  return {
    destroy() {
      cancelAll();
      if (toastTimer !== null) clearTimeout(toastTimer);
      listen.abort();
    },
  };
}
