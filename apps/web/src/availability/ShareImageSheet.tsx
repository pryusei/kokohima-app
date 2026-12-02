import type { MyAvailability, Presets } from "@kokohima/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import { BottomSheet } from "../ui/BottomSheet";
import { Button } from "../ui/Button";
import { Note } from "../ui/feedback";
import { Chip, ChipRow } from "../ui/form";
import { canSaveImage, canShareImageFiles, isShareAbort, saveImageFile, siteName } from "./imageExport";
import { canvasToPng, renderToCanvas } from "./imageCanvas";
import { imageCells, imageFileName, imageTitle, litCount, type ImageCell, type ImageFormat } from "./shareImage";

// シート「画像でシェア」（docs/specs/T-79-availability-image.md「2.」「4.」）。
// 見本は canvas そのものを縮めて出す（<img> の blob: は CSP の img-src にないため）。
// 共有は押した処理の中で待たずに呼ぶので、画像は前もって作っておく（Safari は非同期の処理をはさむと断る）

const FORMATS: { value: ImageFormat; label: string }[] = [
  { value: "story", label: "縦長（ストーリーズ）" },
  { value: "x", label: "横長（X）" },
];

const FORWARD_NOTE = "画像は送った先から転送されることがあり、「見せない」にした友達に届くこともあります";

type Made = { format: ImageFormat; cells: ImageCell[]; file: File };

export function ShareImageSheet({
  dates,
  today,
  presets,
  items,
  onClose,
}: {
  dates: string[];
  today: string;
  presets: Presets;
  items: MyAvailability[];
  onClose: () => void;
}) {
  const [format, setFormat] = useState<ImageFormat>("story");
  // 開いたときの時刻で決める（開いている間に見本が変わらないように）
  const [now] = useState(Date.now);
  const [shareable] = useState(canShareImageFiles);
  const saveable = canSaveImage();
  const cells = useMemo(() => imageCells(dates, items, presets, today, now), [dates, items, presets, today, now]);
  const count = litCount(cells);
  const [site] = useState(siteName);
  const canvas = useRef<HTMLCanvasElement>(null);
  // 作った画像は、形と灯りが今のものと同じときだけ使う（形を替えた直後に、前の形の画像を送らない）
  const [made, setMade] = useState<Made | null>(null);
  const [failed, setFailed] = useState<{ format: ImageFormat; cells: ImageCell[] } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const file = made && made.format === format && made.cells === cells ? made.file : null;
  const drawFailed = failed !== null && failed.format === format && failed.cells === cells;

  // canvas（画面の外の仕組み）に描く。描き終えたら PNG にして持っておく
  useEffect(() => {
    const el = canvas.current;
    if (!el || count === 0) return;
    let cancelled = false;
    const drawn = renderToCanvas(el, { format, dates, presets, cells, site });
    void (drawn ? canvasToPng(el) : Promise.resolve(null)).then((blob) => {
      if (cancelled) return;
      if (!blob) setFailed({ format, cells });
      else setMade({ format, cells, file: new File([blob], imageFileName(dates), { type: "image/png" }) });
    });
    return () => {
      cancelled = true;
    };
  }, [format, dates, presets, cells, count, site]);

  const share = () => {
    if (!file) return;
    setMessage(null);
    navigator.share({ files: [file] }).catch((error: unknown) => {
      if (isShareAbort(error)) return;
      setMessage(saveable ? "共有できませんでした。「画像を保存」から保存できます" : "共有できませんでした。");
    });
  };
  const save = () => {
    if (!file) return;
    setMessage(null);
    saveImageFile(file);
  };

  return (
    <BottomSheet title="画像でシェア" label="画像でシェア" onClose={onClose}>
      <div className="flex flex-col gap-4">
        <ChipRow label="形">
          {FORMATS.map((f) => (
            <Chip key={f.value} selected={format === f.value} onClick={() => setFormat(f.value)}>
              {f.label}
            </Chip>
          ))}
        </ChipRow>
        {count === 0 ? (
          <Note>この7日にここ暇がありません。マスを押してここ暇を入れると、画像にできます</Note>
        ) : (
          <>
            <canvas
              ref={canvas}
              role="img"
              aria-label={`画像の見本。${imageTitle(dates)} ${count}つ`}
              className={`mx-auto block h-auto max-w-full rounded-l border border-line ${format === "story" ? "max-h-[50vh] w-auto" : "w-full"}`}
            />
            <Note>{FORWARD_NOTE}</Note>
            {drawFailed && <Note>画像を作れませんでした。</Note>}
            {message && <Note>{message}</Note>}
            <div className="flex flex-col gap-2">
              {shareable && (
                <Button variant="primary" block aria-disabled={!file || undefined} onClick={share}>
                  共有する
                </Button>
              )}
              {saveable && (
                <Button variant={shareable ? "secondary" : "primary"} block aria-disabled={!file || undefined} onClick={save}>
                  画像を保存
                </Button>
              )}
            </div>
          </>
        )}
      </div>
    </BottomSheet>
  );
}
