import { useEffect, useRef } from "react";
import { megabytesUp } from "../terminal/file-plan.ts";
import { formatSize } from "../viewer/viewer-kind.ts";
import { isDraftPhoto } from "../terminal/draft-photo.ts";
import { attachmentLabels } from "../terminal/attachment-labels.ts";
import { Check, FileText, ImageIcon, LoaderCircle, X } from "lucide-react";
import type { Chip } from "./draft-files.ts";

function Preview({ file }: { readonly file: File }) {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    if (!image.current) return;
    const url = URL.createObjectURL(file);
    image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return <img ref={image} alt="" decoding="async" className="size-9 shrink-0 rounded-lg object-cover" />;
}

interface Props {
  readonly chips: readonly Chip[];
  readonly retry: (chip: Chip) => void;
  readonly remove: (chip: Chip) => void;
  readonly waiting: boolean;
}

export function DraftChips({ chips, retry, remove, waiting }: Props) {
  const labels = attachmentLabels();
  return (
    <div aria-live="polite" className="max-h-36 w-full overflow-y-auto px-2 [&:not(:empty)]:pb-1">
      {chips.map((chip) => {
        const { file, ready, error, uploading, progress } = chip;
        const image = file.type.startsWith("image/") || isDraftPhoto(file);
        const Icon = image ? ImageIcon : FileText;
        const size = file.size;
        return (
          <div
            key={chip.id}
            className="mt-2 flex min-h-11 items-center gap-2 rounded-2xl bg-selected pl-3 text-sm text-foreground"
          >
            {ready && file.type.startsWith("image/") ? (
              <Preview file={file} />
            ) : (
              <Icon aria-hidden size={18} className="shrink-0" />
            )}
            <div className="min-w-0 flex-1 py-1">
              <div className="truncate font-medium" dir="auto">
                {chip.name}
              </div>
              {error ? (
                <div role="alert" className="text-xs wrap-anywhere text-destructive">
                  {chip.tooLarge ? megabytesUp(size) : formatSize(size)} · {error}
                </div>
              ) : (
                <div className="flex items-center gap-1 text-xs text-muted-foreground">
                  {(ready || !image) && (
                    <>
                      <span>{formatSize(size)}</span>
                      <span aria-hidden>·</span>
                    </>
                  )}
                  {ready && !uploading ? (
                    <>
                      <Check aria-hidden size={13} />
                      {labels.attached}
                    </>
                  ) : (
                    <>
                      <LoaderCircle aria-hidden size={13} className="motion-safe:animate-spin" />
                      {uploading ? labels.uploading : waiting ? labels.waiting : labels.preparing}
                      {progress === undefined
                        ? "…"
                        : " " + new Intl.NumberFormat(navigator.language, { style: "percent" }).format(progress)}
                    </>
                  )}
                </div>
              )}
            </div>
            {error && !chip.tooLarge && (
              <button
                type="button"
                className="min-h-11 min-w-11 font-medium"
                aria-label={labels.retry + " · " + chip.name}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => retry(chip)}
              >
                {labels.retry}
              </button>
            )}
            <button
              type="button"
              aria-label={labels.remove(chip.name)}
              className="grid size-11 shrink-0 place-items-center rounded-full"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => remove(chip)}
            >
              <X aria-hidden size={17} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
