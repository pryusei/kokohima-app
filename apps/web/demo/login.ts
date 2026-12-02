// 撮影用のログインの入口（docs/specs/T-88-demo-env.md 決めたこと4）。画面の開発サーバー（pnpm demo:web）の中だけで動く。
// `GET /__demo__/login?as=<役>` で、今の回の見本の人（.demo/current.json）として、テスト用ログイン（POST /__e2e__/login）を呼び、
// 返ってきたログインの Cookie をそのままブラウザに渡して `/` に移す。本番のビルド・ふつうの pnpm dev・E2E には入らない

export const DEMO_LOGIN_PATH = "/__demo__/login";
export const DEMO_ROLES = ["me", "ren", "sakura", "mio", "sota"] as const;
type Role = (typeof DEMO_ROLES)[number];

type Run = { people: Record<Role, { key: string; displayName: string }> };

export type DemoLoginResult =
  | { status: 302; location: string; setCookies: string[] }
  | { status: 400 | 502; body: string };

const NOT_SEEDED = "撮影用の見本がまだありません。pnpm demo:seed を回してください。";
const BAD_ROLE = `as は ${DEMO_ROLES.join("・")} のどれかにしてください。`;

/** 今の回の見本を読む。なければ・壊れていれば null */
export function parseRun(text: string | null): Run | null {
  if (text === null) return null;
  try {
    const run = JSON.parse(text) as Partial<Run>;
    return DEMO_ROLES.every((r) => typeof run.people?.[r]?.key === "string" && typeof run.people[r].displayName === "string") ? (run as Run) : null;
  } catch {
    return null;
  }
}

/**
 * 入口の処理（ネットワークとファイルは差し替えられる）。as の値・見本の中身は本文に入れない
 * @param search 要求のクエリ（`?as=me`）
 * @param readRun .demo/current.json の中身（なければ null）
 * @param login テスト用ログインを呼ぶ（API へ直接）
 */
export async function demoLogin(
  search: string,
  readRun: () => string | null,
  login: (body: { user: string; displayName: string }) => Promise<Response>,
): Promise<DemoLoginResult> {
  const as = new URLSearchParams(search).get("as");
  if (!(DEMO_ROLES as readonly string[]).includes(as ?? "")) return { status: 400, body: BAD_ROLE };
  const run = parseRun(readRun());
  if (!run) return { status: 400, body: NOT_SEEDED };
  const person = run.people[as as Role];
  const res = await login({ user: person.key, displayName: person.displayName });
  if (res.status !== 204) return { status: 502, body: "テスト用ログインに失敗しました。pnpm demo:api が動いているか確かめてください。" };
  return { status: 302, location: "/", setCookies: res.headers.getSetCookie() };
}
