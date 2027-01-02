import { messageOf } from "@doriface/protocol";
import { useCommittedRef } from "@doriface/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type DocEdit, DocWriteError, type SentWrite, UnansweredWriteError } from "@doriface/protocol/layout";
import type { MachineLayout } from "../layout/use-layout-docs.ts";

/** An edit caught by a lost link. `sent`: its write the core may have taken all the same, so the replay looks for it. */
interface Pending {
  readonly machine: string | null;
  readonly change: DocEdit;
  interrupted: boolean;
  tries: number;
  sent?: SentWrite;
}

/**
 * Notes the write a refused edit may have left behind, and returns whether the edit may be made again: one that another
 * device's write hides could be made twice, so the person is told instead.
 */
function noteRefusal(pending: Pending, cause: unknown): boolean {
  if (cause instanceof UnansweredWriteError) pending.sent = cause.sent;
  return !(cause instanceof DocWriteError && cause.kind === "unconfirmed");
}

/** How many times an edit the link went down under is made again after the reconnect before it is said to have failed. */
const REPLAY_TRIES = 5;

/** Each machine's layout by its name, and `layoutOf`, whose edits outlive a lost link. */
export function useLayoutEdits(
  layouts: readonly MachineLayout[],
  linkUp: boolean,
  failed: (message: string) => void,
): {
  readonly byMachine: ReadonlyMap<string | null, MachineLayout>;
  readonly layoutOf: (machine: string | null) => MachineLayout | undefined;
} {
  // An edit refused because the link went down is made again on the document as the reconnect reads it: a DocEdit is a
  // change to whatever the document holds then, so nothing the person did is lost and nothing asks them to redo it. An
  // edit not refused is still under way, even with the link back: a session carried on over a new socket (contract
  // v1.11) keeps its calls, and making that edit again would swap two panes back or move a divider twice. Only an edit
  // refused on a live link, or refused again after the reconnect, is said to have failed.
  const afterReconnect = useRef<Pending[]>([]);
  // Counts the edits refused, so one refused only after the link is back is made again without waiting for a read.
  const [, setRefusals] = useState(0);
  const inFlight = useRef(new Set<Pending>());
  const linkUpNow = useCommittedRef(linkUp);
  const byMachine = useMemo(() => {
    const index = new Map<string | null, MachineLayout>();
    for (const layout of layouts) if (!index.has(layout.machine)) index.set(layout.machine, layout);
    return index;
  }, [layouts]);
  const layoutOf = useCallback(
    (machine: string | null) => {
      const layout = byMachine.get(machine);
      if (layout === undefined) return undefined;
      const edit = (change: DocEdit): Promise<boolean> => {
        const pending: Pending = { machine, change, interrupted: !linkUpNow.current, tries: 0 };
        inFlight.current.add(pending);
        return layout
          .edit(change)
          .catch((cause: unknown) => {
            if (noteRefusal(pending, cause) && (pending.interrupted || !linkUpNow.current)) {
              afterReconnect.current.push(pending);
              setRefusals((count) => count + 1);
            } else failed(messageOf(cause));
            return false;
          })
          .finally(() => inFlight.current.delete(pending));
      };
      return { ...layout, edit };
    },
    [byMachine, failed, linkUpNow],
  );
  // After every render, not only when a layout changed: an edit refused here goes back on the list after the read it
  // waited for may already have been drawn.
  useEffect(() => {
    if (!linkUp) {
      for (const pending of inFlight.current) pending.interrupted = true;
      return;
    }
    for (const pending of afterReconnect.current.splice(0)) {
      const { machine, change } = pending;
      const layout = byMachine.get(machine);
      // The reconnect reads the document again first: the edit waits until it is loaded and takes edits.
      if (layout === undefined || !layout.loaded || layout.readOnly !== null) afterReconnect.current.push(pending);
      else {
        pending.tries += 1;
        // The session can be back a moment before its documents are read anew: an edit refused then is tried again a few
        // times, each once the document has been read again (LayoutDoc), before it is said to have failed.
        void layout.edit(change, "at once", pending.sent).catch((cause: unknown) => {
          if (noteRefusal(pending, cause) && pending.tries < REPLAY_TRIES) {
            afterReconnect.current.push(pending);
            setRefusals((count) => count + 1);
          } else failed(messageOf(cause));
        });
      }
    }
  });
  return { byMachine, layoutOf };
}
