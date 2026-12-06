// ログインの前に出す安心の3つ（docs/specs/T-95-login-reassurance.md）。
// 紹介のページの安心の札（T-91）と同じ考え。招待から来た人は紹介のページを通らないので、ログインのボタンの上とゲストページにも出す

/** 文言は事実に合わせる：料金はかからない／ログインで SNS に投稿しない／予定の中身（タイトル・場所・参加者）は取得も保存もしない */
export const REASSURANCE = ["無料", "勝手に投稿されません", "予定の中身は見ません"] as const;

export function Reassurance() {
  return (
    <ul aria-label="ここ暇について" className="flex flex-wrap gap-2">
      {REASSURANCE.map((text) => (
        <li key={text} className="rounded-full border border-lamp-line bg-lamp-soft px-3 py-1 text-s font-bold text-ink">
          {text}
        </li>
      ))}
    </ul>
  );
}
