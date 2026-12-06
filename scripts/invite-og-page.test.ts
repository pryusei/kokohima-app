import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { inviteOgPageHtml, readTokens } from "./invite-og-page";

// リンクの受け口のカードの絵（docs/specs/T-94-invite-share-preview.md 決めたこと2）

const tokens = readTokens(readFileSync(join(import.meta.dirname, "../apps/web/src/index.css"), "utf8"));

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

describe("カードの絵のページ", () => {
  it("1週間の帯（7日×3つの時間帯）に、灯ったマスがある。人の名前は入れない", () => {
    const html = inviteOgPageHtml(tokens);
    expect(html.match(/class="cell( on)?"/g)).toHaveLength(21);
    expect(html.match(/class="cell on"/g)?.length).toBeGreaterThan(0);
    for (const s of ["月", "日", "昼", "夕方", "夜", "ここ暇", "予定は見えない。"]) expect(html).toContain(s);
    // 紹介のページの見本の名前（あや・けんたなど）も入れない
    for (const name of ["あや", "けんた", "ゆう", "みお"]) expect(html).not.toContain(name);
    expect(html).toContain(tokens.lamp);
  });

  it("外のものを読まない（http の URL・link・script がない）。トークンがなければ止める", () => {
    expect(inviteOgPageHtml(tokens)).not.toMatch(/https?:\/\/|<link\b|<script\b|@import/);
    expect(() => inviteOgPageHtml({})).toThrow(/トークン/);
  });

  it("撮った絵（apps/web/public/landing/invite-og.jpg）は 1200×630 の JPEG で 200KB 以下", () => {
    const buf = readFileSync(join(import.meta.dirname, "../apps/web/public/landing/invite-og.jpg"));
    expect(jpegSize(buf)).toEqual({ width: 1200, height: 630 });
    expect(buf.length).toBeLessThanOrEqual(200 * 1024);
  });
});
