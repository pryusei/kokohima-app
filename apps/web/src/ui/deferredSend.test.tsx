import { act, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BottomSheet } from "./BottomSheet";
import { UNDONE_TEXT, useDeferredSend, type DeferredSend } from "./deferredSend";
import { DEFERRED_SEND_MS, ResultBandProvider, useResultBand, type BandHandle, type BandMessage, type Deferred } from "./ResultBand";

// 断りを5秒待ってから送る（docs/specs/T-106-undo-decline.md）。結果の帯（ResultBand）と、画面から使う useDeferredSend

let showBand: (m: BandMessage & Deferred) => BandHandle = () => ({ flush: () => {} });
let deferBand: (m: DeferredSend) => void = () => {};

function Screen() {
  const show = useResultBand();
  const defer = useDeferredSend();
  useEffect(() => {
    showBand = show;
    deferBand = defer;
  }, [show, defer]);
  return <p>画面</p>;
}

const band = () => screen.getByTestId("result-band");
const undoButton = () => screen.getByRole("button", { name: "取り消す" });
const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

function renderBand(children = <Screen />) {
  return render(<ResultBandProvider>{children}</ResultBandProvider>);
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("送るのを待つ帯（ResultBand の commit）", () => {
  it("5秒たつまで送らず、5秒で1回だけ送って帯を閉じる", () => {
    renderBand();
    const commit = vi.fn();
    act(() => void showBand({ text: "やっぱり難しいにしました", undo: () => {}, commit }));
    expect(band()).toHaveTextContent("やっぱり難しいにしました");
    expect(undoButton()).toBeVisible();
    advance(DEFERRED_SEND_MS - 1);
    expect(commit).not.toHaveBeenCalled();
    advance(1);
    expect(commit).toHaveBeenCalledTimes(1);
    advance(DEFERRED_SEND_MS * 3);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(band()).toBeEmptyDOMElement();
  });

  it("「取り消す」を押したら送らない（時間がたっても、次の帯が来ても）", () => {
    renderBand();
    const commit = vi.fn();
    const undo = vi.fn();
    act(() => void showBand({ text: "今回は難しいにしました", undo, commit }));
    advance(DEFERRED_SEND_MS - 1);
    fireEvent.click(undoButton());
    expect(undo).toHaveBeenCalledTimes(1);
    advance(DEFERRED_SEND_MS * 3);
    act(() => void showBand({ text: "連携しました" }));
    window.dispatchEvent(new Event("pagehide"));
    expect(commit).not.toHaveBeenCalled();
  });

  it("次の帯が来たら、待っていたものはその場で送る", () => {
    renderBand();
    const commit = vi.fn();
    act(() => void showBand({ text: "見送りにしました", undo: () => {}, commit }));
    act(() => void showBand({ text: "10/10（土） 夜をここ暇にしました", undo: () => {} }));
    expect(commit).toHaveBeenCalledTimes(1);
    advance(DEFERRED_SEND_MS * 3);
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it("画面が隠れたら（pagehide・visibilitychange）、待たずにその場で送る", () => {
    renderBand();
    const first = vi.fn();
    act(() => void showBand({ text: "やっぱり難しいにしました", undo: () => {}, commit: first }));
    act(() => void window.dispatchEvent(new Event("pagehide")));
    expect(first).toHaveBeenCalledTimes(1);

    const second = vi.fn();
    act(() => void showBand({ text: "今回は難しいにしました", undo: () => {}, commit: second }));
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    expect(second).toHaveBeenCalledTimes(1);
    // 送ったあとの「取り消す」は何もしない（送ったものは戻さない）
    const undo = vi.fn();
    act(() => void showBand({ text: "見送りにしました", undo, commit: vi.fn() }));
    act(() => void window.dispatchEvent(new Event("pagehide")));
    if (screen.queryByRole("button", { name: "取り消す" })) fireEvent.click(undoButton());
    expect(undo).not.toHaveBeenCalled();
    advance(DEFERRED_SEND_MS * 3);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("シートを開いて帯を閉じたら、その場で送る（取り消せなくなるため）", () => {
    function OpenSheet() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <Screen />
          <button type="button" onClick={() => setOpen(true)}>
            開く
          </button>
          {open && (
            <BottomSheet title="カレンダー" label="カレンダー" onClose={() => setOpen(false)}>
              <p>中身</p>
            </BottomSheet>
          )}
        </>
      );
    }
    renderBand(<OpenSheet />);
    const commit = vi.fn();
    act(() => void showBand({ text: "やっぱり難しいにしました", undo: () => {}, commit }));
    fireEvent.click(screen.getByRole("button", { name: "開く" }));
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it("フォーカスがある間は送らず、離れてから5秒で送る。指やマウスを乗せているだけでは待たない", () => {
    renderBand();
    const hovered = vi.fn();
    act(() => void showBand({ text: "今回は難しいにしました", undo: () => {}, commit: hovered }));
    fireEvent.pointerEnter(screen.getByText("今回は難しいにしました").parentElement as HTMLElement);
    advance(DEFERRED_SEND_MS);
    expect(hovered).toHaveBeenCalledTimes(1);

    const commit = vi.fn();
    act(() => void showBand({ text: "やっぱり難しいにしました", undo: () => {}, commit }));
    fireEvent.focus(undoButton());
    advance(DEFERRED_SEND_MS * 3);
    expect(commit).not.toHaveBeenCalled();
    fireEvent.blur(undoButton());
    advance(DEFERRED_SEND_MS - 1);
    expect(commit).not.toHaveBeenCalled();
    advance(1);
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it("返した flush は、まだ送っていなければその場で送って帯を閉じる。2回目は何もしない", () => {
    renderBand();
    const commit = vi.fn();
    let handle: BandHandle = { flush: () => {} };
    act(() => {
      handle = showBand({ text: "やっぱり難しいにしました", undo: () => {}, commit });
    });
    act(() => handle.flush());
    act(() => handle.flush());
    advance(DEFERRED_SEND_MS * 3);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(band()).toBeEmptyDOMElement();
  });

  it("帯の色は今の帯と同じ（赤やエラー色を使わない）", () => {
    renderBand();
    act(() => void showBand({ text: "やっぱり難しいにしました", undo: () => {}, commit: () => {} }));
    expect(band().innerHTML).not.toMatch(/red|rose|danger|error/);
    expect(band().innerHTML).toContain("bg-ink");
  });
});

describe("useDeferredSend", () => {
  it("押したら帯に一文と「取り消す」を出し、5秒後に1回だけ送る", () => {
    renderBand();
    const send = vi.fn();
    act(() => deferBand({ text: "やっぱり難しいにしました", send, undo: () => {} }));
    expect(band()).toHaveTextContent("やっぱり難しいにしました");
    expect(undoButton()).toBeVisible();
    advance(DEFERRED_SEND_MS - 1);
    expect(send).not.toHaveBeenCalled();
    advance(1);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("「取り消す」で見た目を戻し「元に戻しました」を出す。送らない", () => {
    renderBand();
    const send = vi.fn();
    const undo = vi.fn();
    act(() => deferBand({ text: "今回は難しいにしました", send, undo }));
    fireEvent.click(undoButton());
    expect(undo).toHaveBeenCalledTimes(1);
    expect(band()).toHaveTextContent(UNDONE_TEXT);
    advance(DEFERRED_SEND_MS * 3);
    expect(send).not.toHaveBeenCalled();
  });

  it("画面を離れたら（使っている部品がなくなったら）、待たずにその場で送り、帯を閉じる", () => {
    function Toggle() {
      const [shown, setShown] = useState(true);
      return (
        <>
          {shown && <Screen />}
          <button type="button" onClick={() => setShown(false)}>
            離れる
          </button>
        </>
      );
    }
    renderBand(<Toggle />);
    const send = vi.fn();
    act(() => deferBand({ text: "見送りにしました", send, undo: () => {} }));
    fireEvent.click(screen.getByRole("button", { name: "離れる" }));
    expect(send).toHaveBeenCalledTimes(1);
    advance(DEFERRED_SEND_MS * 3);
    expect(send).toHaveBeenCalledTimes(1);
    expect(band()).toBeEmptyDOMElement();
  });

  it("帯がないところ（Provider の外）では、待たずにすぐ送る", () => {
    render(<Screen />);
    const send = vi.fn();
    act(() => deferBand({ text: "やっぱり難しいにしました", send, undo: () => {} }));
    expect(send).toHaveBeenCalledTimes(1);
  });
});
