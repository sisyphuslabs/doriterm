import type { ReactNode } from "react";
import { Popover } from "../popover.tsx";
import { type Json, strings } from "../props.ts";
import { rowCopyText } from "./text.ts";

const COPY_ROW = "Copy row";

const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** The row a menu was asked for, and where. */
export interface RowMenuState {
  readonly rowId: string;
  readonly row: Json;
  readonly x: number;
  readonly y: number;
}

function copyText(text: string): void {
  const host =
    typeof navigator === "undefined"
      ? undefined
      : (navigator as { readonly clipboard?: { writeText(value: string): Promise<void> } | undefined });
  if (host?.clipboard !== undefined) {
    void host.clipboard.writeText(text).catch(() => undefined);
    return;
  }
  if (typeof document === "undefined") return;
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.append(area);
  area.select();
  document.execCommand("copy");
  area.remove();
}

export function RowMenu({
  menu,
  cols,
  onAct,
  onClose,
}: {
  readonly menu: RowMenuState;
  readonly cols: readonly Json[];
  readonly onAct: (act: string, rowId: string) => void;
  readonly onClose: () => void;
}): ReactNode {
  return (
    <Popover
      anchor={{ x: menu.x, y: menu.y }}
      onClose={onClose}
      role="menu"
      onContextMenu={(event) => event.preventDefault()}
      className="min-w-28 rounded-md border border-border bg-card p-1 text-xs shadow-md"
    >
      {strings(menu.row["menu"]).map((act, index) => (
        <button
          key={index}
          type="button"
          role="menuitem"
          onClick={() => {
            onClose();
            onAct(act, menu.rowId);
          }}
          className="block w-full rounded px-2 py-1 text-left hover:bg-muted"
        >
          {capitalized(act)}
        </button>
      ))}
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          copyText(rowCopyText(cols, menu.row));
        }}
        className="block w-full rounded px-2 py-1 text-left hover:bg-muted"
      >
        {COPY_ROW}
      </button>
    </Popover>
  );
}
