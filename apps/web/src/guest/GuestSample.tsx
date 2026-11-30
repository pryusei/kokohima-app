import type { ReactNode } from "react";
import { AvailabilityChip } from "../ui/AvailabilityChip";
import { Avatar } from "../ui/Avatar";
import { Badge } from "../ui/Badge";

// 見本「ここ暇って？」（GuestSample。docs/specs/T-80-guest-preview.md「6.」）。ログインの前の受け口に出す、作り物のデータの画面の見本。
// 本物のデータを使わず、API を呼ばない。lookup で受け取った名前・アイコンも使わない（誰が開いても同じ）。
// 絵は今の画面の部品（画像なしの Avatar、トークンの色）で作り、外のオリジンのもの（画像・フォント）を読まない。
// 中の要素は押せない（button・リンクにしない）。架空の名前・時刻・文は紹介のページ（T-61）とそろえる

const SHOWN = [
  { name: "あや", slot: "金 夜 19:00〜23:00" },
  { name: "けんた", slot: "土 昼 11:00〜15:00" },
] as const;

const REPLIES = ["行く", "この時間なら", "今回は難しい"] as const;

function Scene({ title, children }: { title: string; children: ReactNode }) {
  return (
    <li className="flex flex-col gap-2">
      <p className="text-s font-bold">{title}</p>
      {children}
    </li>
  );
}

export function GuestSample() {
  return (
    <section aria-label="ここ暇の見本" className="flex flex-col gap-4 rounded-l bg-surface px-4 py-4 shadow-card">
      <div className="flex items-center gap-2">
        <h2 className="font-bold">ここ暇って？</h2>
        <Badge tone="quiet">見本</Badge>
      </div>
      <ol className="flex flex-col gap-4">
        <Scene title="ひまな時間を、友達に見せておく">
          <ul className="flex flex-col gap-2">
            {SHOWN.map((p) => (
              <li key={p.name} className="flex items-center gap-3">
                <Avatar name={p.name} size="s" />
                <span className="w-12 shrink-0 text-s">{p.name}</span>
                <AvailabilityChip text={p.slot} />
              </li>
            ))}
          </ul>
        </Scene>
        <Scene title="見せた時間に誘える。暇がなくても「ここどう？」">
          <div className="flex items-start gap-3">
            <Avatar name="あや" size="s" />
            <p className="rounded-l rounded-tl-s bg-surface-sunken px-3 py-2">
              <span className="block text-s text-ink-muted">あや</span>
              金曜の夜、駅前の新しいお店どう？
            </p>
          </div>
        </Scene>
        <Scene title="返事は3つだけ。理由はいらない">
          {/* 断りも、ほかの返事と同じ静かな形（赤やエラー色を使わない）。押せるボタンに見えないよう、枠を付けない */}
          <ul className="flex flex-col items-start gap-1.5">
            {REPLIES.map((r) => (
              <li key={r} className="rounded-s bg-surface-sunken px-3 py-1 text-s">
                {r}
              </li>
            ))}
          </ul>
        </Scene>
      </ol>
      <p className="text-s text-ink-muted">ここ暇は、友達ごとに見せる／見せないを選べます。見せない人には、暇がないときと同じに見えます。</p>
    </section>
  );
}
