import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Collapse, useAppear } from "../ui/Collapse";
import { screenHeading, useFocusAfterAction } from "../ui/focus";
import { Link } from "../ui/Link";
import { isAvailabilityNudgeSnoozed, markAvailabilityNudgeDismissed } from "./availabilityNudgeDismissed";
import { mineQuery, today } from "./queries";
import { firstWeekCount } from "./week";

// 自分のここ暇が0件の人への1行（docs/specs/T-111-zero-availability-nudge.md）。
// 今日から7日の自分のここ暇（くり返しで出る分も含む）が0件のときだけ、「みんな」の上に出す。閉じたら7日出さない。
// 友達には何も伝えない（自分の一覧を読むだけ。API は足さない）。赤やエラー色は使わない（静かな状態。T-103 の1行と同じ地）

export function AvailabilityNudge() {
  // 自分の一覧は今ひま（FreeNowCard）と同じキーで読む（開いたときの日付のまま持つ。同じ取得を重ねない）
  const [date] = useState(today);
  const mine = useQuery(mineQuery(date));
  const [snoozed, setSnoozed] = useState(() => isAvailabilityNudgeSnoozed(Date.now()));
  const armFocus = useFocusAfterAction(screenHeading);

  // 読み込み中・読めないときは出さない（数が分からないので）
  const wanted = mine.data !== undefined && firstWeekCount(mine.data.items, date) === 0 && !snoozed;
  const [mounted, setMounted] = useState(wanted);
  if (wanted && !mounted) setMounted(true);
  const appeared = useAppear(mounted);
  if (!mounted) return null;

  const dismiss = (button: HTMLElement) => {
    armFocus(button);
    markAvailabilityNudgeDismissed(Date.now());
    setSnoozed(true);
  };

  return (
    // 親の main の gap（16px）を中の下の余白に持ち、入れ物の負の余白で打ち消す（出し入れで下の中身が跳ねない。T-103 と同じ）
    <Collapse show={wanted && appeared} onHidden={() => setMounted(false)} className="-mb-4">
      <div className="pb-4">
        <section aria-label="今週のここ暇" className="flex items-center gap-1 rounded-m bg-surface-sunken py-1 pr-1 pl-4">
          <div className="min-w-0 flex-1 py-2">
            <p className="text-s">今週のあなたのここ暇は0件</p>
            <p className="text-xs text-ink-muted">入れておくと、友達から誘われやすくなります</p>
          </div>
          {/* 読み上げは「ここ暇を入れる」（見えている「入れる」を含める。WCAG 2.5.3。「›」は読まない） */}
          <Link
            to="/availability"
            aria-label="ここ暇を入れる"
            className="inline-flex min-h-11 shrink-0 items-center px-2 text-s font-bold text-ink underline"
          >
            入れる<span aria-hidden="true"> ›</span>
          </Link>
          <button
            type="button"
            aria-label="ここ暇の案内を閉じる"
            className="grid size-11 shrink-0 place-items-center rounded-full text-ink-muted"
            onClick={(e) => dismiss(e.currentTarget)}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </section>
      </div>
    </Collapse>
  );
}
