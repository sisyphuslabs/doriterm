import type { TerminalStream } from "@doriface/client";
import type { WTerm } from "@wterm/react";
import { useCommittedRef } from "@doriface/ui";
import { useEffect, useMemo, type RefObject } from "react";
import { useDarkScheme } from "../terminal/use-dark-scheme.ts";
import { ACTION_NOT_SENT, unsentInput } from "../terminal/unsent-notice.ts";
import { SUPPORTED_KINDS } from "./kinds.tsx";
import { useNativeSurfaces } from "./native-surfaces.ts";
import { DspSession } from "./session.ts";

const FALLBACK_CELL = { width: 8, height: 17 };

/** One pane's surface session, answering through the pane's stream; turned off, it drops what it was drawing. */
export function useDspSession(stream: RefObject<TerminalStream | null>, wt: WTerm | null, address: string): DspSession {
  const dark = useCommittedRef(useDarkScheme());
  const view = useCommittedRef(wt);
  const terminal = useCommittedRef(address);
  const session = useMemo(
    () =>
      new DspSession(
        {
          reply: (bytes) => {
            stream.current?.writeAutomatic(bytes);
          },
          size: () => {
            const { cols, rows } = stream.current?.size ?? { cols: 80, rows: 24 };
            const box = view.current?.element.getBoundingClientRect();
            return {
              cols,
              cellWidth: box === undefined ? FALLBACK_CELL.width : Math.round(box.width / cols),
              cellHeight: box === undefined ? FALLBACK_CELL.height : Math.round(box.height / rows),
            };
          },
          dark: () => dark.current,
          line: () => {
            const core = view.current?.bridge;
            return core === null || core === undefined ? null : core.getScrollbackCount() + core.getCursor().row;
          },
          dropped: () => unsentInput.note(terminal.current, ACTION_NOT_SENT),
        },
        SUPPORTED_KINDS,
      ),
    [stream, view, dark, terminal],
  );
  const enabled = useNativeSurfaces();
  useEffect(() => {
    if (!enabled) session.reset();
  }, [enabled, session]);
  return session;
}
