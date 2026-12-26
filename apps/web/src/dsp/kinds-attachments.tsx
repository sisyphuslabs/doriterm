import type { ReactNode } from "react";
import type { DspNode } from "./document.ts";
import { Glyph } from "./icons.tsx";
import { useSurface } from "./interaction.tsx";
import { str } from "./props.ts";
import { records } from "./spans.tsx";

/**
 * The composer's pending attachments, one square card per pasted image, in a row that scrolls horizontally above
 * the composer - real pixel previews are not possible here (the image bytes live only in the TUI's own session
 * controller, with no accessor this extension can reach), so each card shows a generic icon and its own label
 * instead; a click drops that attachment's marker back out of the composer text (2026-12-22 backlog: composer 첨부파일
 * 핸들링).
 */
export function Attachments({ node: { id, p } }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const items = records(p["items"]);
  if (items.length === 0) return null;
  return (
    <div role="list" aria-label="Attachments" className="sf-attachments mb-1 flex min-w-0 gap-2 overflow-x-auto pb-0.5">
      {items.map((item, index) => {
        const itemId = str(item["id"]) ?? "";
        const label = str(item["label"]) ?? "";
        return (
          <button
            key={`${itemId}-${index}`}
            type="button"
            role="listitem"
            title={label}
            aria-label={`Remove ${label}`}
            onClick={() => {
              if (surface !== null) surface.send({ ev: "remove", id, item: itemId });
            }}
            className="flex size-16 shrink-0 flex-col items-center justify-center gap-1 rounded-md border border-border bg-popover p-1 text-popover-foreground hover:border-foreground/40"
          >
            <Glyph name="image" size={20} />
            <span className="w-full truncate text-center text-[10px] text-muted-foreground">{label}</span>
          </button>
        );
      })}
    </div>
  );
}
