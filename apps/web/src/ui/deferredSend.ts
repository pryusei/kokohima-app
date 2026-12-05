import { useCallback, useEffect, useRef } from "react";
import { useResultBand, type BandHandle } from "./ResultBand";

// 断る操作（「やっぱり難しい」「今回は難しい」「見送る」）を5秒待ってから送る（docs/specs/T-106-undo-decline.md）。
// 確認は出さず、結果の帯に「〜にしました 取り消す」を出す。帯の「取り消す」を押したら送らない（週の帯の「取り消す」と同じ帯）。
// 帯が終わったら送る（5秒・次の帯・シートを開いた・画面が隠れた。ResultBand）。この画面を離れた（アンマウント）ときも、その場で送る

export type DeferredSend = {
  /** 帯の一文（「やっぱり難しいにしました」など） */
  text: string;
  /** 送る。帯が終わったときに1回だけ呼ぶ */
  send: () => void;
  /** 「取り消す」を押したとき、押したあとの見た目を元に戻す。送ってはいないので、サーバーには何もしない */
  undo: () => void;
};

/** 「取り消す」を押したあとの一文（週の帯の「取り消す」と同じ） */
export const UNDONE_TEXT = "元に戻しました";

export function useDeferredSend() {
  const show = useResultBand();
  const handle = useRef<BandHandle | null>(null);
  // 画面を離れたら待たずに送る（送らずに終わるのを避ける）
  useEffect(
    () => () => {
      handle.current?.flush();
      handle.current = null;
    },
    [],
  );
  return useCallback(
    ({ text, send, undo }: DeferredSend) => {
      handle.current = show({
        text,
        commit: send,
        undo: () => {
          undo();
          show({ text: UNDONE_TEXT });
        },
      });
    },
    [show],
  );
}
