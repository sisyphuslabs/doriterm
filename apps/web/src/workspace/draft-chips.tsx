import { attachmentLabels } from "../terminal/attachment-labels.ts";
import { Check, FileText, ImageIcon, LoaderCircle, X } from "lucide-react";
import type { Chip } from "./draft-files.ts";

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
        const { file, error, path, progress } = chip;
        const Icon = file.type.startsWith("image/") || /\.hei[cf]$/i.test(file.name) ? ImageIcon : FileText;
        return (
          <div
            key={chip.id}
            className="mt-2 flex min-h-11 items-center gap-2 rounded-2xl bg-selected pl-3 text-sm text-foreground"
          >
            <Icon aria-hidden size={18} className="shrink-0" />
            <div className="min-w-0 flex-1 py-1">
              <div className="truncate font-medium" dir="auto">
                {file.name}
              </div>
              {error ? (
                <div role="alert" className="text-xs wrap-anywhere text-destructive">
                  {error}
                </div>
              ) : (
                <div className="flex items-center gap-1 text-xs text-muted-foreground">
                  {path ? (
                    <>
                      <Check aria-hidden size={13} />
                      {labels.attached}
                    </>
                  ) : (
                    <>
                      <LoaderCircle aria-hidden size={13} className="motion-safe:animate-spin" />
                      {waiting ? labels.waiting : labels.uploading}
                      {progress === undefined
                        ? "…"
                        : " " + new Intl.NumberFormat(navigator.language, { style: "percent" }).format(progress)}
                    </>
                  )}
                </div>
              )}
            </div>
            {error && (
              <button
                type="button"
                className="min-h-11 min-w-11 font-medium"
                aria-label={labels.retry + " · " + file.name}
                onClick={() => retry(chip)}
              >
                Try again
              </button>
            )}
            <button
              type="button"
              aria-label={labels.remove(file.name)}
              className="grid size-11 shrink-0 place-items-center rounded-full"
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
