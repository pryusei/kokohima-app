// 「今週のあなたのここ暇は0件」の案内を閉じた時刻（docs/specs/T-111-zero-availability-nudge.md「3.」）。
// サーバーには保存せず、この端末の localStorage に閉じた時刻（ミリ秒の数）だけを置く（T-103 の案内と同じやり方）。
// 読めない・書けない（プライベートブラウズ、容量、無効）ときは「閉じていない」として扱い、画面を落とさない

export const AVAILABILITY_NUDGE_DISMISSED_KEY = "kokohima.availabilityNudgeDismissedAt";
/** 閉じたあと出さない長さ（7日） */
export const AVAILABILITY_NUDGE_SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

function readDismissedAt(): number | null {
  try {
    const raw = window.localStorage.getItem(AVAILABILITY_NUDGE_DISMISSED_KEY);
    if (!raw) return null;
    const at = Number(raw);
    return Number.isFinite(at) ? at : null;
  } catch {
    return null;
  }
}

/** 閉じてから7日たっていないか。閉じた時刻が今より後（時計を戻した）・読めないときは false（出す） */
export function isAvailabilityNudgeSnoozed(now: number): boolean {
  const at = readDismissedAt();
  if (at === null || at > now) return false;
  return now - at < AVAILABILITY_NUDGE_SNOOZE_MS;
}

export function markAvailabilityNudgeDismissed(now: number) {
  try {
    window.localStorage.setItem(AVAILABILITY_NUDGE_DISMISSED_KEY, String(now));
  } catch {
    // 書けなければ、次に開いたときもう一度出るだけ
  }
}

/** ログアウト・退会で消す（同じ端末の次の人に、前の人が閉じた記録を残さない） */
export function clearAvailabilityNudgeDismissed() {
  try {
    window.localStorage.removeItem(AVAILABILITY_NUDGE_DISMISSED_KEY);
  } catch {
    // 消せなくても、残るのは時刻だけ
  }
}
