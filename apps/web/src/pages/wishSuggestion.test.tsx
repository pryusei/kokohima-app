import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { json, mockFetch, renderApp, tokenBody } from "../test/helpers";
import { parseSseChunk } from "../wish/suggest";

// 行きたいの「お店をつなぐ」（docs/specs/T-76-wish-connect-place.md「画面」「テスト計画」）

const empty = json({ items: [], nextCursor: null });
const presets = json({
  day: { start: "11:00", end: "15:00", label: "day" },
  evening: { start: "16:00", end: "19:00", label: "evening" },
  night: { start: "19:00", end: "23:00", label: "night" },
});
const candidate = (n: number, over: { kind?: string | null; area?: string | null } = {}) => ({
  placeName: `店${n}`,
  url: `https://shop${n}.example/menu`,
  kind: "カフェ",
  area: n === 2 ? "代官山" : null,
  ...over,
});

beforeEach(() => {
  tokenStore.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Routes = Parameters<typeof mockFetch>[0];

const quota = (remaining: number, limit = 5) => json({ remaining, limit });

/** ストリームの応答。chunks を1つずつ流す */
function sseResponse(chunks: string[]) {
  const encoder = new TextEncoder();
  return () =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (const c of chunks) controller.enqueue(encoder.encode(c));
          controller.close();
        },
      }),
      { status: 200, headers: { "Content-Type": "text/event-stream; charset=utf-8" } },
    );
}
const ev = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
const three = sseResponse([ev("result", { candidates: [candidate(1), candidate(2), candidate(3, { kind: null })] })]);

const availabilityTab = (over: Routes = {}) => {
  window.history.replaceState(null, "", "/availability");
  return mockFetch({
    "/api/v1/auth/refresh": json(tokenBody()),
    "/api/v1/me/presets": presets,
    "/api/v1/availabilities": empty,
    "/api/v1/recurrence-rules": empty,
    "/api/v1/calendar/connections": json({ google: { status: "none", connectedAt: null } }),
    "/api/v1/wishes": empty,
    "/api/v1/friends": json({ items: [], nextCursor: null }),
    "/api/v1/wish-suggestions/quota": quota(4),
    "/api/v1/wish-suggestions": three,
    ...over,
  });
};

async function openSheet() {
  renderApp();
  await userEvent.click(await screen.findByRole("button", { name: "＋ 行きたいを置く" }));
  return screen.findByRole("dialog", { name: "行きたいを置く" });
}

async function searchFor(dialog: HTMLElement, message = "渋谷で夜カフェ行きたい") {
  await userEvent.type(within(dialog).getByLabelText("ひとこと"), message);
  await userEvent.click(await within(dialog).findByRole("button", { name: "探す" }));
}

describe("部品", () => {
  it("SSE の本文を、途中で切れた分を残してイベントに分ける。コメントの行は捨てる", () => {
    const { events, rest } = parseSseChunk(`: keep-alive\n\n${ev("progress", { stage: "searching" })}event: result\ndata: {"cand`);
    expect(events).toEqual([{ event: "progress", data: '{"stage":"searching"}' }]);
    expect(rest).toBe('event: result\ndata: {"cand');
  });
});

describe("入口", () => {
  it("行きたいの欄に「AIでお店を探す」のカードは出ない", async () => {
    availabilityTab();
    renderApp();
    expect(await screen.findByRole("button", { name: "＋ 行きたいを置く" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "AIでお店を探す" })).toBeNull();
  });

  it("limit が0（設定がない）なら、お店の欄は今のリンクの入力欄だけ", async () => {
    availabilityTab({ "/api/v1/wish-suggestions/quota": quota(0, 0) });
    const dialog = await openSheet();
    expect(await within(dialog).findByLabelText("リンク（任意）")).toBeVisible();
    expect(within(dialog).queryByText("お店をつなぐ")).toBeNull();
  });
});

describe("お店をつなぐ", () => {
  it("はじめ：欄の並びはひとこと → エリア → お店。ひとことが空なら「探す」を押せない。残りが3回以上なら回数を出さない", async () => {
    availabilityTab();
    const dialog = await openSheet();
    expect(await within(dialog).findByText("お店をつなぐ")).toBeVisible();
    expect(within(dialog).getByText("探すと、ひとことと入れたエリアだけをAIに渡します")).toBeVisible();
    const labels = within(dialog)
      .getAllByText(/^(ひとこと|エリア（任意）|お店)$/)
      .map((el) => el.textContent);
    expect(labels).toEqual(["ひとこと", "エリア（任意）", "お店"]);
    expect(within(dialog).getByRole("button", { name: "探す" })).toBeDisabled();
    expect(within(dialog).queryByText(/今日はあと/)).toBeNull();
    expect(within(dialog).queryByText("候補から入れました。直してから置けます。")).toBeNull();
    await userEvent.type(within(dialog).getByLabelText("ひとこと"), "宇田川カフェ行きたい");
    expect(within(dialog).getByRole("button", { name: "探す" })).toBeEnabled();
  });

  it("残りが2回なら回数を出す", async () => {
    availabilityTab({ "/api/v1/wish-suggestions/quota": quota(2) });
    const dialog = await openSheet();
    expect(await within(dialog).findByText("今日はあと2回探せます")).toBeVisible();
  });

  it("残りが0回なら押せず、「今日はもう探せません」と URL の入力欄", async () => {
    availabilityTab({ "/api/v1/wish-suggestions/quota": quota(0) });
    const dialog = await openSheet();
    await userEvent.type(within(dialog).getByLabelText("ひとこと"), "宇田川カフェ行きたい");
    expect(await within(dialog).findByText("今日はもう探せません。明日またお試しください")).toBeVisible();
    expect(within(dialog).getByRole("button", { name: "探す" })).toBeDisabled();
    expect(within(dialog).getByLabelText("リンク（任意）")).toBeVisible();
  });

  it("進み具合を出し、候補を出す。送るのはひとこととエリアだけ。選ぶとリンクとエリアが入り、ひとことは変わらない。候補をストレージに置かない", async () => {
    let releaseChoosing = () => {};
    const holdChoosing = new Promise<void>((r) => (releaseChoosing = r));
    let release = () => {};
    const hold = new Promise<void>((r) => (release = r));
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const { calls } = availabilityTab({
      "/api/v1/wish-suggestions": () => {
        const encoder = new TextEncoder();
        const body = new ReadableStream<Uint8Array>({
          async start(controller) {
            controller.enqueue(encoder.encode(ev("progress", { stage: "searching" })));
            await holdChoosing;
            controller.enqueue(encoder.encode(ev("progress", { stage: "choosing" })));
            await hold;
            controller.enqueue(encoder.encode(ev("result", { candidates: [candidate(1), candidate(2), candidate(3, { kind: null })] })));
            controller.close();
          },
        });
        return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream; charset=utf-8" } });
      },
    });
    const dialog = await openSheet();
    await searchFor(dialog);
    expect(await within(dialog).findByText("Webで探しています")).toBeVisible();
    // 探している間も、ほかの欄は書ける
    expect(within(dialog).getByLabelText("エリア（任意）")).toBeEnabled();
    releaseChoosing();
    expect(await within(dialog).findByText("お店を選んでいます")).toBeVisible();
    expect(within(dialog).queryByRole("button", { name: "探す" })).toBeNull();
    release();

    const list = await within(dialog).findByRole("list", { name: "どのお店？" });
    expect(within(list).getAllByRole("button", { name: /をつなぐ/ })).toHaveLength(3);
    expect(within(list).getByRole("button", { name: "店2をつなぐ（カフェ・代官山）" })).toBeVisible();
    expect(within(list).getByRole("button", { name: "店3をつなぐ" })).toBeVisible();
    expect(within(list).getByRole("link", { name: "店1のページを開く" })).toHaveAttribute("href", "https://shop1.example/menu");
    expect(within(list).getByRole("button", { name: "どれでもない" })).toBeVisible();
    expect(within(dialog).getByText("AIがWebで探しました。リンク先で確かめてください。")).toBeVisible();
    const post = calls.find((c) => c.url === "/api/v1/wish-suggestions");
    expect(JSON.parse(String(post?.init.body))).toEqual({ message: "渋谷で夜カフェ行きたい", area: null });

    await userEvent.click(within(list).getByRole("button", { name: "店2をつなぐ（カフェ・代官山）" }));
    expect(within(dialog).queryByRole("list", { name: "どのお店？" })).toBeNull();
    expect(within(dialog).getByRole("link", { name: "店2" })).toHaveAttribute("href", "https://shop2.example/menu");
    expect(within(dialog).getByLabelText("エリア（任意）")).toHaveValue("代官山");
    expect(within(dialog).getByLabelText("ひとこと")).toHaveValue("渋谷で夜カフェ行きたい");
    expect(setItem).not.toHaveBeenCalled();
  });

  it("本人が入れたエリアは上書きせず、探す条件として送る", async () => {
    const { calls } = availabilityTab();
    const dialog = await openSheet();
    await userEvent.type(within(dialog).getByLabelText("エリア（任意）"), "渋谷");
    await searchFor(dialog);
    await userEvent.click(await within(dialog).findByRole("button", { name: "店2をつなぐ（カフェ・代官山）" }));
    expect(within(dialog).getByLabelText("エリア（任意）")).toHaveValue("渋谷");
    const post = calls.find((c) => c.url === "/api/v1/wish-suggestions");
    expect(JSON.parse(String(post?.init.body))).toEqual({ message: "渋谷で夜カフェ行きたい", area: "渋谷" });
  });

  it("「選び直す」は同じ候補に戻り、もう一度は呼ばない。候補から入れたエリアは入れ直す。「外す」でリンクが空になる", async () => {
    const { calls } = availabilityTab();
    const dialog = await openSheet();
    await searchFor(dialog);
    await userEvent.click(await within(dialog).findByRole("button", { name: "店2をつなぐ（カフェ・代官山）" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "選び直す" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "店1をつなぐ（カフェ）" }));
    expect(calls.filter((c) => c.url === "/api/v1/wish-suggestions")).toHaveLength(1);
    expect(within(dialog).getByRole("link", { name: "店1" })).toBeVisible();
    expect(within(dialog).getByLabelText("エリア（任意）")).toHaveValue("");
    await userEvent.click(within(dialog).getByRole("button", { name: "外す" }));
    expect(within(dialog).queryByRole("link", { name: "店1" })).toBeNull();
    expect(within(dialog).getByText("お店をつなぐ")).toBeVisible();
    await userEvent.click(within(dialog).getByRole("button", { name: "URLを貼る" }));
    expect(within(dialog).getByLabelText("リンク（任意）")).toHaveValue("");
  });

  it("本人が書き換えたエリアは、選び直しても上書きしない。つながったお店の枠に緑青（成立の色）を使わない", async () => {
    availabilityTab();
    const dialog = await openSheet();
    await searchFor(dialog);
    await userEvent.click(await within(dialog).findByRole("button", { name: "店2をつなぐ（カフェ・代官山）" }));
    const box = within(dialog).getByRole("link", { name: "店2" }).parentElement as HTMLElement;
    expect(box.className).not.toMatch(/\b(?:bg|text|border)-(?:meet|on-meet|meet-soft|meet-ink)\b/);
    const areaInput = within(dialog).getByLabelText("エリア（任意）");
    await userEvent.clear(areaInput);
    await userEvent.type(areaInput, "恵比寿");
    await userEvent.click(within(dialog).getByRole("button", { name: "選び直す" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "店1をつなぐ（カフェ）" }));
    expect(areaInput).toHaveValue("恵比寿");
  });

  it("「外す」のあとにもう一度探して別のお店を選んでも、前の回で入ったエリアは上書きしない", async () => {
    availabilityTab();
    const dialog = await openSheet();
    await searchFor(dialog);
    await userEvent.click(await within(dialog).findByRole("button", { name: "店2をつなぐ（カフェ・代官山）" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "外す" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "探す" }));
    await userEvent.click(await within(dialog).findByRole("button", { name: "店1をつなぐ（カフェ）" }));
    expect(within(dialog).getByLabelText("エリア（任意）")).toHaveValue("代官山");
  });

  it("選び直しの途中の「どれでもない」は、前に選んだお店のリンクも外す", async () => {
    availabilityTab();
    const dialog = await openSheet();
    await searchFor(dialog);
    await userEvent.click(await within(dialog).findByRole("button", { name: "店1をつなぐ（カフェ）" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "選び直す" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "どれでもない" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "URLを貼る" }));
    expect(within(dialog).getByLabelText("リンク（任意）")).toHaveValue("");
  });

  it("探している間と候補の一覧の間は、「URLを貼る」とリンクの欄を出さない", async () => {
    let release = () => {};
    const hold = new Promise<void>((r) => (release = r));
    availabilityTab({
      "/api/v1/wish-suggestions": () => {
        const encoder = new TextEncoder();
        const body = new ReadableStream<Uint8Array>({
          async start(controller) {
            await hold;
            controller.enqueue(encoder.encode(ev("result", { candidates: [candidate(1)] })));
            controller.close();
          },
        });
        return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream; charset=utf-8" } });
      },
    });
    const dialog = await openSheet();
    expect(await within(dialog).findByRole("button", { name: "URLを貼る" })).toBeVisible();
    await searchFor(dialog);
    expect(await within(dialog).findByText("お店を探しています")).toBeVisible();
    expect(within(dialog).queryByRole("button", { name: "URLを貼る" })).toBeNull();
    expect(within(dialog).queryByLabelText("リンク（任意）")).toBeNull();
    release();
    expect(await within(dialog).findByRole("list", { name: "どのお店？" })).toBeVisible();
    expect(within(dialog).queryByRole("button", { name: "URLを貼る" })).toBeNull();
    expect(within(dialog).queryByLabelText("リンク（任意）")).toBeNull();
  });

  it("「どれでもない」で、はじめの枠に戻る", async () => {
    availabilityTab();
    const dialog = await openSheet();
    await searchFor(dialog);
    await userEvent.click(await within(dialog).findByRole("button", { name: "どれでもない" }));
    expect(within(dialog).getByText("お店をつなぐ")).toBeVisible();
    expect(within(dialog).queryByRole("list", { name: "どのお店？" })).toBeNull();
  });

  it.each([
    ["0件", sseResponse([ev("progress", { stage: "searching" }), ev("result", { candidates: [] })])],
    ["result が来ないまま閉じた", sseResponse([ev("progress", { stage: "searching" })])],
    ["503", json({ type: "about:blank", title: "x", status: 503, code: "unavailable", requestId: "r" }, 503)],
    ["409", json({ type: "about:blank", title: "x", status: 409, code: "invalid_state", requestId: "r" }, 409)],
    ["400", json({ type: "about:blank", title: "x", status: 400, code: "validation_failed", requestId: "r" }, 400)],
  ])("%s：赤を使わない静かな「お店が見つかりませんでした」と、もう一度探す", async (_name, route) => {
    availabilityTab({ "/api/v1/wish-suggestions": route });
    const dialog = await openSheet();
    await searchFor(dialog);
    const title = await within(dialog).findByText("お店が見つかりませんでした");
    const box = title.parentElement!;
    expect(box.className).toMatch(/bg-quiet-bg/);
    expect(box.className).not.toMatch(/red|rose|error|warn/);
    expect(within(box).getByText("ひとことにお店の名前や駅を入れると見つかりやすくなります")).toBeVisible();
    expect(within(box).getByText("探せる回数には数えません")).toBeVisible();
    expect(within(box).getByRole("button", { name: "もう一度探す" })).toBeEnabled();
  });

  it("429 は「今日はもう探せません」。0回のときと同じく、押せない「探す」の枠を残す", async () => {
    availabilityTab({
      "/api/v1/wish-suggestions": json({ type: "about:blank", title: "x", status: 429, code: "rate_limited", requestId: "r" }, 429),
    });
    const dialog = await openSheet();
    await searchFor(dialog);
    expect(await within(dialog).findByText("今日はもう探せません。明日またお試しください")).toBeVisible();
    expect(within(dialog).getByLabelText("リンク（任意）")).toBeVisible();
    expect(within(dialog).getByRole("button", { name: "探す" })).toBeDisabled();
  });

  it("「やめる」でストリームを止めて、はじめの枠に戻る", async () => {
    let signal: AbortSignal | undefined;
    availabilityTab({
      "/api/v1/wish-suggestions": ({ init }) => {
        signal = init.signal ?? undefined;
        return new Promise<Response>(() => {});
      },
    });
    const dialog = await openSheet();
    await searchFor(dialog);
    expect(await within(dialog).findByText("お店を探しています")).toBeVisible();
    await userEvent.click(within(dialog).getByRole("button", { name: "やめる" }));
    await waitFor(() => expect(signal?.aborted).toBe(true));
    expect(within(dialog).getByText("お店をつなぐ")).toBeVisible();
    expect(within(dialog).queryByText("お店が見つかりませんでした")).toBeNull();
  });

  it("閉じたらストリームを止める", async () => {
    let signal: AbortSignal | undefined;
    availabilityTab({
      "/api/v1/wish-suggestions": ({ init }) => {
        signal = init.signal ?? undefined;
        return new Promise<Response>(() => {});
      },
    });
    const dialog = await openSheet();
    await searchFor(dialog);
    expect(await within(dialog).findByText("お店を探しています")).toBeVisible();
    await userEvent.click(within(dialog).getByRole("button", { name: "閉じる" }));
    await waitFor(() => expect(signal?.aborted).toBe(true));
  });

  it("「置く」を押したらストリームを止める", async () => {
    let signal: AbortSignal | undefined;
    availabilityTab({
      "/api/v1/wishes": ({ init }) =>
        init.method === "POST" ? new Promise<Response>(() => {}) : json({ items: [], nextCursor: null })(),
      "/api/v1/wish-suggestions": ({ init }) => {
        signal = init.signal ?? undefined;
        return new Promise<Response>(() => {});
      },
    });
    const dialog = await openSheet();
    await searchFor(dialog);
    expect(await within(dialog).findByText("お店を探しています")).toBeVisible();
    await userEvent.click(within(dialog).getByRole("button", { name: "置く" }));
    await waitFor(() => expect(signal?.aborted).toBe(true));
  });

  it("「置く」で止めたあと置くのに失敗しても、「探している」を残さず、はじめの枠に戻る", async () => {
    availabilityTab({
      "/api/v1/wishes": ({ init }) =>
        init.method === "POST"
          ? json({ type: "about:blank", title: "x", status: 409, code: "invalid_state", requestId: "r" }, 409)()
          : json({ items: [], nextCursor: null })(),
      "/api/v1/wish-suggestions": () => new Promise<Response>(() => {}),
    });
    const dialog = await openSheet();
    await searchFor(dialog);
    expect(await within(dialog).findByText("お店を探しています")).toBeVisible();
    await userEvent.click(within(dialog).getByRole("button", { name: "置く" }));
    expect(await within(dialog).findByText("お店をつなぐ")).toBeVisible();
    expect(within(dialog).queryByText("お店を探しています")).toBeNull();
    expect(within(dialog).getByRole("button", { name: "URLを貼る" })).toBeVisible();
  });
});

// T-47 の決まり（docs/specs/T-47-a11y.md「1.」「2.」「4.」「5.」）を、T-76 のお店の欄に当てる
describe("お店の欄のアクセシビリティ（T-47）", () => {
  it("候補のボタンの名前は見えている店名・ジャンル・エリアを含み、名前に入らないドメインは説明として読む。「開く」と店名のリンクは44px、「開く」は text-link", async () => {
    availabilityTab();
    const dialog = await openSheet();
    await searchFor(dialog);
    const list = await within(dialog).findByRole("list", { name: "どのお店？" });
    const button = within(list).getByRole("button", { name: "店2をつなぐ（カフェ・代官山）" });
    expect(button).toHaveAccessibleDescription("shop2.example");
    expect(within(list).getByRole("button", { name: "店3をつなぐ" })).toHaveAccessibleDescription("shop3.example");
    // 見えている店名・ジャンルとエリア・ドメインはそのまま出す
    expect(within(button).getByText("店2")).toBeVisible();
    expect(within(button).getByText("shop2.example")).toBeVisible();
    expect(within(button).getByText("カフェ・代官山")).toBeVisible();
    const open = within(list).getByRole("link", { name: "店2のページを開く" });
    expect(open.className).toMatch(/\bmin-h-11\b/);
    expect(open.className).toMatch(/\bmin-w-11\b/);
    expect(open.className).toMatch(/\btext-link\b/);

    await userEvent.click(button);
    const picked = within(dialog).getByRole("link", { name: "店2" });
    expect(picked.className).toMatch(/\bmin-h-11\b/);
    expect(picked.className).toMatch(/\bmin-w-11\b/);
  });

  it("押したボタンが消えたら、次の部品へフォーカスを移す（探す → やめる → 最初の候補 → 店名 → 選び直す → どれでもない → 探す）", async () => {
    let release = () => {};
    availabilityTab({
      "/api/v1/wish-suggestions": () => {
        const hold = new Promise<void>((r) => (release = r));
        const encoder = new TextEncoder();
        const body = new ReadableStream<Uint8Array>({
          async start(controller) {
            await hold;
            controller.enqueue(encoder.encode(ev("result", { candidates: [candidate(1), candidate(2)] })));
            controller.close();
          },
        });
        return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream; charset=utf-8" } });
      },
    });
    const dialog = await openSheet();
    await searchFor(dialog);
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "やめる" })).toHaveFocus());
    // 探し終えて「やめる」が消えたら、最初の候補へ
    release();
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "店1をつなぐ（カフェ）" })).toHaveFocus());
    await userEvent.click(within(dialog).getByRole("button", { name: "店2をつなぐ（カフェ・代官山）" }));
    expect(within(dialog).getByRole("link", { name: "店2" })).toHaveFocus();
    await userEvent.click(within(dialog).getByRole("button", { name: "選び直す" }));
    expect(within(dialog).getByRole("button", { name: "店1をつなぐ（カフェ）" })).toHaveFocus();
    await userEvent.click(within(dialog).getByRole("button", { name: "どれでもない" }));
    expect(within(dialog).getByRole("button", { name: "探す" })).toHaveFocus();
  });

  it("「やめる」「外す」のあとは「探す」、「URLを貼る」のあとはリンクの入力欄へ移す", async () => {
    let calls = 0;
    availabilityTab({
      "/api/v1/wish-suggestions": () => {
        calls += 1;
        return calls === 1 ? new Promise<Response>(() => {}) : three();
      },
    });
    const dialog = await openSheet();
    await searchFor(dialog);
    await userEvent.click(await within(dialog).findByRole("button", { name: "やめる" }));
    expect(within(dialog).getByRole("button", { name: "探す" })).toHaveFocus();
    await userEvent.click(within(dialog).getByRole("button", { name: "探す" }));
    await userEvent.click(await within(dialog).findByRole("button", { name: "店1をつなぐ（カフェ）" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "外す" }));
    expect(within(dialog).getByRole("button", { name: "探す" })).toHaveFocus();
    await userEvent.click(within(dialog).getByRole("button", { name: "URLを貼る" }));
    expect(within(dialog).getByLabelText("リンク（任意）")).toHaveFocus();
  });

  it("探し終えて見つからなかったら「もう一度探す」へ移す（「やめる」にフォーカスがあったとき）", async () => {
    availabilityTab({ "/api/v1/wish-suggestions": sseResponse([ev("result", { candidates: [] })]) });
    const dialog = await openSheet();
    await searchFor(dialog);
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "もう一度探す" })).toHaveFocus());
  });

  it("429 のあとは、押せない「探す」ではなくリンクの入力欄へ移す", async () => {
    availabilityTab({
      "/api/v1/wish-suggestions": json({ type: "about:blank", title: "x", status: 429, code: "rate_limited", requestId: "r" }, 429),
    });
    const dialog = await openSheet();
    await searchFor(dialog);
    await waitFor(() => expect(within(dialog).getByLabelText("リンク（任意）")).toHaveFocus());
  });
});
