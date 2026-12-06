import type { Meetup } from "@kokohima/shared";
import { formatRange } from "./format";

/**
 * 決まった予定を LINE などで送るときの本文（docs/specs/T-116-meetup-share-line.md「2.」）。
 * 日時と、あればエリアだけ。URL・相手の名前・ひとこと・リンクは入れない。
 * 「12/6（日） 19:00〜23:00 決まった！どこ集合にする？」「12/6（日） 19:00〜23:00 渋谷で決まった！どこ集合にする？」
 */
export function meetupShareText(meetup: Pick<Meetup, "startsAt" | "endsAt" | "area">): string {
  const area = meetup.area?.trim();
  return `${formatRange(meetup)} ${area ? `${area}で` : ""}決まった！どこ集合にする？`;
}
