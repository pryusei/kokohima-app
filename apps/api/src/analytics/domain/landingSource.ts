// 紹介のページ・暇つぶしガチャの流入元と、登録した数の経路（docs/specs/T-83-landing-source-count.md「振る舞い 2.」決めたこと2〜4・7）。
// 純粋な関数だけを置く（Cloudflare・D1・Hono・fetch を import しない）。IP アドレス・Cookie の値・User-Agent・Referer の URL は返さない

/** 数えるページ（決めたこと9） */
export const PAGES = ["landing", "gacha"] as const;
export type Page = (typeof PAGES)[number];

/** `?src=` で受ける種類（決めたこと3）。Referer より先に見る。掲載サイトの4つ（`listing` はほかの掲載サイトのまとめ）は T-125 決めたこと1 */
export const SRC_SOURCES = [
  "tiktok",
  "instagram",
  "x",
  // X の営業リプライ専用（T-127 決めたこと1。プロフィール・ポストの x と分ける）
  "x_reply",
  "line",
  "facebook",
  "threads",
  "youtube",
  "producthunt",
  "gacha",
  "friend",
  "tsukutta",
  "neoapp",
  "tamago",
  "listing",
] as const;

/** 列 `source` に入る値のすべて（決めたこと2・3） */
export const LANDING_SOURCES = [...SRC_SOURCES, "search", "internal", "other", "none"] as const;
export type LandingSource = (typeof LANDING_SOURCES)[number];

export type SourceAndHost = { source: LandingSource; host: string };

/** 登録した数の経路（決めたこと4） */
export const SIGNUP_ROUTES = ["handoff", "other"] as const;
export type SignupRoute = (typeof SIGNUP_ROUTES)[number];

/** 招待の Cookie か輪の Cookie があれば手渡し（値は見ない） */
export const signupRoute = (hasLinkCookie: boolean): SignupRoute => (hasLinkCookie ? "handoff" : "other");

/** User-Agent にこれを含む要求は数えない（大文字小文字を区別しない。決めたこと7） */
const BOT_MARKERS = ["bot", "crawler", "spider", "facebookexternalhit", "whatsapp", "headlesschrome"] as const;

/** ボット（と User-Agent が空の要求）か。User-Agent は判定にだけ使い、残さない */
export function isBot(userAgent: string | null | undefined): boolean {
  const ua = (userAgent ?? "").trim().toLowerCase();
  if (ua === "") return true;
  return BOT_MARKERS.some((m) => ua.includes(m));
}

const HOST_MAX_LENGTH = 100;
const HOST_PATTERN = /^[a-z0-9.-]+$/;
const IPV4_PATTERN = /^\d+(\.\d+){3}$/;

/** 端末の中・家の中・試験用の名前の末尾。個人の端末の名前が入りやすいので残さない（決めたこと2） */
const PRIVATE_SUFFIXES = [".local", ".localhost", ".internal", ".lan", ".home.arpa", ".test", ".invalid", ".example"] as const;

/**
 * 個人の名前が入りやすい共有サービス。この下のホスト（`taro.github.io` など）は、接尾辞（`github.io`）にまとめる（決めたこと2）
 */
export const SHARED_HOST_SUFFIXES = [
  "github.io",
  "hatenablog.com",
  "hatenablog.jp",
  "hateblo.jp",
  "hatenadiary.com",
  "vercel.app",
  "netlify.app",
  "pages.dev",
  "workers.dev",
  "notion.site",
  "blogspot.com",
  "substack.com",
  "wordpress.com",
  "fc2.com",
  "livedoor.blog",
  "note.jp",
] as const;

/** 小文字にし、末尾の `.` と先頭の `www.` を除く */
const bareHost = (hostname: string) => hostname.toLowerCase().replace(/\.+$/, "").replace(/^www\./, "");

/**
 * `other` のときに残すホストの形（決めたこと2）：小文字、末尾の `.` と先頭の `www.` を除く、100文字まで、英数字・`.`・`-` だけ。
 * IPv4 の形・ドットのない1語・最後のラベルが数字だけ・端末や家の中の名前（`.local` など）は空（残さない）。
 * 共有サービスの下のホストは接尾辞にまとめる
 */
export function normalizeHost(hostname: string): string {
  const h = bareHost(hostname);
  if (h.length === 0 || h.length > HOST_MAX_LENGTH || !HOST_PATTERN.test(h)) return "";
  if (IPV4_PATTERN.test(h) || !h.includes(".")) return "";
  const labels = h.split(".");
  if (labels.some((l) => l === "") || /^\d+$/.test(labels[labels.length - 1] ?? "")) return "";
  if (PRIVATE_SUFFIXES.some((s) => h.endsWith(s))) return "";
  return SHARED_HOST_SUFFIXES.find((s) => h.endsWith(`.${s}`)) ?? h;
}

const isOrUnder = (h: string, domain: string) => h === domain || h.endsWith(`.${domain}`);
const oneOf = (h: string, ...hosts: string[]) => hosts.includes(h);

/** Referer のホスト（小文字・`www.` を除いたもの）を種類にまとめる（「振る舞い 2.」の2の順） */
function sourceOfHost(h: string): LandingSource {
  if (isOrUnder(h, "tiktok.com")) return "tiktok";
  if (oneOf(h, "instagram.com", "l.instagram.com")) return "instagram";
  if (oneOf(h, "t.co", "x.com", "twitter.com")) return "x";
  if (isOrUnder(h, "line.me")) return "line";
  if (oneOf(h, "facebook.com", "l.facebook.com", "m.facebook.com")) return "facebook";
  if (oneOf(h, "threads.net", "threads.com")) return "threads";
  if (oneOf(h, "youtube.com", "youtu.be", "m.youtube.com")) return "youtube";
  if (isOrUnder(h, "producthunt.com")) return "producthunt";
  if (h.startsWith("google.") || h.includes(".google.") || oneOf(h, "search.yahoo.co.jp", "bing.com")) return "search";
  if (h === "kokohima.app") return "internal";
  return "other";
}

/** Referer のホスト名。ない・URL として読めない・http(s) でないときは null */
function refererHostname(referer: string | null | undefined): string | null {
  if (!referer) return null;
  let url: URL;
  try {
    url = new URL(referer);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  return url.hostname || null;
}

/**
 * 来た元を決める（「振る舞い 2.」）。1. `src` の1つめの値が種類にあればそれ、2. なければ Referer のホスト、3. Referer がない・読めなければ none。
 * `host` は `other` のときだけ（形に合わなければ空）
 */
export function landingSource(url: URL, referer: string | null | undefined): SourceAndHost {
  const src = url.searchParams.get("src");
  if (src !== null && (SRC_SOURCES as readonly string[]).includes(src)) return { source: src as LandingSource, host: "" };
  const hostname = refererHostname(referer);
  if (hostname === null) return { source: "none", host: "" };
  const source = sourceOfHost(bareHost(hostname));
  return { source, host: source === "other" ? normalizeHost(hostname) : "" };
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** 日本時間の日付 'YYYY-MM-DD'（Asia/Tokyo は夏時間がないので、9時間を足して読む） */
export const jstDay = (now: number) => new Date(now + JST_OFFSET_MS).toISOString().slice(0, 10);

/** これより前の `day` の行を消す（日本時間で days 日前の日付。決めたこと6） */
export const countsCutoffDay = (now: number, days: number) => jstDay(now - days * DAY_MS);
