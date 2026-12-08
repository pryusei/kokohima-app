import type { Browser } from "@playwright/test";
import { addAvailability, availabilityCell, befriend, expect, loginAs, newUser, test, uniqueName, type E2EUser } from "./fixtures";

// T-07 通知（docs/specs/T-07-notification.md「E2Eテスト」）、T-35 見え方（docs/specs/T-35-notification-visibility.md「E2Eテスト」）。
// メール配信とプッシュは E2E のエントリの偽の実装に向く

const ORIGIN = "http://localhost:5173";
type Sent = { mails: { subject: string; body: string }[]; pushes: { bodyLength: number }[] };

async function token(user: Pick<E2EUser, "context">) {
  const refreshed = await user.context.request.post("/api/v1/auth/refresh", { headers: { Origin: ORIGIN } });
  expect(refreshed.status()).toBe(200);
  return ((await refreshed.json()) as { accessToken: string }).accessToken;
}

async function api(user: Pick<E2EUser, "context">, method: "GET" | "POST", path: string, data?: unknown) {
  const res = await user.context.request.fetch(path, { method, headers: { Authorization: `Bearer ${await token(user)}` }, data });
  expect(res.ok()).toBe(true);
  return res;
}

/** outbox を処理し、その人宛てのお知らせを届ける */
const deliverTo = (user: Pick<E2EUser, "context">) => api(user, "POST", "/__e2e__/outbox/drain");
const sentTo = async (user: Pick<E2EUser, "context">) => (await (await api(user, "GET", "/__e2e__/notifications/sent")).json()) as Sent;
const idOf = async (user: E2EUser) => ((await (await api(user, "GET", "/api/v1/me")).json()) as { id: string }).id;

/** from が to を、明日（Asia/Tokyo）の夜に誘う */
async function invite(from: E2EUser, to: E2EUser) {
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(new Date(Date.now() + 24 * 60 * 60 * 1000));
  const at = (hhmm: string) => new Date(`${date}T${hhmm}:00+09:00`).toISOString();
  const res = await api(from, "POST", "/api/v1/direct-invites", { recipientId: await idOf(to), startsAt: at("19:00"), endsAt: at("21:00") });
  return ((await res.json()) as { id: string }).id;
}

async function friends(browser: Browser) {
  const a = await newUser(browser, "A");
  const b = await newUser(browser, "B");
  await befriend(a, b);
  return { a, b };
}

const INVITE_MAIL = /誘いが届きました/;

test("誘いのお知らせ（メール）：未読が出て、一覧から誘いの詳細へ移れる。購読がないのでメールが1通届く", async ({ browser }) => {
  const { a, b } = await friends(browser);
  const inviteId = await invite(a, b);
  await deliverTo(b);

  // お知らせはヘッダーの鐘から開く。未読の数は読み上げの名前に入る（docs/specs/T-11-design.md）
  await b.page.goto("/");
  const bell = b.page.getByRole("link", { name: /^お知らせ \d+件の未読$/ });
  await expect(bell).toBeVisible();
  await bell.click();
  // 行の文の下に、誘いの日付と届いた時刻（docs/specs/T-115-wording.md「1.」）
  const row = b.page.getByRole("listitem").filter({ hasText: `${a.displayName}さんから誘いが届きました` });
  await expect(row.getByText(/^\d{1,2}\/\d{1,2}（[日月火水木金土]） 19:00〜 ・ (たった今|\d+分前)$/)).toBeVisible();
  await b.page.getByRole("link", { name: `${a.displayName}さんから誘いが届きました` }).click();
  await expect(b.page).toHaveURL(new RegExp(`/invites/${inviteId}$`));

  const sent = await sentTo(b);
  const mails = sent.mails.filter((m) => INVITE_MAIL.test(m.body));
  expect(mails).toHaveLength(1);
  expect(mails[0]?.subject).toBe("ここ暇：新しいお知らせがあります");
  // 相手の名前はメールに入らない
  expect(mails[0]?.body).not.toContain(a.displayName);
  expect(sent.pushes).toHaveLength(0);
});

/** ブラウザの購読の鍵と同じ形（非圧縮の P-256 の公開鍵と、16バイトの auth。base64url） */
async function browserKeys() {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const b64url = (b: ArrayBuffer | Uint8Array) => Buffer.from(b instanceof Uint8Array ? b : new Uint8Array(b)).toString("base64url");
  return { p256dh: b64url(await crypto.subtle.exportKey("raw", pair.publicKey)), auth: b64url(crypto.getRandomValues(new Uint8Array(16))) };
}

/** 暗号化したプッシュの本文の長さ（ヘッダー86＋詰め物をそろえた1024＋認証タグ16。種類や名前にかかわらず同じ） */
const ENCRYPTED_LENGTH = 1126;

test("誘いのお知らせ（プッシュ）：購読があれば、暗号化した同じ長さの本文のプッシュが1件で、メールは届かない", async ({ browser }) => {
  const { a, b: c } = await friends(browser);
  await deliverTo(c);
  await api(c, "POST", "/api/v1/push/subscriptions", {
    endpoint: `https://push.e2e.invalid/send/${crypto.randomUUID()}`,
    keys: await browserKeys(),
  });
  await invite(a, c);
  await deliverTo(c);

  const sent = await sentTo(c);
  expect(sent.pushes).toEqual([{ bodyLength: ENCRYPTED_LENGTH }]);
  expect(sent.mails.filter((m) => INVITE_MAIL.test(m.body))).toHaveLength(0);
});

test("ロック画面の見え方：設定で見本から選ぶと保存される。初期値は「出さない」", async ({ browser }) => {
  const { b } = await friends(browser);
  await b.page.goto("/settings/notifications");
  const group = b.page.getByRole("group", { name: "ロック画面に出す中身" });
  await expect(group.getByRole("radio", { name: "出さない" })).toBeChecked();
  await group.getByText("名前と日時を出す").click();
  await expect(group.getByRole("radio", { name: "名前と日時を出す" })).toBeChecked();
  await b.page.reload();
  await expect(b.page.getByRole("group", { name: "ロック画面に出す中身" }).getByRole("radio", { name: "名前と日時を出す" })).toBeChecked();
});

test("断りは鳴らさない：「今回は難しい」はお知らせ一覧にだけ出て、送った人にメールもプッシュも届かない", async ({ browser }) => {
  const { a, b } = await friends(browser);
  await deliverTo(a);
  const inviteId = await invite(a, b);
  await api(b, "POST", `/api/v1/direct-invites/${inviteId}/responses`, { response: "decline" });
  await deliverTo(a);

  await a.page.goto("/notifications");
  await expect(a.page.getByRole("link", { name: `${b.displayName}さんは今回は難しいみたい` })).toBeVisible();
  const sent = await sentTo(a);
  expect(sent.mails.filter((m) => /返事がありました/.test(m.body))).toHaveLength(0);
  expect(sent.pushes).toHaveLength(0);
});

test("友達追加と「見せない」：お知らせ一覧の「この人に見せない」で、相手の「みんな」から自分のここ暇が消える", async ({ browser }) => {
  const { a, b } = await friends(browser);
  // 夜の枠が過去にならないよう、日付は明日（Asia/Tokyo）を使う（今日だと 23 時以降に作れない）
  const tomorrow = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(new Date(Date.now() + 24 * 60 * 60 * 1000));
  await addAvailability(a.page, tomorrow, "夜");
  await expect(availabilityCell(a.page, tomorrow, "夜")).toHaveAccessibleName(/ ここ暇 19:00〜23:00/);
  await b.page.goto("/");
  await expect(b.page.getByRole("region", { name: "みんなのここ暇" }).getByRole("listitem").filter({ hasText: a.displayName })).toBeVisible();

  await deliverTo(a);
  await a.page.goto("/notifications");
  const item = a.page.getByRole("listitem").filter({ hasText: `${b.displayName}さんと友達になりました` });
  await item.getByRole("button", { name: "この人に見せない" }).click();
  // 結果は結果の帯に出す（docs/specs/T-56-motion.md「M-09」）
  await expect(a.page.getByTestId("result-band").getByText("見せないにしました")).toBeVisible();
  await expect(item.getByRole("button", { name: "この人に見せない" })).toHaveCount(0);

  await b.page.goto("/");
  await expect(b.page.getByRole("heading", { name: "みんな" })).toBeVisible();
  await expect(b.page.getByRole("region", { name: "みんなのここ暇" }).getByRole("listitem").filter({ hasText: a.displayName })).toHaveCount(0);
});

test("種別を止める：「誘い」を止めると、お知らせ一覧には出るがメールは届かない", async ({ browser }) => {
  const { a, b } = await friends(browser);
  await b.page.goto("/");
  await b.page.getByRole("banner").getByRole("link", { name: "設定" }).click();
  await b.page.getByRole("link", { name: /お知らせの設定/ }).click();
  const invites = b.page.getByRole("switch", { name: "誘い" });
  await expect(invites).toBeChecked();
  await invites.click();
  await expect(invites).not.toBeChecked();
  await b.page.reload();
  await expect(b.page.getByRole("switch", { name: "誘い" })).not.toBeChecked();

  await invite(a, b);
  await deliverTo(b);
  await b.page.goto("/notifications");
  await expect(b.page.getByRole("link", { name: `${a.displayName}さんから誘いが届きました` })).toBeVisible();
  expect((await sentTo(b)).mails.filter((m) => INVITE_MAIL.test(m.body))).toHaveLength(0);
});

test("新端末のログイン：2つめのセッションで、新しい端末でのログインのメールが届く", async ({ browser }) => {
  const first = await browser.newContext();
  const user = await loginAs(first, "b", uniqueName("B"));
  await deliverTo({ context: first });
  expect((await sentTo({ context: first })).mails).toHaveLength(0);

  const second = await browser.newContext();
  expect((await second.request.post("/__e2e__/login", { data: { user } })).status()).toBe(204);
  await deliverTo({ context: second });
  const sent = await sentTo({ context: second });
  expect(sent.mails.map((m) => m.subject)).toEqual(["ここ暇：新しい端末でログインがありました"]);
  expect(sent.pushes).toHaveLength(0);
});

// T-103 知らせが届かない端末の1行（docs/specs/T-103-notify-reach-notice.md「E2Eテスト」）。
// ブラウザの通知の許可は聞かずにおく（Playwright の既定。許可の画面は使わない）ので、この端末に購読はない。
// メールのない人は、偽の LINE でログインして作る（テスト用ログインの人はメールアドレスを持つ）
test("メールのない人（LINE）の「みんな」に、この端末に知らせが届かない1行が出て、閉じると開き直しても出ない。メールのある人には出ない", async ({
  page,
  browser,
}) => {
  await page.goto("/login");
  await page.getByRole("link", { name: "LINEではじめる" }).click();
  await page.getByLabel("表示名").fill(uniqueName("L"));
  await page.getByRole("button", { name: "これで始める" }).click();
  // 名前を決めた直後は最初の一歩（docs/specs/T-93-first-step.md）。「みんな」へ進む
  await expect(page.getByRole("heading", { name: /さん、ようこそ$/, level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "「みんな」へ" }).click();
  await expect(page.getByRole("heading", { name: "みんな" })).toBeVisible();
  const notice = page.getByRole("region", { name: "知らせの届き方" });
  await expect(notice.getByText("この端末には、誘いの知らせが届きません")).toBeVisible();
  await expect(notice.getByText("受け取る")).toBeVisible();
  await notice.getByRole("button", { name: "この案内を閉じる" }).click();
  await expect(notice).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "みんな" })).toBeFocused();

  // 開き直しても出ない（閉じた時刻はこの端末に残る）
  await page.reload();
  await expect(page.getByText("まずは1人だけ、暇を共有してみよう")).toBeVisible();
  await expect(notice).toHaveCount(0);

  // メールのある人（テスト用ログイン）には出ない
  const a = await newUser(browser, "A");
  await a.page.goto("/");
  await expect(a.page.getByText("まずは1人だけ、暇を共有してみよう")).toBeVisible();
  await expect(a.page.getByRole("region", { name: "知らせの届き方" })).toHaveCount(0);
  await a.context.close();
});
