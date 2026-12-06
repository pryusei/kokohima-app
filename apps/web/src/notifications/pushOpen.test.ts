import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { goBack } from "../router";
import { handlePushOpenMessage, startPushOpenListener } from "./pushOpen";

// プッシュを押したとき、開いている窓の中で行き先へ移る（docs/specs/T-104-push-open-target.md「2.」「テスト計画」）

const INVITE = "00000000-0000-4000-8000-000000000001";

beforeEach(() => {
  window.history.replaceState(null, "", "/availability");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** Service Worker からの知らせを受け取れるブラウザのふり */
function stubServiceWorker() {
  const container = new EventTarget() as EventTarget & { startMessages: ReturnType<typeof vi.fn> };
  container.startMessages = vi.fn();
  vi.stubGlobal("navigator", { ...navigator, serviceWorker: container });
  const send = (data: unknown) => container.dispatchEvent(new MessageEvent("message", { data }));
  return { container, send };
}

describe("プッシュの行き先へ移る", () => {
  it("Service Worker の知らせで、履歴に足して（再読み込みせずに）行き先へ移る。外から開いた扱いで、閉じると fallback へ", () => {
    const { container, send } = stubServiceWorker();
    startPushOpenListener();
    expect(container.startMessages).toHaveBeenCalled();

    send({ type: "kokohima:open", path: `/invites/${INVITE}` });
    expect(window.location.pathname).toBe(`/invites/${INVITE}`);
    expect((window.history.state as { inApp?: boolean } | null)?.inApp).toBeUndefined();
    goBack("/invites");
    expect(window.location.pathname).toBe("/invites");

    send({ type: "kokohima:open", path: "/settings/account?from=new_login" });
    expect(window.location.pathname + window.location.search).toBe("/settings/account?from=new_login");
  });

  it("決めた形でない行き先・知らない知らせでは移らない", () => {
    const push = vi.spyOn(window.history, "pushState");
    for (const data of [
      null,
      "x",
      { type: "other", path: "/invites" },
      { type: "kokohima:open" },
      { type: "kokohima:open", path: "https://evil.example/invites" },
      { type: "kokohima:open", path: "//evil.example/invites" },
      { type: "kokohima:open", path: "/settings" },
      { type: "kokohima:open", path: "/invites/a/b" },
    ]) {
      handlePushOpenMessage(data);
    }
    expect(push).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe("/availability");
    push.mockRestore();
  });

  it("Service Worker に聞かれたら（ping）、渡された口に答える。画面は移らない", async () => {
    const push = vi.spyOn(window.history, "pushState");
    const channel = new MessageChannel();
    const answered = new Promise((resolve) => (channel.port1.onmessage = (e) => resolve(e.data)));
    handlePushOpenMessage({ type: "kokohima:ping" }, [channel.port2]);
    await expect(answered).resolves.toEqual({ type: "kokohima:ping" });
    expect(push).not.toHaveBeenCalled();
    channel.port1.close();
    // 口がなくても落ちない
    handlePushOpenMessage({ type: "kokohima:ping" });
    push.mockRestore();
  });

  it("今と同じ画面なら、履歴を増やさない", () => {
    window.history.replaceState(null, "", `/invites/${INVITE}`);
    const push = vi.spyOn(window.history, "pushState");
    handlePushOpenMessage({ type: "kokohima:open", path: `/invites/${INVITE}` });
    expect(push).not.toHaveBeenCalled();
    push.mockRestore();
  });

  it("iOS のアプリの中では聞かない（Service Worker を登録しないため）", () => {
    const { container } = stubServiceWorker();
    const add = vi.spyOn(container, "addEventListener");
    vi.stubEnv("MODE", "app");
    startPushOpenListener();
    expect(add).not.toHaveBeenCalled();
    expect(container.startMessages).not.toHaveBeenCalled();
  });
});
