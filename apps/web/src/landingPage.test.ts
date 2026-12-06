import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import landingHtml from "../landing.html?raw";

// 紹介のページの「実際の画面」「さわってみる」と輪の1行（docs/specs/T-78-landing-real-screens.md「テスト計画」）

const doc = new DOMParser().parseFromString(landingHtml, "text/html");
const section = (id: string) =>
  doc.getElementById(id)?.closest("section") as HTMLElement;

describe("紹介のページ（T-78）", () => {
  it("「実際の画面」に画像が2枚。同じオリジンの WebP で、alt・width・height・遅延読み込みがある", () => {
    const imgs = [...section("screens").querySelectorAll("img")];
    expect(imgs.map((i) => i.getAttribute("src"))).toEqual([
      "/landing/minna.webp",
      "/landing/week.webp",
    ]);
    for (const img of imgs) {
      expect(img.getAttribute("alt")?.length).toBeGreaterThan(10);
      expect(Number(img.getAttribute("width"))).toBeGreaterThan(0);
      expect(Number(img.getAttribute("height"))).toBeGreaterThan(0);
      expect(img.getAttribute("loading")).toBe("lazy");
    }
    expect([...section("screens").querySelectorAll("figcaption")]).toHaveLength(
      2,
    );
  });

  it("画像のファイルがあり、1枚 150KB 以下", () => {
    for (const name of ["minna.webp", "week.webp"]) {
      const size = statSync(
        join(import.meta.dirname, "../public/landing", name),
      ).size;
      expect(size).toBeGreaterThan(0);
      expect(size).toBeLessThanOrEqual(150 * 1024);
    }
  });

  // 撮り直したときに、HTML の大きさの属性を直し忘れないように（Issue #353）
  it("画像の実際の大きさが、img の width・height と同じ", () => {
    for (const img of section("screens").querySelectorAll("img")) {
      const file = readFileSync(join(import.meta.dirname, "../public", img.getAttribute("src") ?? ""));
      expect(webpSize(file), img.getAttribute("src") ?? "").toEqual({
        width: Number(img.getAttribute("width")),
        height: Number(img.getAttribute("height")),
      });
    }
  });

  it("alt に、撮った日で変わる日付・曜日を書かない（撮り直すと食い違うため。Issue #353）", () => {
    for (const img of section("screens").querySelectorAll("img")) {
      const alt = img.getAttribute("alt") ?? "";
      expect(alt).not.toMatch(/\d+月\d+日|\d+\/\d+|[月火水木金土日]曜/);
    }
  });

  it("「さわってみる」のマスは21個のチェックボックスで、名前は「土 昼」〜「金 夜」。初めは「金 夜」「土 昼」だけ入っている", () => {
    const boxes = [
      ...section("try").querySelectorAll<HTMLInputElement>(
        'input[type="checkbox"]',
      ),
    ];
    expect(boxes).toHaveLength(21);
    const names = boxes.map((b) => b.getAttribute("aria-label"));
    expect(names.slice(0, 7)).toEqual([
      "土 昼",
      "日 昼",
      "月 昼",
      "火 昼",
      "水 昼",
      "木 昼",
      "金 昼",
    ]);
    expect(names.at(-1)).toBe("金 夜");
    expect(
      boxes
        .filter((b) => b.hasAttribute("checked"))
        .map((b) => b.getAttribute("aria-label")),
    ).toEqual(["土 昼", "金 夜"]);
    expect(section("try").textContent).toContain(
      "見本なので、保存はされません。",
    );
  });

  it("月曜の場面に、グループの1行がある", () => {
    expect(section("step-1").textContent).toContain(
      "グループは、サークルやクラスなど、いつものメンバーで入るリンクで、入った人どうしが友達になります。",
    );
  });
});

/** WebP の画像の大きさ（RIFF の中の VP8・VP8L・VP8X の見出しから読む） */
function webpSize(buf: Buffer): { width: number; height: number } {
  expect(buf.toString("ascii", 0, 4)).toBe("RIFF");
  expect(buf.toString("ascii", 8, 12)).toBe("WEBP");
  const chunk = buf.toString("ascii", 12, 16);
  if (chunk === "VP8 ") {
    return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
  }
  if (chunk === "VP8L") {
    const bits = buf.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  expect(chunk).toBe("VP8X");
  return { width: buf.readUIntLE(24, 3) + 1, height: buf.readUIntLE(27, 3) + 1 };
}
