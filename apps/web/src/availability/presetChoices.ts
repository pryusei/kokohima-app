import { presetLabelSchema, type PresetLabel, type Presets } from "@kokohima/shared";

// 時間帯の名前の選択肢と組（docs/specs/T-41-student-presets.md「決めたこと2」「決めたこと3」）
// API は組を知らない。組の名前は保存も送信もしない（18歳未満の手がかりになるため）

/** 選択肢の順（決めたこと2の表の順） */
export const PRESET_LABEL_CHOICES: readonly PresetLabel[] = presetLabelSchema.options;

/** 名前を選んだときに入る時刻（大学・高校でよくある時間割からの目安。入れたあと変えられる） */
export const LABEL_TIMES: Record<PresetLabel, { start: string; end: string }> = {
  day: { start: "11:00", end: "15:00" },
  evening: { start: "16:00", end: "19:00" },
  night: { start: "19:00", end: "23:00" },
  lunch_break: { start: "12:00", end: "13:00" },
  after_3rd_period: { start: "14:30", end: "18:00" },
  after_4th_period: { start: "16:15", end: "19:00" },
  after_5th_period: { start: "18:00", end: "21:00" },
  after_school: { start: "15:30", end: "18:00" },
  after_club: { start: "18:30", end: "20:30" },
  after_part_time_job: { start: "21:00", end: "23:30" },
};

const row = (label: PresetLabel) => ({ ...LABEL_TIMES[label], label });

/** 組。押すと3行をまとめて入れ替える */
export const PRESET_GROUPS: readonly { name: string; presets: Presets }[] = [
  { name: "高校", presets: { day: row("day"), evening: row("after_school"), night: row("after_club") } },
  { name: "大学", presets: { day: row("lunch_break"), evening: row("after_4th_period"), night: row("night") } },
  { name: "はじめの時間帯", presets: { day: row("day"), evening: row("evening"), night: row("night") } },
];
