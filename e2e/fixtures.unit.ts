import type { Page } from "@playwright/test";
import { describe, expect, it, vi } from "vitest";
import { sheetsAtRest, waitForSheetMotion } from "./fixtures";

// シートが動いている間は操作しない（docs/specs/T-30-ci-review.md「5-2.」）

const root = (...animations: number[]) => {
  const querySelectorAll = vi.fn(() => animations.map((n) => ({ getAnimations: () => Array.from({ length: n }) })));
  return { querySelectorAll };
};

describe("sheetsAtRest", () => {
  it("シート（role=\"dialog\"）がないとき・どのシートにも動きがないときは true", () => {
    expect(sheetsAtRest(root())).toBe(true);
    expect(sheetsAtRest(root(0, 0))).toBe(true);
  });

  it("どれか1つでも動いている（入る・出る・差し替えの動きの途中）なら false", () => {
    expect(sheetsAtRest(root(1))).toBe(false);
    expect(sheetsAtRest(root(0, 1))).toBe(false);
  });

  it("シートだけを見る（中の部品の動きは見ない）", () => {
    const r = root(0);
    sheetsAtRest(r);
    expect(r.querySelectorAll).toHaveBeenCalledWith('[role="dialog"]');
  });
});

describe("waitForSheetMotion", () => {
  const fakePage = () => {
    const last = { selector: "dialog >> nth=-1" };
    const page = {
      getByRole: vi.fn(() => ({ last: () => last })),
      addLocatorHandler: vi.fn(async () => {}),
      waitForFunction: vi.fn(async () => {}),
    };
    return { page, last };
  };

  it("シートが見えていたら、操作の前に動きが終わるのを待つ。待ったあとシートが消えるのは待たない（noWaitAfter）", async () => {
    const { page, last } = fakePage();
    await waitForSheetMotion(page as unknown as Page);
    expect(page.getByRole).toHaveBeenCalledWith("dialog");
    expect(page.addLocatorHandler).toHaveBeenCalledWith(last, expect.any(Function), { noWaitAfter: true });

    const handler = (page.addLocatorHandler.mock.calls[0] as unknown[])[1] as () => Promise<void>;
    await handler();
    expect(page.waitForFunction).toHaveBeenCalledWith(sheetsAtRest, undefined);
  });
});
