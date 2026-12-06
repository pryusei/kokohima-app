import type { Friend, PresetName, Presets } from "@kokohima/shared";
import { useEffect, useId, useRef, useState } from "react";
import { addDays, formatDate, localInstant, PRESET_NAMES, WEEKDAYS } from "../availability/format";
import { displayNameOf } from "../account/me";
import { Avatar } from "../ui/Avatar";
import { Chip, inputClass } from "../ui/form";

// 誘いの作成と募集の作成で共有する入力の部品（docs/specs/T-66-invites-and-form.md「6.」）

/** 日付のチップ：今日・明日と、今日から6日先までの土曜・日曜（今日・明日と重なる日は出さない） */
export function dateChips(today: string): { date: string; label: string }[] {
  const chips = [
    { date: today, label: "今日" },
    { date: addDays(today, 1), label: "明日" },
  ];
  for (let i = 2; i <= 6; i += 1) {
    const date = addDays(today, i);
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    if (weekday === 6 || weekday === 0) {
      const [, m, d] = date.split("-").map(Number);
      chips.push({ date, label: `${WEEKDAYS[weekday]} ${m}/${d}` });
    }
  }
  return chips;
}

/**
 * 開始の初めの値（URL・ここ暇の枠・行きたいから時刻が来ていないとき）：今日の、今より後に始まる最初の時間帯プリセット。
 * 今日のプリセットがもう全部始まっていれば、明日の最初のプリセット。終了の 24:00 は 00:00 にする（今の applyPreset と同じ）
 */
export function initialPresetRange(presets: Presets, today: string, now: number): { date: string; start: string; end: string } {
  const ordered = [...PRESET_NAMES].sort((a: PresetName, b: PresetName) => presets[a].start.localeCompare(presets[b].start));
  const next = ordered.find((name) => localInstant(today, presets[name].start) > now);
  const name = next ?? ordered[0] ?? "day";
  const p = presets[name];
  return { date: next ? today : addDays(today, 1), start: p.start, end: p.end === "24:00" ? "00:00" : p.end };
}

/**
 * 相手を顔で選ぶ（「誰を誘う？」と同じ顔の列。友達全員を友達の一覧の並びのまま。T-34 決めたこと1）。
 * 選んだ顔は墨色の輪と aria-checked。開いたとき、選んだ顔が見えるように列を横に送る
 */
export function FriendPicker({
  friends,
  value,
  onChange,
  extra,
}: {
  friends: Friend[];
  value: string;
  onChange: (id: string) => void;
  /** 顔の列の最後に置くもう1つの選択肢（誘いの作成の「まだ使っていない人（リンクで送る）」。T-37） */
  extra?: { value: string; label: string; name: string };
}) {
  const labelId = useId();
  const selected = useRef<HTMLButtonElement>(null);
  const scrolled = useRef(false);
  useEffect(() => {
    // 選んだ顔が最初に出たときだけ送る（友達の読み込みを待って出ることがある。選び直したときは指の位置のまま）
    if (scrolled.current || !selected.current) return;
    scrolled.current = true;
    selected.current.scrollIntoView?.({ block: "nearest", inline: "center" });
  }, [friends]);
  return (
    <div className="flex flex-col gap-1">
      <span id={labelId} className="text-xs font-bold text-ink-muted">
        相手
      </span>
      <div role="radiogroup" aria-labelledby={labelId} className="-mx-1 flex gap-3 overflow-x-auto px-1 pt-1 pb-1">
        {friends.map((f) => {
          const on = f.id === value;
          const name = displayNameOf(f.displayName);
          return (
            <button
              key={f.id}
              ref={on ? selected : undefined}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={name}
              onClick={() => onChange(f.id)}
              className="flex w-14 shrink-0 flex-col items-center gap-1 text-ink"
            >
              <span className={`rounded-full ${on ? "ring-2 ring-action ring-offset-2 ring-offset-surface" : ""}`}>
                <Avatar name={f.displayName} src={f.avatarUrl} size="m" />
              </span>
              <span className={`w-full truncate text-center text-xs ${on ? "font-bold" : "text-ink-muted"}`}>{name}</span>
            </button>
          );
        })}
        {extra && (
          <button
            ref={value === extra.value ? selected : undefined}
            type="button"
            role="radio"
            aria-checked={value === extra.value}
            aria-label={extra.name}
            onClick={() => onChange(extra.value)}
            className="flex w-14 shrink-0 flex-col items-center gap-1 text-ink"
          >
            <span
              aria-hidden="true"
              className={`grid size-10 place-items-center rounded-full border border-dashed border-line-strong text-l ${
                value === extra.value ? "ring-2 ring-action ring-offset-2 ring-offset-surface" : ""
              }`}
            >
              ＋
            </span>
            <span className={`w-full text-center text-xs leading-tight ${value === extra.value ? "font-bold" : "text-ink-muted"}`}>{extra.label}</span>
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * 日付：チップ（今日・明日・その週の土日）と「ほかの日」。「ほかの日」を押すと日付の入力欄を開く（それまでは畳む）。
 * 日付がチップにない日なら（始めの日付・相手のここ暇のチップで入れた日付。docs/specs/T-107-invite-partner-slots.md「1.」）、入力欄を開く
 */
export function DatePicker({ today, value, onChange }: { today: string; value: string; onChange: (date: string) => void }) {
  const chips = dateChips(today);
  const onChip = chips.some((c) => c.date === value);
  const [other, setOther] = useState(() => value !== "" && !onChip);
  // 外から（相手のここ暇のチップで）チップにない日が入ったら開く。開いたあとは、入力欄で日付を消しても畳まない（チップを押したときだけ畳む）
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    if (value !== "" && !onChip) setOther(true);
  }
  const labelId = useId();
  return (
    <div className="flex flex-col gap-1">
      <span id={labelId} className="text-xs font-bold text-ink-muted">
        日付
      </span>
      <div role="group" aria-labelledby={labelId} className="flex flex-wrap gap-2">
        {chips.map((c) => (
          <Chip
            key={c.date}
            selected={!other && c.date === value}
            onClick={() => {
              setOther(false);
              onChange(c.date);
            }}
          >
            {c.label}
          </Chip>
        ))}
        <Chip selected={other} onClick={() => setOther(true)}>
          ほかの日
        </Chip>
      </div>
      {other && (
        <input
          className={inputClass}
          type="date"
          aria-label="ほかの日の日付"
          value={value}
          min={today}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      {value !== "" && <span className="sr-only">{formatDate(value)}</span>}
    </div>
  );
}
