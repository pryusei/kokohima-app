import { beforeEach, describe, expect, it } from "vitest";
import { createHarness } from "../../test/identity-harness";
import { makeUsers, type User } from "../../test/users";

// 読み取りでもセッションを確かめる（docs/specs/T-48-prelaunch-holes.md「振る舞い 4.」）。時計は 2026-10-10T00:00:00Z

// 経路を組み立てるソース（テストと E2E 専用の経路を除く）。E2E 専用の経路（/__e2e__/*）は本番では組み込まないので対象にしない
const sources = import.meta.glob<string>(["../**/*.ts", "!../**/*.test.ts", "!../e2e/**"], {
  query: "?raw",
  import: "default",
  eager: true,
});

/** 経路を登録する呼び出し（app.get(...) など）のうち、引数に requireAuth があるものの引数の並び */
function routesWithAuth(from: Record<string, string> = sources) {
  const found: { file: string; args: string }[] = [];
  for (const [file, text] of Object.entries(from)) {
    const re = /\bapp\.(get|post|put|patch|delete|use|on|all)\(/g;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      // 対応する閉じかっこまでを引数とする（文字列とコメントの中のかっこは数えない程度の簡単な読み方で足りる）
      let depth = 1;
      let i = re.lastIndex;
      while (i < text.length && depth > 0) {
        const ch = text[i];
        if (ch === "(") depth++;
        else if (ch === ")") depth--;
        i++;
      }
      const args = text.slice(re.lastIndex, i - 1);
      // ハンドラ（async (c) => … など）より前の、ミドルウェアの並びだけを見る
      const head = args.split(/\basync\b|=>/)[0] ?? "";
      if (/\brequireAuth\b/.test(head)) found.push({ file, args: head.replace(/\s+/g, " ").trim() });
    }
  }
  return found;
}

const missingActiveSession = (routes: { file: string; args: string }[]) =>
  routes.filter(({ args }) => {
    const auth = args.search(/\brequireAuth\b/);
    return args.slice(auth).search(/\brequireActiveSession\b/) < 0;
  });

describe("経路の一覧（ソースから読む）", () => {
  it("requireAuth のある経路すべてに、そのあとに requireActiveSession もある", () => {
    const routes = routesWithAuth();
    // 読み方が壊れて何も拾わなくなったら気づくように、拾った数も確かめる
    expect(routes.length).toBeGreaterThanOrEqual(40);
    expect(missingActiveSession(routes)).toEqual([]);
  });

  it("読み方の確かめ：requireActiveSession がない・requireAuth より前にしかない経路を拾う", () => {
    const sample = {
      "x.ts": [
        'app.get("/a", requireAuth, async (c) => c.json({}));',
        'app.get("/b", requireAuth, requireActiveSession, async (c) => c.json({}));',
        'app.use("/c", requireActiveSession, requireAuth);',
        'app.put("/d",\n  requireAuth,\n  rateLimit({ group: "g" }),\n  async (c) => c.json({}),\n);',
        'app.get("/e", async (c) => c.json({}));',
      ].join("\n"),
    };
    const routes = routesWithAuth(sample);
    expect(routes).toHaveLength(4);
    expect(missingActiveSession(routes).map((r) => r.args.split(",")[0])).toEqual(['"/a"', '"/c"', '"/d"']);
  });

  it("書き込みだけを確かめるミドルウェア（requireActiveSessionForWrites）は残っていない", () => {
    for (const [file, text] of Object.entries(sources)) expect(text.includes("requireActiveSessionForWrites"), file).toBe(false);
  });

  it("経路を組み立てるファイルをすべて読んでいる（このファイルは identity/ にあるので、identity の経路は ./ になる）", () => {
    const files = [...new Set(routesWithAuth().map((r) => r.file))].sort();
    expect(files).toEqual([
      "../availability/routes.ts",
      "../calendar/routes.ts",
      "../contact/routes.ts",
      "../invitation/routes.ts",
      "../notification/routes.ts",
      "../social/routes.ts",
      "../wish/routes.ts",
      "./avatarRoutes.ts",
      "./routes.ts",
    ]);
  });
});

let h: Awaited<ReturnType<typeof createHarness>>;
let u: ReturnType<typeof makeUsers>;

beforeEach(async () => {
  h = await createHarness();
  u = makeUsers(h);
});

/**
 * ログアウト・退会のあとの読み取りで確かめる経路（友達のここ暇・行きたい・誘い・お知らせを含む）。
 * GET /blocks は始める日（T-33）より前の時計では 404 なので、ソースの一覧のテストで確かめる
 */
const READS = (friend: User) => [
  "/api/v1/me",
  "/api/v1/friends",
  `/api/v1/friends/${friend.id}`,
  "/api/v1/invite-links",
  "/api/v1/rings",
  "/api/v1/calendar/connections",
  "/api/v1/calendar/free-slots?from=2026-10-10T00:00:00.000Z&to=2026-10-11T00:00:00.000Z",
  "/api/v1/friend-availabilities",
  `/api/v1/friends/${friend.id}/availabilities`,
  "/api/v1/friend-wishes",
  `/api/v1/friends/${friend.id}/wishes`,
  "/api/v1/wishes",
  "/api/v1/wish-suggestions/quota",
  "/api/v1/direct-invites",
  "/api/v1/broadcasts",
  "/api/v1/meetups",
  "/api/v1/notifications",
  "/api/v1/me/notification-preferences",
  "/api/v1/me/presets",
  "/api/v1/availabilities",
  "/api/v1/recurrence-rules",
];

async function pair() {
  const a = await u.user("あき");
  const b = await u.user("べに");
  await u.befriend(a, b);
  // b は a にここ暇を見せ、行きたいを置く（失効したトークンで、友達のデータが読めないことを確かめる）
  expect((await u.call("POST", "/api/v1/availabilities", { token: b.token, body: { date: "2026-10-11", preset: "night" } })).status).toBe(201);
  const wish = await u.call("POST", "/api/v1/wishes", {
    token: b.token,
    body: { message: "ラーメン行きたい", area: null, url: null, excludedUserIds: [] },
  });
  expect(wish.status).toBe(201);
  return { a, b };
}

describe("失効したセッションのアクセストークン", () => {
  it("生きているセッションでは、今までどおり読める（401 にならない）", async () => {
    const { a, b } = await pair();
    for (const path of READS(b)) {
      const res = await u.call("GET", path, { token: a.token });
      expect(res.status, path).not.toBe(401);
    }
  });

  it("ログアウトのあとは、認証の要る読み取りがすべて 401 unauthenticated（他人のIDでは取得できない：友達のここ暇・行きたいも読めない）", async () => {
    const { a, b } = await pair();
    const res = await u.call("POST", "/api/v1/auth/logout", { cookie: `__Host-kh_rt=${a.refreshToken}` });
    expect(res.status).toBe(204);
    for (const path of READS(b)) {
      const r = await u.call("GET", path, { token: a.token });
      expect(r.status, path).toBe(401);
      expect(((await r.json()) as { code: string }).code, path).toBe("unauthenticated");
      expect(r.headers.get("WWW-Authenticate"), path).toBe("Bearer");
    }
    // b のセッションは生きているので、b は今までどおり読める
    expect((await u.call("GET", "/api/v1/me", { token: b.token })).status).toBe(200);
  });

  it("退会のあとも、認証の要る読み取りがすべて 401", async () => {
    const { a, b } = await pair();
    const res = await u.call("POST", "/api/v1/me/withdrawal", {
      token: a.token,
      body: { confirm: "withdraw" },
      cookie: `__Host-kh_rt=${a.refreshToken}`,
    });
    expect(res.status).toBe(204);
    for (const path of READS(b)) expect((await u.call("GET", path, { token: a.token })).status, path).toBe(401);
  });
});
