import { describe, expect, it } from "vitest";
import { adminAccessConfig, isAdminPath, isAllowedEmail, parseAdminEmails } from "./access";
import { jstClock, jstDateTime, parseAuto, parsePeriod, percent, periodDays } from "./period";
import { summarize, type DashboardRows } from "./summary";

// 管理画面の純粋な関数（docs/specs/T-118-admin-dashboard.md「テスト計画」）

const AUD = "a".repeat(64);

describe("Access の設定（決めたこと3）", () => {
  it("3つがそろい、形が合うときだけ確かめ方を作る", () => {
    const c = adminAccessConfig({ ACCESS_TEAM_DOMAIN: "kokohima.cloudflareaccess.com", ACCESS_AUD: AUD, ADMIN_EMAILS: " Owner@Example.com , ,x" });
    expect(c).toEqual({
      issuer: "https://kokohima.cloudflareaccess.com",
      certsUrl: "https://kokohima.cloudflareaccess.com/cdn-cgi/access/certs",
      audience: AUD,
      emails: new Set(["owner@example.com"]),
    });
    expect(isAllowedEmail(c!, "OWNER@example.com")).toBe(true);
    expect(isAllowedEmail(c!, "other@example.com")).toBe(false);
    expect(isAllowedEmail(c!, undefined)).toBe(false);
  });

  it.each([
    [{ ACCESS_AUD: AUD, ADMIN_EMAILS: "a@b.c" }],
    [{ ACCESS_TEAM_DOMAIN: "kokohima.cloudflareaccess.com", ADMIN_EMAILS: "a@b.c" }],
    [{ ACCESS_TEAM_DOMAIN: "kokohima.cloudflareaccess.com", ACCESS_AUD: AUD }],
    [{ ACCESS_TEAM_DOMAIN: "kokohima.cloudflareaccess.com", ACCESS_AUD: AUD, ADMIN_EMAILS: "not-an-email" }],
    // ほかのホストの鍵を取りに行かない
    [{ ACCESS_TEAM_DOMAIN: "evil.example.com", ACCESS_AUD: AUD, ADMIN_EMAILS: "a@b.c" }],
    [{ ACCESS_TEAM_DOMAIN: "x.cloudflareaccess.com/../evil", ACCESS_AUD: AUD, ADMIN_EMAILS: "a@b.c" }],
    [{ ACCESS_TEAM_DOMAIN: "kokohima.cloudflareaccess.com", ACCESS_AUD: "short", ADMIN_EMAILS: "a@b.c" }],
  ])("欠けている・形が合わないなら null：%o", (values) => {
    expect(adminAccessConfig(values)).toBeNull();
  });

  it("メールアドレスの一覧は小文字にし、@ のないものを捨てる", () => {
    expect([...parseAdminEmails("A@B.c,b@c.d, ,nope")]).toEqual(["a@b.c", "b@c.d"]);
  });

  it("管理画面のパスは /admin と /admin/ だけ", () => {
    expect(isAdminPath("/admin")).toBe(true);
    expect(isAdminPath("/admin/")).toBe(true);
    expect(isAdminPath("/admin/x")).toBe(false);
    expect(isAdminPath("/Admin")).toBe(false);
    expect(isAdminPath("/administrator")).toBe(false);
  });
});

describe("期間と率（決めたこと5・6）", () => {
  it("?days= は 7・14・30・90 だけ。ほかは 7", () => {
    expect(parsePeriod("30")).toBe(30);
    expect(parsePeriod("90")).toBe(90);
    expect(parsePeriod("8")).toBe(7);
    expect(parsePeriod("abc")).toBe(7);
    expect(parsePeriod(null)).toBe(7);
  });

  it("期間の日付は日本時間で、今日を含めて古い順", () => {
    // 2026-12-10 15:30（UTC）＝ 2026-12-11 00:30（日本時間）
    expect(periodDays(Date.parse("2026-12-10T15:30:00Z"), 3)).toEqual(["2026-12-09", "2026-12-10", "2026-12-11"]);
  });

  it("率は小数1桁の %。分母が0なら null", () => {
    expect(percent(4, 1600)).toBe(0.3);
    expect(percent(3, 7)).toBe(42.9);
    expect(percent(1, 0)).toBeNull();
  });

  it("日時は日本時間", () => {
    expect(jstDateTime(Date.parse("2026-12-08T11:00:00Z"))).toBe("2026-12-08 20:00");
    expect(jstClock(Date.parse("2026-12-08T15:04:05Z"))).toBe("00:04:05");
  });
});

describe("表の形にまとめる（決めたこと6）", () => {
  const rows: DashboardRows = {
    totals: { total: 3, active: 2, withdrawn: 1, withFriends: 1, everFriend: 2 },
    windows: [1, 2, 3],
    landing: [
      { day: "2026-12-09", page: "landing", views: 100 },
      { day: "2026-12-10", page: "landing", views: 50 },
      { day: "2026-12-10", page: "gacha", views: 5 },
      // 期間の外は数えない
      { day: "2026-12-01", page: "landing", views: 999 },
    ],
    sources: [
      { source: "none", views: 120 },
      { source: "x", views: 30 },
    ],
    hosts: [],
    funnel: [
      { day: "2026-12-10", step: "login_view", provider: "", detail: "lp_hero", browser: "normal", count: 10 },
      { day: "2026-12-10", step: "auth_start", provider: "line", detail: "", browser: "line", count: 4 },
      { day: "2026-12-10", step: "auth_start", provider: "google", detail: "", browser: "normal", count: 2 },
      { day: "2026-12-10", step: "callback_ok", provider: "line", detail: "new", browser: "line", count: 2 },
      { day: "2026-12-09", step: "callback_ok", provider: "google", detail: "existing", browser: "normal", count: 1 },
      { day: "2026-12-10", step: "callback_fail", provider: "line", detail: "binding_mismatch", browser: "line", count: 1 },
      { day: "2026-12-10", step: "callback_fail", provider: "google", detail: "binding_mismatch", browser: "normal", count: 2 },
    ],
    signupCounts: [
      { day: "2026-12-10", route: "other", signups: 1 },
      { day: "2026-12-10", route: "handoff", signups: 1 },
    ],
    usersByDay: [{ day: "2026-12-10", n: 2 }],
    srcInPeriod: [{ src: "unknown", n: 2 }],
    srcAllTime: [
      { src: "unknown", n: 2 },
      { src: "x", n: 1 },
    ],
    recent: [{ createdAt: Date.parse("2026-12-10T03:00:00Z"), displayName: "あき", friends: 1, signupSrc: null, withdrawn: 0 }],
  };
  const d = summarize(rows, ["2026-12-09", "2026-12-10"], ["24時間", "7日", "30日"]);

  it("日別：期間の日だけを、段ごとに足す。転換率は 登録 ÷ LP閲覧", () => {
    expect(d.daily.map((r) => [r.day, r.landing, r.gacha, r.loginView, r.authStart, r.okNew, r.okExisting, r.fail, r.signups, r.usersCreated])).toEqual([
      ["2026-12-09", 100, 0, 0, 0, 0, 1, 0, 0, 0],
      ["2026-12-10", 50, 5, 10, 6, 2, 0, 3, 2, 2],
    ]);
    expect(d.daily[1]?.conversion).toBe(4);
    expect(d.dailyTotal).toMatchObject({ landing: 150, authStart: 6, fail: 3, signups: 2, signupOther: 1, signupHandoff: 1 });
    expect(d.dailyTotal.conversion).toBe(1.3);
  });

  it("方法ごと：失敗率は 失敗 ÷（成功 + 失敗）", () => {
    expect(d.providers.map((p) => [p.provider, p.authStart, p.okNew, p.okExisting, p.fail, p.failRate])).toEqual([
      ["google", 2, 0, 1, 2, 66.7],
      ["line", 4, 2, 0, 1, 33.3],
    ]);
    expect(d.providerTotal).toMatchObject({ authStart: 6, fail: 3, failRate: 50 });
  });

  it("失敗の理由・ログイン画面の来た元・ブラウザ・流入元の割合", () => {
    expect(d.failDetails).toEqual([
      { provider: "google", detail: "binding_mismatch", n: 2 },
      { provider: "line", detail: "binding_mismatch", n: 1 },
    ]);
    expect(d.loginFrom).toEqual([{ key: "lp_hero", n: 10, share: 100 }]);
    expect(d.browsers.find((b) => b.browser === "line")).toEqual({ browser: "line", loginView: 0, authStart: 4, ok: 2, fail: 1 });
    expect(d.sources).toEqual([
      { key: "none", n: 120, share: 80 },
      { key: "x", n: 30, share: 20 },
    ]);
  });

  it("直近の登録は日本時間の日時", () => {
    expect(d.recent).toEqual([{ createdAt: "2026-12-10 12:00", displayName: "あき", friends: 1, signupSrc: null, withdrawn: false }]);
  });
});

describe("自動更新の指定（docs/specs/T-120-admin-ui.md 決めたこと9）", () => {
  it("`?auto=0` のときだけ止める。ほかは自動更新", () => {
    expect(parseAuto("0")).toBe(false);
    expect(parseAuto(null)).toBe(true);
    expect(parseAuto("1")).toBe(true);
    expect(parseAuto("off")).toBe(true);
  });
});
