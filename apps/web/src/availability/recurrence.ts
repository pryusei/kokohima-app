import { ApiError, isIdempotencyConflict } from "../api/client";
import { WEEKDAYS } from "./format";

// くり返しを曜日をまとめて入れる（docs/specs/T-109-recurrence-multi-weekday.md）
// 曜日の数字は API と同じ（0 が日曜）。画面の並びは月曜から

/** 画面の曜日の並び（月〜日） */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
/** 「平日」の一括チップ */
export const WEEKDAY_GROUP = [1, 2, 3, 4, 5] as const;
/** 「土日」の一括チップ */
export const WEEKEND_GROUP = [6, 0] as const;

const orderOf = (weekday: number) => WEEK_ORDER.indexOf(weekday as (typeof WEEK_ORDER)[number]);

/** 月曜からの並びにそろえる（重なりも除く） */
export const sortWeekdays = (weekdays: Iterable<number>) => [...new Set(weekdays)].sort((a, b) => orderOf(a) - orderOf(b));

/** 1つの曜日のチップを押す：選んでいれば外し、選んでいなければ足す */
export const toggleWeekday = (selected: readonly number[], weekday: number) =>
  selected.includes(weekday) ? selected.filter((w) => w !== weekday) : sortWeekdays([...selected, weekday]);

/** 一括チップが「選んでいる」か（その曜日を全部選んでいる） */
export const hasGroup = (selected: readonly number[], group: readonly number[]) => group.every((w) => selected.includes(w));

/** 一括チップを押す：全部選んでいれば全部外し、そうでなければ全部足す。ほかの曜日はそのまま */
export const toggleGroup = (selected: readonly number[], group: readonly number[]) =>
  hasGroup(selected, group) ? selected.filter((w) => !group.includes(w)) : sortWeekdays([...selected, ...group]);

/** 「月〜金」「土・日」「月〜水・土」。月曜からの並びで3つ以上続く曜日は「〜」でまとめ、ほかは「・」でつなぐ */
export function weekdaysText(weekdays: Iterable<number>) {
  const runs: number[][] = [];
  for (const weekday of sortWeekdays(weekdays)) {
    const run = runs.at(-1);
    const last = run?.at(-1);
    if (run && last !== undefined && orderOf(weekday) === orderOf(last) + 1) run.push(weekday);
    else runs.push([weekday]);
  }
  return runs
    .flatMap((run) => (run.length >= 3 ? [`${WEEKDAYS[run[0] ?? 0]}〜${WEEKDAYS[run.at(-1) ?? 0]}`] : run.map((w) => WEEKDAYS[w])))
    .join("・");
}

/** 同じ曜日のくり返しとの重なり・数の上限（409 invalid_state）。その曜日だけ作れず、次の曜日は送る */
const isRuleConflict = (error: unknown) => error instanceof ApiError && error.status === 409 && !isIdempotencyConflict(error);

export type CreateOutcome<T> = {
  /** 作れたくり返し（送った順） */
  made: { weekday: number; rule: T }[];
  /** 作れなかった曜日（409 の曜日と、止めたあとに送らなかった曜日。月曜からの並び） */
  failed: number[];
  /** 作れなかった理由に使う応答（最初のもの）。全部作れたら null */
  error: unknown;
};

/**
 * 選んだ曜日のくり返しを、月曜から順に1つずつ作る（並べて送らない。数の上限に当たったときに、作れる曜日を月曜からの順に決めるため）。
 * 409（重なり・上限）はその曜日だけ作れず、次の曜日へ進む。ほか（400・429・5xx・通信できない・同じキーの送信中）は、
 * どの曜日でも同じになるので、そこで止めて残りを送らない
 */
export async function createRules<T>(weekdays: readonly number[], send: (weekday: number) => Promise<T>): Promise<CreateOutcome<T>> {
  const outcome: CreateOutcome<T> = { made: [], failed: [], error: null };
  const order = sortWeekdays(weekdays);
  for (const [index, weekday] of order.entries()) {
    try {
      outcome.made.push({ weekday, rule: await send(weekday) });
    } catch (error) {
      outcome.error ??= error;
      if (isRuleConflict(error)) {
        outcome.failed.push(weekday);
        continue;
      }
      outcome.failed.push(...order.slice(index));
      break;
    }
  }
  return outcome;
}

/** 作れなかった理由の一文（赤を使わない静かな文言。T-03・T-10 の今の文言） */
export function ruleErrorReason(error: unknown) {
  if (isIdempotencyConflict(error)) return "もう一度お試しください。";
  if (isRuleConflict(error)) return "同じ曜日のくり返しと重なっているか、作れる数（20個）の上限です。";
  if (error instanceof ApiError && error.status === 400) return "15分単位で、30分以上、日をまたがない時間を選んでください。";
  return "通信状態を確認して、もう一度お試しください。";
}

/** 1つでも作れなかったときの一文。「月・火は毎週ここ暇にしました。水は作れませんでした。…」 */
export function outcomeText(outcome: CreateOutcome<unknown>) {
  const made = outcome.made.map((m) => m.weekday);
  const head = made.length > 0 ? `${weekdaysText(made)}は毎週ここ暇にしました。${weekdaysText(outcome.failed)}は` : "";
  return `${head}作れませんでした。${ruleErrorReason(outcome.error)}`;
}

/** 日付（YYYY-MM-DD）の曜日（0 が日曜） */
export const weekdayOfDate = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
