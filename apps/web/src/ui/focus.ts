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

/** 画面の見出し（TabLayout・SubFrame の <h1 tabIndex={-1}>） */
export const screenHeading = () => document.querySelector<HTMLElement>('h1[tabindex="-1"]');

/** 一番上のシートの見出し（BottomSheet の見出しの行の <h2 tabIndex={-1}>） */
export function sheetHeading(): HTMLElement | null {
  const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"]');
  const top = dialogs[dialogs.length - 1];
  return top?.querySelector<HTMLElement>('[data-testid="sheet-header"] h2[tabindex="-1"]') ?? null;
}

/** 押せる要素か（つながっていて、inert の中になく、disabled でない） */
const usable = (el: HTMLElement | null): el is HTMLElement =>
  el !== null && el.isConnected && el.closest("[inert]") === null && !(el instanceof HTMLButtonElement && el.disabled);

/**
 * 一覧の行の「消す」「戻す」など、押すと行ごと消えるボタンのあとのフォーカス（docs/specs/T-47-a11y.md「5.」の表）。
 * 押したときに、次の行の同じボタン（data-row-action が同じもの）を覚え、押したボタンが消えてフォーカスが外れたらそこへ移す。
 * 次の行がない・もう押せないときはシートの見出しへ。フォーカスをほかへ動かしたら、覚えたものは捨てる。
 * 呼び出すのは、行の出入りの状態を持つ部品（描き直しのたびに確かめる）。返す関数を、ボタンを押したときに呼ぶ
 */
export function useFocusNextRow() {
  const pending = useRef<{ from: HTMLElement; to: HTMLElement | null } | null>(null);
  useLayoutEffect(() => {
    const p = pending.current;
    if (!p) return;
    if (!focusLost()) {
      if (document.activeElement !== p.from) pending.current = null;
      return;
    }
    pending.current = null;
    keepFocus(usable(p.to) ? p.to : sheetHeading);
  });
  return useCallback((button: HTMLElement) => {
    const action = button.dataset.rowAction;
    const list = button.closest("ul");
    const same = action && list ? [...list.querySelectorAll<HTMLElement>(`[data-row-action="${action}"]`)] : [];
    pending.current = { from: button, to: same[same.indexOf(button) + 1] ?? null };
  }, []);
}
