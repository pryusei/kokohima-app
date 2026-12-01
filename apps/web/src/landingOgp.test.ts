import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import landingHtml from "../landing.html?raw";

// 紹介のページの OGP・twitter:card・canonical（docs/specs/T-87-seo-basics.md 決めたこと5、T-82 決めたこと6）。
// X・LINE などのクローラーは JavaScript を動かさないので、静的な HTML に書いてあることを確かめる

const doc = new DOMParser().parseFromString(landingHtml, "text/html");
const meta = (key: string) => doc.querySelector(`meta[property="${key}"], meta[name="${key}"]`)?.getAttribute("content") ?? null;

/** JPEG の幅と高さ（SOF0〜SOF2 の印から読む） */
function jpegSize(buf: Buffer): { width: number; height: number } | null {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1] ?? 0;
    const len = buf.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xc2) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return null;
}

describe("紹介のページの OGP と canonical", () => {
  it("og:* と twitter:card、canonical があり、URL はすべて https://kokohima.app/ で始まる", () => {
    const description = doc.querySelector('meta[name="description"]')?.getAttribute("content");
    expect(meta("og:type")).toBe("website");
    expect(meta("og:site_name")).toBe("ここ暇");
    expect(meta("og:locale")).toBe("ja_JP");
    expect(meta("og:title")).toBe("ここ暇");
    expect(meta("og:description")).toBe(description);
    expect(meta("og:image")).toBe("https://kokohima.app/landing/og.jpg");
    expect(meta("og:image:width")).toBe("1200");
    expect(meta("og:image:height")).toBe("630");
    expect(meta("og:url")).toBe("https://kokohima.app/");
    expect(meta("twitter:card")).toBe("summary_large_image");
    expect(doc.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe("https://kokohima.app/");
    expect(doc.querySelectorAll('link[rel="canonical"]')).toHaveLength(1);
  });

  it("og:image のファイルがあり、1200×630 の JPEG で 200KB 以下", () => {
    const buf = readFileSync(join(import.meta.dirname, "../public/landing/og.jpg"));
    expect(jpegSize(buf)).toEqual({ width: 1200, height: 630 });
    expect(buf.length).toBeLessThanOrEqual(200 * 1024);
  });
});
