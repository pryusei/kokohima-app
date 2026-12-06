import { useNow } from "../availability/useNow";
import { buttonClass } from "../ui/Button";
import { Link } from "../ui/Link";
import { slotInvitePath } from "./format";

/**
 * 友達の枠の「この時間に誘う」。押すと、相手とその枠の時間を入れた誘いの作成を開く。
 * 「みんな」（docs/specs/T-04-direct-invite.md「画面」）と友達の詳細（docs/specs/T-107-invite-partner-slots.md「2.」）で使う。
 * 終わりかけの枠（送れる時間を作れない）には出さない
 */
export function SlotInviteLink({ friendId, slot, className = "" }: { friendId: string; slot: { startsAt: string; endsAt: string }; className?: string }) {
  // 時間が過ぎると丸めが変わるので、今の時刻は30秒ごとに取り直す
  const now = useNow();
  const to = slotInvitePath(friendId, slot, now);
  if (!to) return null;
  return (
    // 枠のある小さなボタン（docs/specs/T-62-ui-polish.md「U-08」）。size="s" は見た目ごと高さ44px（docs/specs/T-47-a11y.md「1.」決めたこと1）なので、当たり領域を疑似要素で広げない
    <Link to={to} className={`${buttonClass("secondary", { size: "s" })} no-underline ${className}`}>
      この時間に誘う
    </Link>
  );
}
