import { presetLabelSchema, presetsSchema, type PresetLabel, type PresetName, type Presets } from "@kokohima/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { apiSend } from "../api/client";
import { keys } from "../api/keys";
import { Button } from "../ui/Button";
import { Note } from "../ui/feedback";
import { inputClass } from "../ui/form";
import { SaveButton, useSaveState } from "../ui/SaveButton";
import { asEnd, PRESET_LABELS, PRESET_NAMES } from "./format";
import { LABEL_TIMES, PRESET_GROUPS, PRESET_LABEL_CHOICES } from "./presetChoices";

// 時間帯プリセットの名前と時刻の変更（設定の「時間帯プリセット」で使う。保存のボタンは T-54）
// 名前は決まった一覧から選び、組（高校・大学・はじめの時間帯）で3行をまとめて入れ替えられる（docs/specs/T-41-student-presets.md「振る舞い 1.」）

/** 読み上げの「1つめ」「2つめ」「3つめ」。名前を変えても揺れないように、行の順で呼ぶ */
const ORDINALS: Record<PresetName, string> = { day: "1つめ", evening: "2つめ", night: "3つめ" };

const sameRows = (a: Presets, b: Presets) =>
  PRESET_NAMES.every((n) => a[n].start === b[n].start && a[n].end === b[n].end && a[n].label === b[n].label);

export function PresetForm({ initial }: { initial: Presets }) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState(initial);
  const [savedValue, setSavedValue] = useState(initial);
  const save = useMutation({
    mutationFn: (sent: Presets) => apiSend("PUT", "/api/v1/me/presets", sent, presetsSchema),
    onSuccess: (presets, sent) => {
      queryClient.setQueryData(keys.availability.presets(), presets);
      setSavedValue(presets ?? sent);
      markSaved();
    },
  });
  // 「変えたか」は時刻に加えて名前も比べる
  const changed = !sameRows(value, savedValue);
  const { state, markSaved } = useSaveState({ changed, pending: save.isPending });
  const setTime = (name: PresetName, field: "start" | "end", hhmm: string) =>
    setValue((v) => ({ ...v, [name]: { ...v[name], [field]: field === "end" ? asEnd(hhmm) : hhmm } }));
  // 名前を選ぶと、その名前の目安の時刻が入る（そのあと変えられる）
  const setLabel = (name: PresetName, label: PresetLabel) =>
    setValue((v) => ({ ...v, [name]: { ...LABEL_TIMES[label], label } }));

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(value);
      }}
    >
      {/* 組を押すと3行をまとめて入れ替える。保存は「時間帯を保存」で。組の名前は送らない */}
      <div role="group" aria-label="まとめて入れ替える" className="grid grid-cols-3 gap-2">
        {PRESET_GROUPS.map((group) => (
          <Button key={group.name} className="px-2" onClick={() => setValue(group.presets)}>
            {group.name}
          </Button>
        ))}
      </div>
      {PRESET_NAMES.map((name) => {
        const usedElsewhere = new Set(PRESET_NAMES.filter((n) => n !== name).map((n) => value[n].label));
        return (
          // 名前の段と時刻の段の2段にする。1行に並べると、狭い幅で時刻の欄がカードの右にはみ出す（docs/specs/T-62-ui-polish.md「U-01」）
          <fieldset key={name} className="flex flex-col gap-1.5 border-b border-line pb-3">
            <legend className="sr-only">{`${ORDINALS[name]}の時間帯`}</legend>
            <select
              aria-label={`${ORDINALS[name]}の時間帯の名前`}
              className={`${inputClass} font-bold`}
              value={value[name].label}
              onChange={(e) => setLabel(name, presetLabelSchema.parse(e.target.value))}
            >
              {PRESET_LABEL_CHOICES.map((label) => (
                // 他の行で使っている名前は、出すが選べない（2つの行で同じ名前は400）
                <option key={label} value={label} disabled={usedElsewhere.has(label)}>
                  {PRESET_LABELS[label]}
                </option>
              ))}
            </select>
            <div data-testid="preset-times" className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
              <input
                type="time"
                step={900}
                className={inputClass}
                aria-label={`${ORDINALS[name]}の時間帯の開始`}
                value={value[name].start}
                onChange={(e) => setTime(name, "start", e.target.value)}
              />
              <span aria-hidden="true">〜</span>
              <input
                type="time"
                step={900}
                className={inputClass}
                aria-label={`${ORDINALS[name]}の時間帯の終了`}
                value={value[name].end === "24:00" ? "00:00" : value[name].end}
                onChange={(e) => setTime(name, "end", e.target.value)}
              />
            </div>
          </fieldset>
        );
      })}
      <Note>時間割は学校ごとに違うので、時刻は自分に合わせて変えてください。</Note>
      <Note>変えても、すでにあるここ暇とくり返しの時刻と名前は変わりません。</Note>
      <SaveButton state={state} block>
        時間帯を保存
      </SaveButton>
      {save.isError && (
        <p role="status" className="text-s text-ink-muted">
          保存できませんでした。15分単位で、30分以上、日をまたがない時間を選んでください。
        </p>
      )}
    </form>
  );
}
