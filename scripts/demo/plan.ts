// 撮影用の見本のデータの中身（docs/specs/T-88-demo-env.md 決めたこと2・3）。ファイル・ネットワークに触れない純粋な部分。
// 日付は固定で書かず、見本を入れた時点の日本時間の今日から相対で作る（d1〜d6。過ぎた時間帯は作れないので d0 は使わない）

export type DemoRole = "me" | "ren" | "sakura" | "mio" | "sota";
export type Preset = "昼" | "夕方" | "夜";

/** 見本の人。me が主人公、ほかは主人公の友達。レンは動画の固定のキャラクターの名前 */
export const DEMO_PEOPLE: Record<DemoRole, string> = {
  me: "ゆう",
  ren: "レン",
  sakura: "さくら",
  mio: "みお",
  sota: "そうた",
};

export const DEMO_ROLES = Object.keys(DEMO_PEOPLE) as DemoRole[];
export const FRIEND_ROLES = DEMO_ROLES.filter((r) => r !== "me");

/** ここ暇（「みんな」に光る友達の暇と、主人公の暇）。day は今日からの日数 */
export const DEMO_AVAILABILITY: readonly { role: DemoRole; day: number; preset: Preset }[] = [
  { role: "ren", day: 1, preset: "夜" },
  { role: "ren", day: 3, preset: "夕方" },
  { role: "ren", day: 5, preset: "昼" },
  { role: "sakura", day: 2, preset: "夜" },
  { role: "sakura", day: 4, preset: "昼" },
  { role: "mio", day: 1, preset: "夕方" },
  { role: "mio", day: 6, preset: "夜" },
  { role: "sota", day: 3, preset: "夜" },
  { role: "me", day: 4, preset: "夜" },
];

/**
 * 誘いの見本。from が to の暇（DEMO_AVAILABILITY にある枠）から「この時間に誘う」で送る。
 * accept：to が「行く」で返事して、決まった予定にする。しないものは返事待ちのまま（届いた誘いの見本）
 */
export const DEMO_INVITES: readonly { from: DemoRole; to: DemoRole; day: number; preset: Preset; accept: boolean }[] = [
  { from: "me", to: "mio", day: 1, preset: "夕方", accept: true },
  { from: "sakura", to: "me", day: 4, preset: "夜", accept: false },
];

/** 日本時間の今日から n 日後の日付（YYYY-MM-DD） */
export function jstDate(now: Date, days: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(new Date(now.getTime() + days * 24 * 60 * 60 * 1000));
}

/** テスト用ログインの鍵（`^[a-z0-9-]{1,64}$`）。回ごとの印を付け、前の回の人と混ざらないようにする（決めたこと6） */
export function demoKey(role: DemoRole, runId: string): string {
  if (!/^[a-z0-9]{1,20}$/.test(runId)) throw new Error("runId は英小文字と数字だけ");
  return `demo-${runId}-${role}`;
}

/** 今の回の見本の人（.demo/current.json の中身） */
export type DemoRun = {
  runId: string;
  seededAt: string;
  people: Record<DemoRole, { key: string; displayName: string }>;
};

export function demoRun(runId: string, now: Date): DemoRun {
  const people = Object.fromEntries(DEMO_ROLES.map((r) => [r, { key: demoKey(r, runId), displayName: DEMO_PEOPLE[r] }])) as DemoRun["people"];
  return { runId, seededAt: now.toISOString(), people };
}
