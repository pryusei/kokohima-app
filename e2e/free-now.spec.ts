import { befriend, expect, newUser, test } from "./fixtures";

// T-40 今ひま（docs/specs/T-40-ima-hima.md「E2Eテスト」）
// 夜中（東京の 0:00〜5:59）は押す前のボタンを出さない（docs/specs/T-65-review-small-fixes.md「3.」「E2Eテスト」、決めたこと15）。
// 今ひまはサーバーの時刻で作るので、ブラウザの時計はずらさず、始まった時刻で確かめる中身を分ける

/** 東京の今の、0:00 からの分 */
function tokyoMinutes() {
  const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .format(new Date())
    .split(":")
    .map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}
const at = (h: number, m: number) => h * 60 + m;
/** 境目の前後（5:55〜6:05、23:55〜0:05）。途中で useNow がボタンを出し入れして結果がずれうる */
const nearBoundary = (min: number) => (min >= at(5, 55) && min < at(6, 5)) || min >= at(23, 55) || min < at(0, 5);
const isNight = (min: number) => min < at(6, 0);

test.beforeEach(() => {
  test.skip(nearBoundary(tokyoMinutes()), "夜中の境目の前後（5:55〜6:05、23:55〜0:05）は、途中でボタンが出入りして結果がずれうるので飛ばす（T-65 決めたこと15）");
});

test("夜中は灯りのボタンが出ない。API で作った今ひまは、開き直すと灯った帯と「やめる」が出る", async ({ browser }) => {
  test.skip(!isNight(tokyoMinutes()), "夜中（東京の 0:05〜5:54）に始まった回だけで確かめる。昼の流れは下のテストと単体テスト");
  const a = await newUser(browser, "A");
  const b = await newUser(browser, "B");
  await befriend(a, b);

  await a.page.goto("/");
  await expect(a.page.getByRole("heading", { name: "誰を誘う？" })).toBeVisible();
  await expect(a.page.getByRole("button", { name: /今から3時間ひま/ })).toHaveCount(0);
  await expect(a.page.getByRole("region", { name: "今ひま" })).toHaveCount(0);

  // API を直接呼べば夜中でも今のまま作れる（API は変えない）
  const refreshed = await a.context.request.post("/api/v1/auth/refresh", { headers: { Origin: "http://localhost:5173" } });
  expect(refreshed.status()).toBe(200);
  const { accessToken } = (await refreshed.json()) as { accessToken: string };
  const res = await a.context.request.post("/api/v1/availabilities", {
    headers: { Authorization: `Bearer ${accessToken}`, Origin: "http://localhost:5173" },
    data: { freeNow: true },
  });
  expect(res.status()).toBe(201);

  await a.page.reload();
  const card = a.page.getByRole("region", { name: "今ひま" });
  await expect(card.getByText(/^今ひま 〜(翌)?\d{2}:\d{2}まで$/)).toBeVisible();
  await expect(card.getByRole("button", { name: "やめる" })).toBeVisible();
});

test("Aが「みんな」の一番上の灯りを押すと今ひまになり、友達Bの「みんな」に「今」の印つきで出る。やめると消える", async ({ browser }) => {
  test.skip(isNight(tokyoMinutes()), "夜中は灯りのボタンを出さないので、灯す流れは昼（東京の 6:05〜23:54）に始まった回だけで確かめる");
  const a = await newUser(browser, "A");
  const b = await newUser(browser, "B");
  await befriend(a, b);

  await a.page.goto("/");
  const card = a.page.getByRole("region", { name: "今ひま" });
  const light = card.getByRole("button", { name: /今から3時間ひま/ });
  await expect(light).toBeEnabled();
  const created = a.page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/api/v1/availabilities"));
  await light.click();
  expect((await created).status()).toBe(201);
  await expect(card.getByText(/^今ひま 〜(翌)?\d{2}:\d{2}まで$/)).toBeVisible();

  await b.page.goto("/");
  const row = b.page
    .getByRole("region", { name: "みんなのここ暇" })
    .getByRole("listitem")
    .filter({ has: b.page.getByRole("link", { name: a.displayName }) });
  await expect(row).toBeVisible();
  // 「今」の印（読み上げは「今ひま」）
  await expect(row.getByText("今ひま", { exact: true })).toBeVisible();

  const removed = a.page.waitForResponse((r) => r.request().method() === "DELETE" && r.url().includes("/api/v1/availabilities/"));
  await card.getByRole("button", { name: "やめる" }).click();
  expect((await removed).status()).toBe(204);
  await expect(a.page.getByText("今ひまをやめました")).toBeVisible();
  await expect(a.page.getByRole("button", { name: "元に戻す" })).toBeVisible();

  await b.page.reload();
  await expect(b.page.getByText("まだ友達のここ暇はありません")).toBeVisible();
  await expect(row).toHaveCount(0);
});
