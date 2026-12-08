import { describe, expect, it } from "vitest";
import { cohortDay, cohortRows, KPI_WINDOW_MS, kpiWindowEnd, reachedFriendWithinWindow, windowClosed } from "./friendKpi";
import { SRC_SOURCES } from "./landingSource";
import { loginHrefWithSignupSrc, parseSignupSrc, signupSrcFromCookieHeader, signupSrcFromUrl, signupSrcSetCookie } from "./signupSrc";

// 流入元の読み方と、KPI「友達がいる新規」の判定（docs/specs/T-92-signup-src-first-friend.md「テスト計画」。Issue #346）

describe("流入元の読み方（C1）", () => {
  it("決めた種類（T-83 の src の種類）だけ。未指定・知らない値・空・大文字は null", () => {
    for (const s of SRC_SOURCES) expect(parseSignupSrc(s)).toBe(s);
    for (const s of [null, undefined, "", "Instagram", "evil", "<script>", "instagram "]) expect(parseSignupSrc(s), String(s)).toBeNull();
    expect(signupSrcFromUrl(new URL("https://kokohima.app/?src=tiktok&src=x"))).toBe("tiktok");
    expect(signupSrcFromUrl(new URL("https://kokohima.app/"))).toBeNull();
  });

  it("Cookie は __Host-・HttpOnly・Secure・SameSite=Lax・1時間。要求の Cookie から決めた種類だけ読む", () => {
    expect(signupSrcSetCookie("instagram")).toBe("__Host-kh_src=instagram; Path=/; Max-Age=3600; HttpOnly; Secure; SameSite=Lax");
    expect(signupSrcFromCookieHeader("a=1; __Host-kh_src=line; b=2")).toBe("line");
    expect(signupSrcFromCookieHeader("__Host-kh_src=evil")).toBeNull();
    expect(signupSrcFromCookieHeader("kh_src=line")).toBeNull();
    expect(signupSrcFromCookieHeader(null)).toBeNull();
  });
});

describe("ログインのリンクに来た元を載せる（Issue #409）", () => {
  it("/login のリンクにだけ src を足す。ほかのクエリ（from）は残す", () => {
    expect(loginHrefWithSignupSrc("/login?from=lp_hero", "youtube")).toBe("/login?from=lp_hero&src=youtube");
    expect(loginHrefWithSignupSrc("/login", "x")).toBe("/login?src=x");
    // すでに src があれば、引き継ぐ来た元にそろえる（2つにしない）
    expect(loginHrefWithSignupSrc("/login?src=line&from=lp_end", "tiktok")).toBe("/login?src=tiktok&from=lp_end");
  });

  it("/login でないリンク（/gacha・/privacy・/loginx・外のサイト）は変えない", () => {
    for (const href of ["/gacha", "/privacy", "/loginx", "/login/x", "https://kokohima.app/login", "/?src=gacha"]) {
      expect(loginHrefWithSignupSrc(href, "youtube"), href).toBe(href);
    }
  });
});

describe("KPI「友達がいる新規」の判定（C2）", () => {
  // 日本時間 2026-12-05 23:30（UTC 14:30）に登録
  const created = Date.parse("2026-12-05T14:30:00Z");
  const H = 60 * 60 * 1000;

  it("窓は [登録, 登録 + 168時間)。168時間の直前は到達、ちょうどは到達しない", () => {
    expect(KPI_WINDOW_MS).toBe(168 * H);
    expect(reachedFriendWithinWindow(created, created)).toBe(true);
    expect(reachedFriendWithinWindow(created, created + 168 * H - 1)).toBe(true);
    expect(reachedFriendWithinWindow(created, kpiWindowEnd(created))).toBe(false);
    expect(reachedFriendWithinWindow(created, created - 1)).toBe(false);
    expect(reachedFriendWithinWindow(created, null)).toBe(false);
  });

  it("コホートは登録の日本時間の日付（UTC の日付をまたぐ）", () => {
    expect(cohortDay(created)).toBe("2026-12-05");
    expect(cohortDay(Date.parse("2026-12-05T15:00:00Z"))).toBe("2026-12-06");
  });

  it("窓が閉じる前は「未到達」と決めない（pending）。閉じたら決まる", () => {
    expect(windowClosed(created, kpiWindowEnd(created) - 1)).toBe(false);
    expect(windowClosed(created, kpiWindowEnd(created))).toBe(true);
    const users = [{ createdAt: created, firstFriendAt: null, signupSrc: "instagram", withdrawn: false }];
    expect(cohortRows(users, kpiWindowEnd(created) - 1)).toEqual([{ day: "2026-12-05", src: "instagram", signups: 1, reached: 0, pending: 1 }]);
    expect(cohortRows(users, kpiWindowEnd(created))).toEqual([{ day: "2026-12-05", src: "instagram", signups: 1, reached: 0, pending: 0 }]);
  });

  it("人ごとに1回（複数の友達でも1人）。来た元ごと。未分類は unknown。退会した人は除く", () => {
    const now = created + 200 * H;
    const rows = cohortRows(
      [
        { createdAt: created, firstFriendAt: created + H, signupSrc: "instagram", withdrawn: false },
        { createdAt: created + 1, firstFriendAt: created + 170 * H, signupSrc: "instagram", withdrawn: false },
        { createdAt: created + 2, firstFriendAt: null, signupSrc: null, withdrawn: false },
        { createdAt: created + 3, firstFriendAt: created + H, signupSrc: "instagram", withdrawn: true },
      ],
      now,
    );
    expect(rows).toEqual([
      { day: "2026-12-05", src: "instagram", signups: 2, reached: 1, pending: 0 },
      { day: "2026-12-05", src: "unknown", signups: 1, reached: 0, pending: 0 },
    ]);
  });
});
