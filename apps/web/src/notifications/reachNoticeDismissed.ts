// 「この端末には、誘いの知らせが届きません」の案内を閉じた時刻（docs/specs/T-103-notify-reach-notice.md「3.」）。
// サーバーには保存せず、この端末の localStorage に閉じた時刻（ミリ秒の数）だけを置く。
// 読めない・書けない（プライベートブラウズ、容量、無効）ときは「閉じていない」として扱い、画面を落とさない

export const REACH_NOTICE_DISMISSED_KEY = "kokohima.reachNoticeDismissedAt";
/** 閉じたあと出さない長さ（30日） */
export const REACH_NOTICE_SNOOZE_MS = 30 * 24 * 60 * 60 * 1000;

function readDismissedAt(): number | null {
  try {
    const raw = window.localStorage.getItem(REACH_NOTICE_DISMISSED_KEY);
    if (!raw) return null;
    const at = Number(raw);
    return Number.isFinite(at) ? at : null;
  } catch {
    return null;
  }
}

/** 閉じてから30日たっていないか。閉じた時刻が今より後（時計を戻した）・読めないときは false（出す） */
export function isReachNoticeSnoozed(now: number): boolean {
  const at = readDismissedAt();
  if (at === null || at > now) return false;
  return now - at < REACH_NOTICE_SNOOZE_MS;
}

export function markReachNoticeDismissed(now: number) {
  try {
    window.localStorage.setItem(REACH_NOTICE_DISMISSED_KEY, String(now));
  } catch {
    // 書けなければ、次に開いたときもう一度出るだけ
  }
}

/** ログアウト・退会で消す（同じ端末の次の人に、前の人が閉じた記録を残さない） */
export function clearReachNoticeDismissed() {
  try {
    window.localStorage.removeItem(REACH_NOTICE_DISMISSED_KEY);
  } catch {
    // 消せなくても、残るのは時刻だけ
  }
}
