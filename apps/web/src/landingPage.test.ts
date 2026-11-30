import { statSync } from "node:fs";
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
