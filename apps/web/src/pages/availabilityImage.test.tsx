import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { ShareImageSheet } from "../availability/ShareImageSheet";
import { json, mockFetch, renderApp, tokenBody, type Route } from "../test/helpers";

// ここ暇タブの「画像でシェア」（docs/specs/T-79-availability-image.md「テスト計画」）。
// jsdom には canvas がないので、getContext と toDataURL を偽にする。今日は 10/10（土）、東京の 09:00

const presetsBody = {
  day: { start: "11:00", end: "15:00", label: "day" as const },
  evening: { start: "16:00", end: "19:00", label: "evening" as const },
  night: { start: "19:00", end: "23:00", label: "night" as const },
};
const empty = json({ items: [], nextCursor: null });
const manual = {
  source: "manual",
  id: "33333333-3333-4333-8333-333333333333",
  date: null,
  startsAt: "2026-10-10T10:00:00.000Z",
  endsAt: "2026-10-10T14:00:00.000Z",
  label: "night",
  presetLabel: "night",
};
const repeated = {
  source: "recurrence",
  id: "44444444-4444-4444-8444-444444444444",
  date: "2026-10-11",
  startsAt: "2026-10-11T02:00:00.000Z",
  endsAt: "2026-10-11T06:00:00.000Z",
  label: "day",
  presetLabel: "day",
};
const nextWeek = { ...manual, id: "55555555-5555-4555-8555-555555555555", startsAt: "2026-10-18T10:00:00.000Z", endsAt: "2026-10-18T14:00:00.000Z" };

let texts: string[] = [];

function fakeCanvas() {
  texts = [];
  const ctx = new Proxy(
    { fillText: (t: string) => texts.push(t) },
    { get: (target, key) => (key in target ? target[key as "fillText"] : () => {}), set: () => true },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => ctx) as unknown as HTMLCanvasElement["getContext"]);
  // "png" を base64 にしたもの（imageCanvas.ts の canvasToPng が Blob に直す）
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(() => "data:image/png;base64,cG5n");
}

function stubShare(share: (data: ShareData) => Promise<void>) {
  const fn = vi.fn(share);
  Object.defineProperty(navigator, "share", { value: fn, configurable: true });
  Object.defineProperty(navigator, "canShare", { value: () => true, configurable: true });
  return fn;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-10T00:00:00Z"));
  tokenStore.clear();
  fakeCanvas();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "share");
  Reflect.deleteProperty(navigator, "canShare");
});

const tab = (over: Record<string, Route | Route[]> = {}) => {
  window.history.replaceState(null, "", "/availability");
  return mockFetch({
    "/api/v1/auth/refresh": json(tokenBody()),
    "/api/v1/me/presets": json(presetsBody),
    "/api/v1/availabilities": json({ items: [manual, repeated, nextWeek], nextCursor: null }),
    "/api/v1/recurrence-rules": empty,
    "/api/v1/calendar/connections": json({ google: { status: "none", connectedAt: null } }),
    "/api/v1/wishes": empty,
    "/api/v1/wish-suggestions/quota": json({ limit: 0, remaining: 0 }),
    ...over,
  });
};

const openSheet = async () => {
  const user = userEvent.setup();
  const entry = await screen.findByRole("button", { name: "画像でシェア" });
  await waitFor(() => expect(entry).toBeEnabled());
  await user.click(entry);
  return { user, sheet: await screen.findByRole("dialog", { name: "画像でシェア" }) };
};

describe("入口", () => {
  it("凡例の行の右にあり、読み込む前は押せない", async () => {
    let release: () => void = () => {};
    const waiting = new Promise<void>((r) => (release = r));
    tab({
      "/api/v1/availabilities": async () => {
        await waiting;
        return json({ items: [manual], nextCursor: null })();
      },
    });
    renderApp();
    const entry = await screen.findByRole("button", { name: "画像でシェア" });
    expect(entry).toBeDisabled();
    expect(entry.parentElement?.textContent).toContain("くり返し");
    release();
    await waitFor(() => expect(entry).toBeEnabled());
  });
});

describe("シート", () => {
  it("見本（名前に週と灯ったマスの数）・一言・保存が出る。共有が使えない Web では「画像を保存」だけ", async () => {
    tab();
    renderApp();
    const { sheet } = await openSheet();
    const preview = await within(sheet).findByRole("img", { name: "画像の見本。10/10〜10/16 のここ暇 2つ" });
    expect(preview).toHaveAttribute("width", "1080");
    expect(preview).toHaveAttribute("height", "1920");
    expect(within(sheet).getByText("画像は送った先から転送されることがあり、「見せない」にした友達に届くこともあります")).toBeVisible();
    expect(within(sheet).queryByRole("button", { name: "共有する" })).toBeNull();
    await waitFor(() => expect(within(sheet).getByRole("button", { name: "画像を保存" })).not.toHaveAttribute("aria-disabled"));
    // 描いた文字は自分のここ暇とサービスの名前だけ
    expect(texts).toContain("10/10〜10/16 のここ暇");
    expect(texts).toContain(window.location.host);
    expect(texts.filter((t) => t === "暇")).toHaveLength(2);
  });

  it("形を替えると横長で描き直す", async () => {
    tab();
    renderApp();
    const { user, sheet } = await openSheet();
    await user.click(within(sheet).getByRole("button", { name: "横長（X）" }));
    expect(within(sheet).getByRole("button", { name: "横長（X）" })).toHaveAttribute("aria-pressed", "true");
    const preview = within(sheet).getByRole("img", { name: /画像の見本/ });
    await waitFor(() => expect(preview).toHaveAttribute("width", "1200"));
    expect(preview).toHaveAttribute("height", "630");
  });

  it("「次の7日」を押していれば、8〜14日めを画像にする", async () => {
    tab();
    renderApp();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "次の7日 ›" }));
    const { sheet } = await openSheet();
    expect(await within(sheet).findByRole("img", { name: "画像の見本。10/17〜10/23 のここ暇 1つ" })).toBeVisible();
  });

  it("灯ったマスがなければ、文と形の選択だけ", async () => {
    tab({ "/api/v1/availabilities": empty });
    renderApp();
    const { sheet } = await openSheet();
    expect(within(sheet).getByText("この7日にここ暇がありません。マスを押してここ暇を入れると、画像にできます")).toBeVisible();
    expect(within(sheet).getByRole("button", { name: "縦長（ストーリーズ）" })).toBeVisible();
    expect(within(sheet).queryByRole("img")).toBeNull();
    expect(within(sheet).queryByRole("button", { name: "画像を保存" })).toBeNull();
  });

  it("保存を押すと download 付きのリンクを押す。ストレージには書かない", async () => {
    tab();
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    URL.createObjectURL = vi.fn(() => "blob:http://localhost/1");
    URL.revokeObjectURL = vi.fn();
    const clicked: HTMLAnchorElement[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this);
    });
    try {
      renderApp();
      const { user, sheet } = await openSheet();
      const save = within(sheet).getByRole("button", { name: "画像を保存" });
      await waitFor(() => expect(save).not.toHaveAttribute("aria-disabled"));
      await user.click(save);
      expect(clicked.map((a) => a.download)).toEqual(["kokohima-2026-10-10.png"]);
      expect(setItem).not.toHaveBeenCalled();
    } finally {
      URL.createObjectURL = original.create;
      URL.revokeObjectURL = original.revoke;
    }
  });
});

describe("共有", () => {
  it("「共有する」で PNG のファイルだけを渡す（文・URL は付けない）。Web では「画像を保存」も出す", async () => {
    const share = stubShare(async () => {});
    tab();
    renderApp();
    const { user, sheet } = await openSheet();
    const button = within(sheet).getByRole("button", { name: "共有する" });
    expect(within(sheet).getByRole("button", { name: "画像を保存" })).toBeVisible();
    await waitFor(() => expect(button).not.toHaveAttribute("aria-disabled"));
    await user.click(button);
    expect(share).toHaveBeenCalledTimes(1);
    const data = share.mock.calls[0]?.[0] as ShareData;
    expect(Object.keys(data)).toEqual(["files"]);
    expect(data.files?.map((f) => [f.name, f.type])).toEqual([["kokohima-2026-10-10.png", "image/png"]]);
  });

  it("画像を作れなかったときは押しても送らず、静かな文を出す", async () => {
    vi.mocked(HTMLCanvasElement.prototype.toDataURL).mockImplementation(() => "data:,");
    const share = stubShare(async () => {});
    tab();
    renderApp();
    const { user, sheet } = await openSheet();
    const button = within(sheet).getByRole("button", { name: "共有する" });
    expect(button).toHaveAttribute("aria-disabled", "true");
    await user.click(button);
    expect(share).not.toHaveBeenCalled();
    expect(await within(sheet).findByText("画像を作れませんでした。")).toBeVisible();
  });

  it("共有の画面を閉じたときは何も出さず、ほかの失敗は静かな文", async () => {
    const share = stubShare(async () => {
      throw new DOMException("closed", "AbortError");
    });
    tab();
    renderApp();
    const { user, sheet } = await openSheet();
    const button = within(sheet).getByRole("button", { name: "共有する" });
    await waitFor(() => expect(button).not.toHaveAttribute("aria-disabled"));
    await user.click(button);
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(within(sheet).queryByText(/共有できませんでした/)).toBeNull();

    share.mockImplementation(async () => {
      throw new DOMException("no", "NotAllowedError");
    });
    await user.click(button);
    const message = await within(sheet).findByText("共有できませんでした。「画像を保存」から保存できます");
    expect(message.className).toMatch(/text-ink-muted/);
  });
});

describe("アプリの中（MODE === \"app\"）", () => {
  it("保存を出さず、共有だけ", async () => {
    vi.stubEnv("MODE", "app");
    stubShare(async () => {});
    render(
      <ShareImageSheet
        dates={["2026-10-10", "2026-10-11", "2026-10-12", "2026-10-13", "2026-10-14", "2026-10-15", "2026-10-16"]}
        today="2026-10-10"
        presets={presetsBody}
        items={[{ ...manual, freeNow: false }] as never}
        onClose={() => {}}
      />,
    );
    const sheet = await screen.findByRole("dialog", { name: "画像でシェア" });
    expect(within(sheet).getByRole("button", { name: "共有する" })).toBeVisible();
    expect(within(sheet).queryByRole("button", { name: "画像を保存" })).toBeNull();
    // 画像のサイトの名前は公開のオリジン
    await waitFor(() => expect(texts).toContain("kokohima.app"));
  });
});
