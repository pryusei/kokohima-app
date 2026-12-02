import { useCallback, useLayoutEffect, useRef } from "react";

// フォーカスの移し先（docs/specs/T-47-a11y.md「5. フォーカス」）

/** 今のフォーカスが失われているか：body（どこにもない）、外れた要素、押せなくなった（inert の中の）要素 */
function focusLost(): boolean {
  const active = document.activeElement;
  if (!active || active === document.body || active === document.documentElement) return true;
  if (!active.isConnected) return true;
  return active.closest("[inert]") !== null;
}

type Target = HTMLElement | null | undefined | (() => HTMLElement | null | undefined);

/**
 * 押したボタンが消えて、フォーカスが body に落ちた（または外れた）ときだけ、fallback へ移す。
 * ほかの要素にフォーカスがあるときは動かさない。描いたあと（useLayoutEffect）に呼ぶ
 */
export function keepFocus(fallback: Target): void {
  if (!focusLost()) return;
  const el = typeof fallback === "function" ? fallback() : fallback;
  el?.focus({ preventScroll: true });
}

/**
 * 画面の見出し（TabLayout・SubFrame の <h1 tabIndex={-1}>）。
 * 共通の枠の外の画面（/welcome・/login・/invite・/ring など）は、最初の <h1> に tabindex="-1" を付けて返す
 */
export function screenHeading(): HTMLElement | null {
  const framed = document.querySelector<HTMLElement>('h1[tabindex="-1"]');
  if (framed) return framed;
  const h1 = document.querySelector<HTMLElement>("h1");
  if (h1) h1.tabIndex = -1;
  return h1;
}

/** 一番上のシートの見出し（BottomSheet の見出しの行の <h2 tabIndex={-1}>） */
export function sheetHeading(): HTMLElement | null {
  const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"]');
  const top = dialogs[dialogs.length - 1];
  return top?.querySelector<HTMLElement>('[data-testid="sheet-header"] h2[tabindex="-1"]') ?? null;
}

/** 押せる要素か（つながっていて、inert の中になく、disabled でない） */
const usable = (el: HTMLElement | null): el is HTMLElement =>
  el !== null && el.isConnected && el.closest("[inert]") === null && !(el instanceof HTMLButtonElement && el.disabled);

/** 押したボタンが消えたか（外れた、または inert の中） */
const gone = (el: HTMLElement) => !el.isConnected || el.closest("[inert]") !== null;

/**
 * 押すと消えるボタンのあとのフォーカス（docs/specs/T-47-a11y.md「5.」）。返す関数（arm）を、ボタンを押したときに呼んで1回だけ予約する。
 * 押したボタンが消え（外れた・inert の中）、フォーカスが外れたら、予約した先（arm の to、なければ fallback）へ移して予約を捨てる。
 * フォーカスがほかの要素へ移ったら、移さずに捨てる。予約のないときの描き直しでは何もしない（データの読み直しや時刻の描き直しでフォーカスを奪わない）。
 * 呼び出すのは、ボタンの出入りを描く部品（描き直しのたびに確かめる）
 */
export function useFocusAfterAction(fallback?: Target) {
  const pending = useRef<{ from: HTMLElement; to: Target } | null>(null);
  const latest = useRef(fallback);
  useLayoutEffect(() => {
    latest.current = fallback;
  });
  useLayoutEffect(() => {
    const p = pending.current;
    if (!p) return;
    if (!focusLost()) {
      if (document.activeElement !== p.from) pending.current = null;
      return;
    }
    if (!gone(p.from)) return;
    pending.current = null;
    keepFocus(p.to ?? latest.current);
  });
  return useCallback((from: HTMLElement, to?: Target) => {
    pending.current = { from, to };
  }, []);
}

/**
 * 一覧の行の「消す」「戻す」など、押すと行ごと消えるボタンのあとのフォーカス（docs/specs/T-47-a11y.md「5.」の表）。
 * 押したときに、次の行の同じボタン（data-row-action が同じもの）を覚え、押したボタンが消えてフォーカスが外れたらそこへ移す。
 * 次の行がない・もう押せないときはシートの見出しへ。予約の扱いは useFocusAfterAction と同じ。返す関数を、ボタンを押したときに呼ぶ
 */
export function useFocusNextRow() {
  const arm = useFocusAfterAction();
  return useCallback(
    (button: HTMLElement) => {
      const action = button.dataset.rowAction;
      const list = button.closest("ul");
      const same = action && list ? [...list.querySelectorAll<HTMLElement>(`[data-row-action="${action}"]`)] : [];
      const next = same[same.indexOf(button) + 1] ?? null;
      arm(button, () => (usable(next) ? next : sheetHeading()));
    },
    [arm],
  );
}
