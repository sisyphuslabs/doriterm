import type { TerminalStream } from "@doriface/client";
import type { WTerm } from "@wterm/react";
import { useCommittedRef } from "@doriface/ui";
import { useEffect, useMemo, type RefObject } from "react";
import { useDarkScheme } from "../terminal/use-dark-scheme.ts";
import { SUPPORTED_KINDS } from "./kinds.tsx";
import { useNativeSurfaces } from "./native-surfaces.ts";
import { DspSession } from "./session.ts";

export const FALLBACK_CELL = { width: 8, height: 17 } as const;

export function dspCellSize(
  size: { readonly cols: number; readonly rows: number } | undefined,
  box: { readonly width: number; readonly height: number } | undefined,
): { readonly cols: number; readonly cellWidth: number; readonly cellHeight: number } {
  const { cols, rows } = size ?? { cols: 80, rows: 24 };
  if (box === undefined || box.width <= 0 || box.height <= 0 || cols <= 0 || rows <= 0) {
    return { cols, cellWidth: FALLBACK_CELL.width, cellHeight: FALLBACK_CELL.height };
  }
  return {
    cols,
    cellWidth: Math.round(box.width / cols),
    cellHeight: Math.round(box.height / rows),
  };
}

/** One pane's surface session, answering through the pane's stream; turned off, it drops what it was drawing. */
export function useDspSession(stream: RefObject<TerminalStream | null>, wt: WTerm | null): DspSession {
  const dark = useCommittedRef(useDarkScheme());
  const view = useCommittedRef(wt);
  const session = useMemo(
    () =>
      new DspSession(
        {
          reply: (bytes) => {
            stream.current?.writeAutomatic(bytes);
          },
          size: () => dspCellSize(stream.current?.size, view.current?.element.getBoundingClientRect()),
          dark: () => dark.current,
          line: () => {
            const core = view.current?.bridge;
            return core === null || core === undefined ? null : core.getScrollbackCount() + core.getCursor().row;
          },
        },
        SUPPORTED_KINDS,
      ),
    [stream, view, dark],
  );
  const enabled = useNativeSurfaces();
  useEffect(() => {
    if (!enabled) session.reset();
  }, [enabled, session]);
  return session;
}
