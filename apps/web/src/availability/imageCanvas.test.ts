import { afterEach, describe, expect, it, vi } from "vitest";
import { canvasToPng, dataUrlToBlob } from "./imageCanvas";

// canvas を PNG にする（docs/specs/T-79-availability-image.md 決めたこと1）。toBlob は使わない

afterEach(() => vi.restoreAllMocks());

describe("dataUrlToBlob", () => {
  it("base64 の data: URL を、その型の Blob に直す", async () => {
    const blob = dataUrlToBlob("data:image/png;base64,cG5n", "image/png");
    expect(blob?.type).toBe("image/png");
    expect(await blob?.text()).toBe("png");
  });

  it("型が違う・base64 でない・空の data: URL は null", () => {
    expect(dataUrlToBlob("data:image/jpeg;base64,cG5n", "image/png")).toBeNull();
    expect(dataUrlToBlob("data:image/png,png", "image/png")).toBeNull();
    expect(dataUrlToBlob("data:,", "image/png")).toBeNull();
  });
});

describe("canvasToPng", () => {
  it("toDataURL で作り、toBlob は呼ばない（ブラウザの手が空くのを待たない）", async () => {
    const canvas = document.createElement("canvas");
    vi.spyOn(canvas, "toDataURL").mockReturnValue("data:image/png;base64,cG5n");
    const toBlob = vi.spyOn(canvas, "toBlob");
    const blob = await canvasToPng(canvas);
    expect(await blob?.text()).toBe("png");
    expect(toBlob).not.toHaveBeenCalled();
  });

  it("toDataURL が投げたら null", async () => {
    const canvas = document.createElement("canvas");
    vi.spyOn(canvas, "toDataURL").mockImplementation(() => {
      throw new Error("tainted");
    });
    expect(await canvasToPng(canvas)).toBeNull();
  });
});
