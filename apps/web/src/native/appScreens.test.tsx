import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { MeetupCalendarActions } from "../calendar/MeetupCalendarActions";
import { json, mockFetch, renderApp, tokenBody, waitForShellGone } from "../test/helpers";
import userEvent from "@testing-library/user-event";

// iOS のアプリの中の設定・通知の設定・カレンダーに追加（docs/specs/T-72-ios-app.md「3.」）。
// T-73 まではアプリでログインできないが、ログインしたあとの画面の違いをここで先に確かめる（更新だけを差し替える）

vi.mock("../auth/refresh", async (importOriginal) => {
  const original = await importOriginal<typeof import("../auth/refresh")>();
  return {
    ...original,
    refreshAccessToken: async () => {
      tokenStore.set("access-1", new Date(Date.now() + 10 * 60 * 1000).toISOString());
      return "ok" as const;
    },
  };
});

const me = { id: "6f1c1f9e-6c2a-4c55-9b7e-2d1f0b0c4a11", displayName: "ゆう", avatarUrl: null };

beforeEach(() => {
  tokenStore.clear();
  vi.stubEnv("MODE", "app");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("アプリの中の設定", () => {
  it("設定のトップに「アプリとして使う」を出さない", async () => {
    window.history.replaceState(null, "", "/settings");
    mockFetch({
      "/api/v1/auth/refresh": json(tokenBody()),
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/me": json(me),
      "/api/v1/calendar/connections": json({ google: null }),
    });
    renderApp();
    await waitForShellGone();
    expect(await screen.findByRole("link", { name: /お知らせの設定/ })).toBeVisible();
    expect(screen.getByRole("link", { name: /プライバシー ポリシー/ })).toBeVisible();
    expect(screen.queryByRole("link", { name: /アプリとして使う/ })).toBeNull();
  });

  it("/settings/install を開くと、設定のトップに置き換える", async () => {
    window.history.replaceState(null, "", "/settings/install");
    mockFetch({
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/me": json(me),
      "/api/v1/calendar/connections": json({ google: null }),
    });
    renderApp();
    await waitFor(() => expect(window.location.pathname).toBe("/settings"));
    expect(await screen.findByRole("heading", { name: "設定", level: 1 })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "アプリとして使う" })).toBeNull();
  });

  it("通知の設定：プッシュの購読の操作を出さず、案内を出す（エラー色にしない）", async () => {
    window.history.replaceState(null, "", "/settings/notifications");
    mockFetch({
      "/api/v1/notifications/unread-count": json({ count: 0 }),
      "/api/v1/me/notification-preferences": json({
        invites: true,
        broadcasts: true,
        meetups: true,
        friends: true,
        calendar: true,
        lockScreen: "hidden",
      }),
    });
    renderApp();
    expect(await screen.findByText("アプリの通知は、次の更新で使えるようになります。メールでは届きます")).toBeVisible();
    expect(screen.queryByRole("button", { name: /プッシュ通知を受け取る/ })).toBeNull();
    expect(screen.queryByRole("link", { name: "追加の方法" })).toBeNull();
  });
});

describe("アプリの中の友達になった直後の画面（/welcome）", () => {
  it("お知らせを受け取るの欄に、ホーム画面に追加する案内と購読のボタンを出さず、案内の一文を出す", async () => {
    window.history.replaceState(null, "", "/welcome");
    mockFetch({
      "/api/v1/me": json(me),
      "/api/v1/me/presets": json({
        day: { start: "11:00", end: "15:00", label: "day" },
        evening: { start: "16:00", end: "19:00", label: "evening" },
        night: { start: "19:00", end: "23:00", label: "night" },
      }),
      "/api/v1/me/notification-preferences": json({
        invites: true,
        broadcasts: true,
        meetups: true,
        friends: true,
        calendar: true,
        lockScreen: "hidden",
      }),
    });
    renderApp();
    expect(await screen.findByRole("heading", { name: "お知らせを受け取る" })).toBeVisible();
    expect(screen.getByText("アプリの通知は、次の更新で使えるようになります。メールでは届きます")).toBeVisible();
    expect(screen.queryByRole("link", { name: /ホーム画面に追加/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "お知らせを受け取る" })).toBeNull();
  });
});

describe("アプリの中のカレンダーに追加", () => {
  it("Google カレンダーの追加の URL を公開のオリジンで作る", async () => {
    const meetup = {
      id: "55555555-5555-4555-8555-555555555555",
      startsAt: "2099-10-11T10:00:00.000Z",
      endsAt: "2099-10-11T14:00:00.000Z",
      status: "confirmed" as const,
      participants: [],
      area: null,
      message: null,
      url: null,
      linkPreview: null,
      directInviteId: null,
      broadcastId: null,
      createdAt: "2026-10-10T00:00:00.000Z",
    };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MeetupCalendarActions meetup={meetup} />
      </QueryClientProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "カレンダーに追加" }));
    const href = screen.getByRole("link", { name: "Googleカレンダーに追加" }).getAttribute("href") ?? "";
    const details = new URL(href).searchParams.get("details") ?? "";
    expect(details).toContain("https://kokohima.app/meetups/55555555-5555-4555-8555-555555555555");
    expect(details).not.toContain(window.location.origin);
  });
});
