import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { MOTION_MS, useExitAnimation } from "./motion";

// 結果の帯（docs/specs/T-56-motion.md「M-09」。T-55 の UndoToast をアプリに1つにしたもの。デザインシステム「Toast」）
// 操作のすぐあとに、下のタブ（スマホ）の上・左のナビの右（PC）に数秒出す一文と「取り消す」。中身を押し下げない（position: fixed）。
// シートを開いているときもシートの上に重ねる（body の直下に描く。シートの後ろの #root は inert なので、その中に置くと押せない）。
// 成功も失敗も同じ見た目（赤を使わない）。指やマウスを乗せている間・フォーカスがある間は消さない。
// context に渡すのは変わらない show だけ。帯の文言・タイマーはこの部品の中だけで持つ（show を呼んでも、使う画面は描き直されない）
// 送るのを待つ帯（commit つき。docs/specs/T-106-undo-decline.md）：「取り消す」を押さずに帯が終わったら、そのとき1回だけ送る

/** 「取り消す」があるものを出しておく長さ（T-55） */
export const UNDO_TOAST_MS = 6000;
/** 文だけのものを出しておく長さ */
export const RESULT_BAND_MS = 3500;

/**
 * undo：「取り消す」。action：「取り消す」の前に並べるもう1つの操作（週の帯の「毎週この時間にする」。docs/specs/T-109-recurrence-multi-weekday.md「2.」）。
 * action は undo と一緒にだけ使う（出しておく長さは「取り消す」があるものと同じ）
 */
export type BandMessage = { text: string; undo?: () => void; action?: { label: string; run: () => void } };
type Shown = BandMessage & { id: number };

type Show = (message: BandMessage & Deferred) => BandHandle;

/** 送るのを待つ帯を出しておく長さ。過ぎたら送る（T-106） */
export const DEFERRED_SEND_MS = 5000;

/**
 * 送るのを待つ帯の「送る」。「取り消す」を押さずに帯が終わったら1回だけ呼ぶ（5秒たった・次の帯に替わった・シートを開いて閉じた・
 * 画面が隠れた（pagehide・visibilitychange）・返した flush を呼んだ）。「取り消す」を押したら呼ばない
 */
export type Deferred = { commit?: () => void };

/** 出した帯への手綱。flush は、まだ送っていなければその場で送って帯を閉じる（画面を離れたとき） */
export type BandHandle = { flush: () => void };

const noHandle: BandHandle = { flush: () => {} };
// 帯がないところ（Provider の外）では待てないので、すぐ送る（送らずに終わることを避ける）
const noop: Show = (message) => {
  message.commit?.();
  return noHandle;
};
const ShowContext = createContext<Show>(noop);

/** 結果の帯を出す関数。帯を出しても、この関数を使う部品は描き直されない */
export const useResultBand = () => useContext(ShowContext);

const noopDismiss = () => {};
const DismissContext = createContext<() => void>(noopDismiss);

/**
 * 出ている結果の帯を閉じる関数（出る動き）。シートを開いたときに呼ぶ（帯がシートの下の方の入力欄やボタンに重ならないように。
 * docs/specs/T-66-invites-and-form.md「8.」）。シートを開いたあとに出した帯は、今のままシートの上に出す
 */
export const useDismissResultBand = () => useContext(DismissContext);

export function ResultBandProvider({ children }: { children: ReactNode }) {
  const setter = useRef<Show>(noop);
  const dismisser = useRef<() => void>(noopDismiss);
  const show = useCallback<Show>((message) => setter.current(message), []);
  const dismiss = useCallback(() => dismisser.current(), []);
  return (
    <ShowContext.Provider value={show}>
      <DismissContext.Provider value={dismiss}>
        {children}
        <ResultBand registerRef={setter} dismissRef={dismisser} />
      </DismissContext.Provider>
    </ShowContext.Provider>
  );
}

/** 読み上げの場所（live region）はいつも置いておき、中身だけを入れ替える */
function ResultBand({ registerRef, dismissRef }: { registerRef: RefObject<Show>; dismissRef: RefObject<() => void> }) {
  // deferred：送るのを待つ帯（commit つき）
  const [message, setMessage] = useState<(Shown & { deferred?: boolean }) | null>(null);
  // 帯の中にフォーカスがあるか（送るのを待つ帯は、フォーカスがある間だけ待つ）。新しい帯は中身を作り直すので、そのたびに外す
  const [focused, setFocused] = useState(false);
  const nextIdRef = useRef(0);
  const { exiting, start, cancel, ref } = useExitAnimation<HTMLDivElement>(MOTION_MS.fast);
  // 出ている帯があるか（閉じる関数が、出ていないときに何もしないように）
  const shown = useRef(false);
  useLayoutEffect(() => {
    shown.current = message !== null;
  }, [message]);
  // まだ送っていない、送るのを待つ帯（1つだけ。新しい帯が来たら前のものは送る）
  const waiting = useRef<{ id: number; commit: () => void } | null>(null);
  // 待っている帯を終える。send なら送る。同じ帯を2回終えない（送るのは1回だけ）
  const settle = useCallback((id: number, send: boolean) => {
    const w = waiting.current;
    if (!w || w.id !== id) return;
    waiting.current = null;
    if (send) w.commit();
  }, []);
  // 待っている帯があれば、その場で送って閉じる
  const flushWaiting = useCallback(() => {
    const w = waiting.current;
    if (!w) return;
    settle(w.id, true);
    start(() => setMessage((m) => (m?.id === w.id ? null : m)));
  }, [settle, start]);
  useLayoutEffect(() => {
    registerRef.current = ({ commit, ...m }) => {
      // 新しい結果は、今の帯を差し替えて入る動きからもう一度出す（同じ文でも作り直す）。待っている帯は、替わる前に送る
      if (waiting.current) settle(waiting.current.id, true);
      cancel();
      const id = ++nextIdRef.current;
      if (commit) {
        waiting.current = { id, commit };
        const undo = m.undo;
        // 「取り消す」は、まだ送っていないときだけ戻す（画面が隠れた間に送ったものは戻さない）
        m.undo = () => {
          if (waiting.current?.id !== id) return;
          settle(id, false);
          undo?.();
        };
      }
      setFocused(false);
      setMessage({ ...m, id, deferred: commit !== undefined });
      return {
        flush: () => {
          if (waiting.current?.id === id) flushWaiting();
        },
      };
    };
    dismissRef.current = () => {
      if (!shown.current) return;
      // シートを開いて帯を閉じると「取り消す」は押せなくなるので、待っている帯は送る（T-66「8.」）
      if (waiting.current) settle(waiting.current.id, true);
      start(() => setMessage(null));
    };
    return () => {
      dismissRef.current = noopDismiss;
      registerRef.current = noop;
    };
  }, [registerRef, dismissRef, cancel, start, settle, flushWaiting]);

  // 画面が隠れたら（アプリを閉じた・ほかのアプリに切り替えた・ページを離れた）、待たずにその場で送る。
  // 隠れている間はタイマーが止まり、そのまま閉じられると送らずに終わるため
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushWaiting();
    };
    window.addEventListener("pagehide", flushWaiting);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flushWaiting);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [flushWaiting]);
  // 帯ごとなくなるとき（ログアウトなど）も送る
  useEffect(
    () => () => {
      const w = waiting.current;
      if (w) settle(w.id, true);
    },
    [settle],
  );

  const [held, setHeld] = useState(false);
  // 「取り消す」は一度だけ（続けて押しても戻す操作を2回送らない）
  const [usedId, setUsedId] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  // 一文を出したときにフォーカスがあった場所（押したマスなど）。「取り消す」が消えたら、そこへ戻す
  const origin = useRef<HTMLElement | null>(null);
  const refocus = useRef(false);
  const id = message?.id;
  const hasUndo = message?.undo !== undefined;
  const deferred = message?.deferred === true;

  useEffect(() => {
    if (id === undefined || held || deferred) return;
    const timer = setTimeout(
      () => start(() => setMessage((m) => (m?.id === id ? null : m))),
      hasUndo ? UNDO_TOAST_MS : RESULT_BAND_MS,
    );
    return () => clearTimeout(timer);
  }, [id, held, deferred, hasUndo, start]);

  // 送るのを待つ帯は5秒で送ってから閉じる。フォーカスがある間（キーボードで「取り消す」へ移った）だけ待ち、離れてから5秒で送る。
  // 指やマウスを乗せているだけでは待たない（マウスを帯の上に置いたままだと、送られないままになるため）
  useEffect(() => {
    if (id === undefined || !deferred || focused) return;
    const timer = setTimeout(() => {
      settle(id, true);
      // 乗せたまま閉じても、次の帯を止めないように（帯がなくなると pointerleave は来ない）
      setHeld(false);
      start(() => setMessage((m) => (m?.id === id ? null : m)));
    }, DEFERRED_SEND_MS);
    return () => clearTimeout(timer);
  }, [id, deferred, focused, start, settle]);

  useLayoutEffect(() => {
    if (id === undefined) {
      refocus.current = false;
      return;
    }
    const active = document.activeElement;
    if (refocus.current) {
      // 「取り消す」を押したあとの一文。押したボタンが消えてフォーカスが body に落ちたら、元の場所に戻す
      refocus.current = false;
      if (!active || active === document.body) (origin.current?.isConnected ? origin.current : box.current)?.focus();
      return;
    }
    origin.current = active instanceof HTMLElement && !box.current?.contains(active) ? active : null;
  }, [id]);

  const used = message !== null && usedId === message.id;
  // 帯の操作（「取り消す」「毎週この時間にする」）は、どちらか1つを一度だけ（続けて押しても2回送らない）
  const press = (run: (() => void) | undefined) => {
    if (used || !message) return;
    setUsedId(message.id);
    setHeld(false);
    refocus.current = true;
    run?.();
  };
  return createPortal(
    <div
      ref={box}
      role="status"
      tabIndex={-1}
      data-testid="result-band"
      className="pointer-events-none fixed inset-x-0 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-40 px-4 lg:bottom-6 lg:left-60"
    >
      {message && (
        <div
          key={message.id}
          ref={ref}
          data-exiting={exiting ? "" : undefined}
          className={`kh-fade-exit pointer-events-auto mx-auto flex max-w-md animate-kh-rise items-center justify-between gap-x-2 rounded-l bg-ink py-1 pr-1 pl-4 text-s text-surface shadow-float lg:mx-0 ${
            message.action ? "flex-wrap" : ""
          }`}
          onPointerEnter={() => setHeld(true)}
          onPointerLeave={() => setHeld(false)}
          onFocus={() => {
            setHeld(true);
            setFocused(true);
          }}
          onBlur={() => {
            setHeld(false);
            setFocused(false);
          }}
        >
          <span className={`min-h-11 content-center ${message.action ? "basis-full" : ""}`}>{message.text}</span>
          {(message.action || message.undo) && (
            /* 2つあるときは、一文を1行めに置き、ボタンを2行めの右に並べる（390px で一文とボタン2つが1行に入らないため） */
            <span className="ml-auto flex shrink-0 gap-1">
              {message.action && <BandButton label={message.action.label} used={used} onPress={() => press(message.action?.run)} />}
              {message.undo && <BandButton label="取り消す" used={used} onPress={() => press(message.undo)} />}
            </span>
          )}
        </div>
      )}
    </div>,
    document.body,
  );
}

function BandButton({ label, used, onPress }: { label: string; used: boolean; onPress: () => void }) {
  return (
    <button
      type="button"
      aria-disabled={used || undefined}
      className="min-h-11 shrink-0 rounded-m px-3 font-bold text-surface underline underline-offset-4"
      onClick={onPress}
    >
      {label}
    </button>
  );
}
