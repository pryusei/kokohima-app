import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createHarness } from "../../test/identity-harness";
import { makeUsers, type User } from "../../test/users";
import { INVITE_KINDS, inviteViewKind } from "./domain/loginFunnel";

// 招待のリンクを作った数（docs/specs/T-128-invite-funnel.md「振る舞い 2.」「テスト計画」）

const SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const LINE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/13.16.0";

let h: Awaited<ReturnType<typeof createHarness>>;
let u: ReturnType<typeof makeUsers>;
let a: User;

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM login_funnel_daily_counts").run();
  h = await createHarness();
  u = makeUsers(h);
  a = await u.user("あ");
  await h.settle();
});

const rows = async () =>
  (
    await env.DB.prepare(
      "SELECT * FROM login_funnel_daily_counts WHERE step = 'invite_created' ORDER BY detail, browser",
    ).all<Record<string, unknown>>()
  ).results;

const post = (path: string, body: unknown, ua = SAFARI, token = a.token) =>
  u.call("POST", path, { token, body, headers: { "User-Agent": ua } });

const linkInviteBody = {
  startsAt: "2026-10-10T11:00:00.000Z",
  endsAt: "2026-10-10T13:00:00.000Z",
  message: "ここどう？",
};

describe("受け口の種類（決めたこと1）", () => {
  it("/invite は friend、/group・/ring は group、/kokodou は kokodou。ほかは数えない", () => {
    expect(inviteViewKind("/invite")).toBe("friend");
    expect(inviteViewKind("/group")).toBe("group");
    expect(inviteViewKind("/ring")).toBe("group");
    expect(inviteViewKind("/kokodou")).toBe("kokodou");
    for (const p of ["/", "/invites", "/invite/", "/rings/x", "/login", "/toString", "/__proto__"]) expect(inviteViewKind(p)).toBeNull();
    expect(INVITE_KINDS).toEqual(["friend", "group", "kokodou"]);
  });
});

describe("招待のリンクを作った数（invite_created）", () => {
  it("招待リンク・グループ・グループのリンクの作り直し・誘いのリンクの 201 で、種類・ブラウザごとに1つ増える", async () => {
    expect((await post("/api/v1/invite-links", {})).status).toBe(201);
    expect((await post("/api/v1/invite-links", {}, LINE_UA)).status).toBe(201);
    const ring = await post("/api/v1/rings", { name: "地元" });
    expect(ring.status).toBe(201);
    const { id } = (await ring.json()) as { id: string };
    expect((await post(`/api/v1/rings/${id}/link`, {})).status).toBe(201);
    expect((await post("/api/v1/link-invites", linkInviteBody)).status).toBe(201);
    await h.settle();
    const day = "2026-10-10";
    expect(await rows()).toEqual([
      { day, step: "invite_created", provider: "", detail: "friend", browser: "line", count: 1 },
      { day, step: "invite_created", provider: "", detail: "friend", browser: "normal", count: 1 },
      { day, step: "invite_created", provider: "", detail: "group", browser: "normal", count: 2 },
      { day, step: "invite_created", provider: "", detail: "kokodou", browser: "normal", count: 1 },
    ]);
  });

  it("検証の失敗・見つからない・他人のグループ・表示名がない・ボットでは増えない", async () => {
    const b = await u.user("い");
    const ring = await post("/api/v1/rings", { name: "地元" });
    const { id } = (await ring.json()) as { id: string };
    await h.settle();
    await env.DB.prepare("DELETE FROM login_funnel_daily_counts").run();

    expect((await post("/api/v1/rings", { name: "" })).status).toBe(400);
    expect((await post("/api/v1/link-invites", { ...linkInviteBody, endsAt: "bad" })).status).toBe(400);
    expect((await post(`/api/v1/rings/${crypto.randomUUID()}/link`, {})).status).toBe(404);
    // 他人のグループのリンクは作り直せない（他人の ID では更新できない）
    expect((await post(`/api/v1/rings/${id}/link`, {}, SAFARI, b.token)).status).toBe(404);
    const noName = await h.login("google", `sub-${crypto.randomUUID()}`);
    expect((await post("/api/v1/invite-links", {}, SAFARI, noName.accessToken)).status).toBe(409);
    expect((await post("/api/v1/invite-links", {}, "Slackbot-LinkExpanding 1.0")).status).toBe(201);
    await h.settle();
    expect(await rows()).toEqual([]);
  });

  it("表には利用者・リンクに結び付く値を残さない（日・段・種類・ブラウザと数だけ）", async () => {
    const res = await post("/api/v1/invite-links", {});
    const link = (await res.json()) as { id: string; url: string };
    await h.settle();
    const all = JSON.stringify(await rows());
    for (const v of [a.id, link.id, link.url.split("#t=")[1] ?? "", SAFARI]) expect(all).not.toContain(v);
    expect(Object.keys((await rows())[0] ?? {}).sort()).toEqual(["browser", "count", "day", "detail", "provider", "step"]);
  });
});
