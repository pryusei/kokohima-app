import type { ReactNode } from "react";
import { Avatar } from "./Avatar";
import { Link } from "./Link";

// お知らせの1行（デザインシステム「NotificationRow」）。未読は左端の lamp の細い帯と太字、読み上げの「未読：」（赤を使わない）
// when は文の下の小さな1行（予定の日付と届いた時刻。docs/specs/T-115-wording.md「1.」）。リンクの名前は文だけのまま

type Props = {
  to: string;
  text: string;
  unread: boolean;
  avatarName: string | null;
  avatarUrl?: string | null;
  when?: string;
  children?: ReactNode;
};

export function NotificationRow({ to, text, unread, avatarName, avatarUrl = null, when, children }: Props) {
  return (
    // 押している間は地を沈める（docs/specs/T-56-motion.md「M-11」）
    <li
      className={`flex gap-3 border-b border-line bg-surface px-4 py-2 transition-[background-color] duration-(--duration-press) active:bg-surface-sunken lg:hover:bg-surface-sunken ${unread ? "border-l-4 border-l-lamp" : ""}`}
    >
      <Avatar name={avatarName} src={avatarUrl} size="s" />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex flex-col">
          <Link to={to} className={`flex min-h-11 items-center no-underline ${unread ? "font-bold text-ink" : "text-ink"}`}>
            {/* 未読は帯と太字のほかに、読み上げでも伝える（帯は飾り。docs/specs/T-47-a11y.md「4.」） */}
            <span>
              {unread && <span className="sr-only">未読：</span>}
              {text}
            </span>
          </Link>
          {/* 文のすぐ下に寄せる（押せる高さ 44px の余白の分だけ上げる） */}
          {when && <p className="-mt-1.5 pb-1 text-s text-ink-muted tabular-nums">{when}</p>}
        </div>
        {children}
      </div>
    </li>
  );
}
