import { presetsSchema, type PresetName, type Presets } from "@kokohima/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { apiSend } from "../api/client";
import { keys } from "../api/keys";
import { Note } from "../ui/feedback";
import { inputClass } from "../ui/form";
import { SaveButton, useSaveState } from "../ui/SaveButton";
import { asEnd, PRESET_LABELS, PRESET_NAMES } from "./format";

/** 時間帯プリセットの境界の変更（設定の「時間帯プリセット」で使う。保存のボタンは T-54） */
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
  const changed = PRESET_NAMES.some((n) => value[n].start !== savedValue[n].start || value[n].end !== savedValue[n].end);
  const { state, markSaved } = useSaveState({ changed, pending: save.isPending });
  const set = (name: PresetName, field: "start" | "end", hhmm: string) =>
    setValue((v) => ({ ...v, [name]: { ...v[name], [field]: field === "end" ? asEnd(hhmm) : hhmm } }));

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(value);
      }}
    >
      {PRESET_NAMES.map((name) => (
        // 名前の段と時刻の段の2段にする。1行に並べると、狭い幅で時刻の欄がカードの右にはみ出す（docs/specs/T-62-ui-polish.md「U-01」）
        <fieldset key={name} className="flex flex-col gap-1.5 border-b border-line pb-3">
          <legend className="sr-only">{PRESET_LABELS[name]}</legend>
          <span className="font-bold whitespace-nowrap" aria-hidden="true">
            {PRESET_LABELS[name]}
          </span>
          <div data-testid="preset-times" className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
            <input
              type="time"
              step={900}
              className={inputClass}
              aria-label={`${PRESET_LABELS[name]}の開始`}
              value={value[name].start}
              onChange={(e) => set(name, "start", e.target.value)}
            />
            <span aria-hidden="true">〜</span>
            <input
              type="time"
              step={900}
              className={inputClass}
              aria-label={`${PRESET_LABELS[name]}の終了`}
              value={value[name].end === "24:00" ? "00:00" : value[name].end}
              onChange={(e) => set(name, "end", e.target.value)}
            />
          </div>
        </fieldset>
      ))}
      <Note>変えても、すでにあるここ暇とくり返しの時刻は変わりません。</Note>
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
