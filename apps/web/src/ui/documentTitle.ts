import { useLayoutEffect, useRef } from "react";

// 画面の題（document.title）。「<名前>｜ここ暇」（docs/specs/T-47-a11y.md「4.」）。
// 題は重ねて持つ：あとから出た画面（URL を持つシート）の題が勝ち、閉じたら前の画面の題に戻る。
// 題に友達の名前を入れない（ブラウザの履歴・タブの一覧・画面の共有に残るため。決めたこと4）

export const APP_TITLE = "ここ暇";

/** screen＝タブ・設定などの画面、sheet＝URL を持つシート。シートの題は、後ろの画面の題より常に上に重なる */
export type TitleLayer = "screen" | "sheet";

type Entry = { id: number; title: string; layer: TitleLayer };

let entries: Entry[] = [];
let nextId = 1;

function apply() {
  // 同じ層の中では、あとから出たものが勝つ（後ろの画面が描き直しで作り直されても、シートの題の下にとどまる）
  const sheets = entries.filter((e) => e.layer === "sheet");
  const top = sheets[sheets.length - 1] ?? entries[entries.length - 1];
  document.title = top ? `${top.title}｜${APP_TITLE}` : APP_TITLE;
}

/** 開いている間だけ、タブの題を「<題>｜ここ暇」にする。離れたら、下に重なっている画面の題（なければ「ここ暇」）に戻す */
export function useDocumentTitle(title: string, layer: TitleLayer = "screen") {
  const id = useRef(0);
  // 描いた直後に変える（画面を移ったときのフォーカス（focus.ts）と同じ時点で、読み上げの前に題がそろうように）
  // 重なりの位置は、描いたときに1回だけ取る（題は次の effect で入れる。題が変わっても順は変えない）
  useLayoutEffect(() => {
    const mine = nextId++;
    id.current = mine;
    entries = [...entries, { id: mine, title: "", layer }];
    return () => {
      entries = entries.filter((e) => e.id !== mine);
      apply();
    };
  }, [layer]);
  useLayoutEffect(() => {
    entries = entries.map((e) => (e.id === id.current ? { ...e, title } : e));
    apply();
  }, [title]);
}
