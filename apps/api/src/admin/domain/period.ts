import { jstDay } from "../../analytics/domain/landingSource";

// 管理画面の期間と率（docs/specs/T-118-admin-dashboard.md 決めたこと5・6）。純粋な関数だけ

/** 選べる期間（日本時間の日数。今日を含む） */
export const ADMIN_PERIODS = [7, 14, 30, 90] as const;
export type AdminPeriod = (typeof ADMIN_PERIODS)[number];
export const DEFAULT_PERIOD: AdminPeriod = 7;

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/** 直近の新規登録を数える窓（今からさかのぼる時間） */
export const SIGNUP_WINDOWS = [
  { key: "h24", label: "24時間", ms: 24 * HOUR_MS },
  { key: "d7", label: "7日", ms: 7 * DAY_MS },
  { key: "d30", label: "30日", ms: 30 * DAY_MS },
] as const;

/** `?days=` を読む。決めた値でなければ既定（7日） */
export function parsePeriod(value: string | null): AdminPeriod {
  const n = Number(value);
  return (ADMIN_PERIODS as readonly number[]).includes(n) ? (n as AdminPeriod) : DEFAULT_PERIOD;
}

/** 期間の日本時間の日付を、古い順に並べる（最後が今日） */
export function periodDays(now: number, days: number): string[] {
  return Array.from({ length: days }, (_, i) => jstDay(now - (days - 1 - i) * DAY_MS));
}

/** 率（%・小数1桁）。分母が0なら null（「—」と出す） */
export function percent(numerator: number, denominator: number): number | null {
  if (denominator <= 0) return null;
  return Math.round((numerator / denominator) * 1000) / 10;
}

/** 日本時間の日時の表示（`YYYY-MM-DD HH:MM`） */
export function jstDateTime(ms: number): string {
  return new Date(ms + 9 * HOUR_MS).toISOString().slice(0, 16).replace("T", " ");
}

/** 日本時間の時刻（`HH:MM:SS`）。管理画面の頭の更新の時刻に使う（docs/specs/T-121-admin-redesign.md 決めたこと10） */
export function jstClock(ms: number): string {
  return new Date(ms + 9 * HOUR_MS).toISOString().slice(11, 19);
}

/** 自動更新の間隔（秒） */
export const AUTO_REFRESH_SECONDS = 60;

/** `?auto=` を読む。`0` のときだけ自動更新を止める */
export const parseAuto = (value: string | null): boolean => value !== "0";
