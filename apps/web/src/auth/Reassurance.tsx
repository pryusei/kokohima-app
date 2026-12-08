// ログインの前に出す安心の3つ（docs/specs/T-95-login-reassurance.md、docs/specs/T-117-login-wording.md 決めたこと4）。
// 押せる札に見えないよう、ピルではなくチェック付きの文の行にする。ログインのボタンの下と、招待のゲストページの「友達になる」の下に出す

/**
 * 文言は事実に合わせる：料金はかからない／ログインで SNS に投稿しない／
 * カレンダーの権限はログインでは求めない（連携は任意で、ログインのあと設定から。T-06）
 */
export const REASSURANCE = [
  "料金はかかりません",
  "勝手に投稿されません",
  "カレンダーの連携は任意です（ログインでは求めません）",
] as const;

export function Reassurance() {
  return (
    <ul aria-label="ここ暇について" className="flex flex-col gap-1 text-s text-ink-muted">
      {REASSURANCE.map((text) => (
        <li key={text} className="flex items-start gap-2">
          <span aria-hidden="true" className="font-bold text-meet-ink">
            ✓
          </span>
          <span>{text}</span>
        </li>
      ))}
    </ul>
  );
}
