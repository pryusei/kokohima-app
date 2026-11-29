// 差出人（MAIL_FROM）を Cloudflare Email Service の from の形に分ける（docs/specs/T-60-cloudflare-email.md「2.」）
// 表示名つき（`ここ暇 <notify@kokohima.app>`）は { email, name }、アドレスだけ（`notify@kokohima.app`）は文字列。
// どちらの形でもない値（< > が欠けた、表示名が空、空など）は null（送らずに設定の誤りにする）

export type MailFrom = string | { email: string; name: string };

const ADDRESS = /^[^\s<>@"]+@[^\s<>@"]+$/;
const NAMED = /^(.+?)\s*<([^<>]+)>$/;

export function parseMailFrom(value: string | undefined): MailFrom | null {
  const v = (value ?? "").trim();
  if (v === "") return null;
  if (ADDRESS.test(v)) return v;
  const m = NAMED.exec(v);
  if (!m) return null;
  const name = (m[1] ?? "").trim();
  const email = (m[2] ?? "").trim();
  if (name === "" || /[<>]/.test(name) || !ADDRESS.test(email)) return null;
  return { email, name };
}
