import type { Browser, Page } from "@playwright/test";
import { expect, friendList, loginAs, newPage, newUser, sheet, test, uniqueName, type E2EUser } from "./fixtures";

// T-37 誘いから始まる招待（docs/specs/T-37-invite-from-invitation.md「E2Eテスト」）。WebKit（@iphone）では回さない
// 日付は明日（Asia/Tokyo）を使う

function tomorrow() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(new Date(Date.now() + 24 * 60 * 60 * 1000));
}

/** A が誘いの作成で「まだ使っていない人（リンクで送る）」を選んで送り、共有の URL を受け取る */
async function createLinkInvite(a: E2EUser, message = "ここのカレーどう？") {
  await a.page.goto("/invites/new?link=1");
  const create = sheet(a.page, "誘う");
  await expect(create.getByLabel("相手")).toHaveValue("link");
  await expect(create.getByText("最初に返事した1人と友達になります。")).toBeVisible();
  await create.getByLabel("日付").fill(tomorrow());
  await create.getByLabel("開始", { exact: true }).fill("19:00");
  await create.getByLabel("終了", { exact: true }).fill("21:00");
  await create.getByLabel("エリア（任意）").fill("渋谷");
  await create.getByLabel("ひとこと（任意）").fill(message);
  await create.getByRole("button", { name: "誘う", exact: true }).click();
  // URL は画面に出さず、「LINEで送る」の本文に入る（本文は「ここどう？」とリンクだけ）
  const href = (await create.getByRole("link", { name: "LINEで送る" }).getAttribute("href")) ?? "";
  const [text, url] = decodeURIComponent(href.slice("https://line.me/R/share?text=".length)).split("\n");
  expect(text).toBe("ここどう？");
  expect(url).toMatch(/\/kokodou\?openExternalBrowser=1#t=/);
  const shared = new URL(url ?? "");
  shared.searchParams.delete("openExternalBrowser");
  return shared.toString();
}

/** ログインしていない別のブラウザで開く */
async function openAnonymously(browser: Browser, url: string) {
  const context = await browser.newContext();
  const page = await newPage(context);
  await page.goto(url);
  return { context, page };
}

const sentLinks = (page: Page) => page.getByRole("list", { name: "リンクで送った誘い" });

test("未ログインで見本を見て「今回は難しい」を押し、閉じると送り手には返事待ちのまま", async ({ browser }) => {
  const a = await newUser(browser, "A");
  const url = await createLinkInvite(a);
  const b = await openAnonymously(browser, url);
  await expect(b.page.getByRole("region", { name: "ここ暇の見本" })).toBeVisible();
  await expect(b.page.getByRole("link", { name: /でログイン$/ })).toHaveCount(0);
  await b.page.getByRole("button", { name: "今回は難しい" }).click();
  await expect(b.page.getByRole("link", { name: "LINEでログイン" })).toBeVisible();
  await expect(b.page.getByText(`ログインしないで閉じても、${a.displayName}さんには何も届きません。期限が来ると静かに終わります。`)).toBeVisible();
  await b.context.close();

  await a.page.goto("/invites?tab=sent");
  await expect(sentLinks(a.page).getByText("返事待ち")).toBeVisible();
});

test("A が誘いのリンクを作り、未ログインの B が開いて「行く」→ ログインして名前を決めて返事 → 決まって友達になる", async ({ browser }) => {
  const a = await newUser(browser, "A");
  const url = await createLinkInvite(a);
  await a.page.goto("/invites?tab=sent");
  await expect(sentLinks(a.page).getByText("返事待ち")).toBeVisible();

  const { context, page } = await openAnonymously(browser, url);
  await expect(page.getByText(`${a.displayName}さんから`)).toBeVisible();
  await expect(page.getByText("19:00〜21:00", { exact: false })).toBeVisible();
  // ログインの前は、エリア・ひとことを出さない
  await expect(page.getByText("渋谷")).toHaveCount(0);
  await expect(page.getByText("ここのカレーどう？")).toHaveCount(0);
  expect(new URL(page.url()).hash).toBe("");
  await page.getByRole("button", { name: "行く" }).click();
  await expect(page.getByRole("link", { name: /でログイン$/ }).first()).toHaveText("LINEでログイン");

  // テスト用ログインは returnTo を通らないので、ログインのあとは /kokodou?reply=accept を直接開く（Cookie が残っている）
  await loginAs(context, "b");
  await page.goto("/kokodou?reply=accept");
  await expect(page.getByText("ここのカレーどう？")).toBeVisible();
  await expect(page.getByText("渋谷")).toBeVisible();
  await expect(page.getByText(`返事をすると、${a.displayName}さんと友達になります。`)).toBeVisible();
  const name = uniqueName("B");
  await page.getByLabel("あなたの表示名").fill(name);
  await page.getByRole("button", { name: "返事する" }).click();

  await expect(page).toHaveURL(/\/invites\/[0-9a-f-]+$/);
  await expect(sheet(page).getByText("決まった", { exact: true }).first()).toBeVisible();
  for (const [p, other] of [
    [page, a.displayName],
    [a.page, name],
  ] as const) {
    await p.goto("/invites?tab=meetups");
    await expect(p.getByRole("list", { name: "決まった予定" }).getByText(other)).toBeVisible();
    await p.goto("/friends");
    await expect(friendList(p).getByRole("link", { name: other, exact: true })).toBeVisible();
  }
  // 返事が来たら「リンクで送った誘い」から消える
  await a.page.goto("/invites?tab=sent");
  await expect(a.page.getByRole("list", { name: "送信した誘い" })).toBeVisible();
  await expect(sentLinks(a.page)).toHaveCount(0);
  await context.close();
});

test("B が返事したあとに、C が同じリンクを開くと「このリンクは使えません」", async ({ browser }) => {
  const a = await newUser(browser, "A");
  const b = await newUser(browser, "B");
  const url = await createLinkInvite(a);
  await b.page.goto(url);
  await b.page.getByRole("button", { name: "行く" }).click();
  await b.page.getByRole("button", { name: "返事する" }).click();
  await expect(b.page).toHaveURL(/\/invites\/[0-9a-f-]+$/);

  const c = await openAnonymously(browser, url);
  await expect(c.page.getByText("このリンクは使えません。送った人に新しいリンクをもらってください。")).toBeVisible();
  await c.context.close();
});

test("A が返事の前にリンクを無効にすると、B が開いて「このリンクは使えません」。送信の節から消える", async ({ browser }) => {
  const a = await newUser(browser, "A");
  const url = await createLinkInvite(a);
  await a.page.goto("/invites?tab=sent");
  await sentLinks(a.page).getByRole("button", { name: "リンクを無効にする" }).click();
  await expect(sentLinks(a.page)).toHaveCount(0);

  const b = await openAnonymously(browser, url);
  await expect(b.page.getByText("このリンクは使えません。送った人に新しいリンクをもらってください。")).toBeVisible();
  await b.context.close();
});

test("名前のある D が「今回は難しい」で返事すると友達になり、A の送信に「今回は難しいみたい」と静かに出る", async ({ browser }) => {
  const a = await newUser(browser, "A");
  const d = await newUser(browser, "D");
  const url = await createLinkInvite(a);
  await d.page.goto(url);
  await expect(d.page.getByText(`${a.displayName}さんから`)).toBeVisible();
  await d.page.getByRole("button", { name: "今回は難しい" }).click();
  await d.page.getByRole("button", { name: "返事する" }).click();
  await expect(d.page).toHaveURL(/\/invites\/[0-9a-f-]+$/);
  await d.page.goto("/friends");
  await expect(friendList(d.page).getByRole("link", { name: a.displayName, exact: true })).toBeVisible();

  await a.page.goto("/invites?tab=sent");
  await expect(a.page.getByRole("list", { name: "送信した誘い" }).getByText("今回は難しいみたい")).toBeVisible();
});

test("LINEのアプリ内ブラウザで誘いのリンクを開くと、返事を押したあとに「ブラウザで開き直す」が出る", async ({ browser }) => {
  const a = await newUser(browser, "A");
  const url = await createLinkInvite(a);
  const token = new URLSearchParams(new URL(url).hash.slice(1)).get("t");
  const context = await browser.newContext({
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/15.2.0",
  });
  const page = await newPage(context);
  await page.goto(url);
  await expect(page.getByText(`${a.displayName}さんから`)).toBeVisible();
  await page.getByRole("button", { name: "行く" }).click();
  await expect(page.getByRole("link", { name: "ブラウザで開き直す" })).toHaveAttribute("href", `/kokodou?openExternalBrowser=1#t=${token}`);
  await expect(page.getByRole("link", { name: /でログイン$/ }).first()).toHaveText("LINEでログイン");
  await context.close();
});
