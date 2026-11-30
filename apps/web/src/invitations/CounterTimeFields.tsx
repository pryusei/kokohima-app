import { useState } from "react";
import { addDays, formatTime, localDateOf, localInstant } from "../availability/format";
import { Field, inputClass } from "../ui/form";

// 「この時間なら」の代わりの時間の欄（docs/specs/T-04-direct-invite.md「画面」）。誘いの詳細と、誘いのリンクの受け口（T-37）で使う

export type CounterTime = { date: string; start: string; end: string };

/** 初めの値は元の時間 */
export function useCounterTime(original: { startsAt: string; endsAt: string }) {
  return useState<CounterTime>(() => ({
    date: localDateOf(original.startsAt),
    start: formatTime(original.startsAt),
    end: formatTime(original.endsAt),
  }));
}

/** 欄の値から瞬間（ISO）を作る。終了が開始以前なら翌日 */
export function counterRange(v: CounterTime) {
  const startsAt = localInstant(v.date, v.start);
  let endsAt = localInstant(v.date, v.end);
  if (endsAt <= startsAt) endsAt = localInstant(addDays(v.date, 1), v.end);
  return { startsAt: new Date(startsAt).toISOString(), endsAt: new Date(endsAt).toISOString() };
}

export function CounterTimeFields({ value, onChange }: { value: CounterTime; onChange: (next: CounterTime) => void }) {
  return (
    <>
      <Field label="日付">
        <input type="date" className={inputClass} value={value.date} onChange={(e) => onChange({ ...value, date: e.target.value })} />
      </Field>
      <div className="flex items-end gap-2">
        <Field label="開始">
          <input
            type="time"
            step={900}
            className={inputClass}
            value={value.start}
            onChange={(e) => onChange({ ...value, start: e.target.value })}
          />
        </Field>
        <span className="pb-2.5">〜</span>
        <Field label="終了">
          <input type="time" step={900} className={inputClass} value={value.end} onChange={(e) => onChange({ ...value, end: e.target.value })} />
        </Field>
      </div>
    </>
  );
}
