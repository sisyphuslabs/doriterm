import { useCommittedRef } from "@doriface/ui";
import { useLayoutEffect, useRef } from "react";
import { useViewerValue } from "../viewer/use-viewer-value.ts";
import type { ChangesTabContext } from "./changes-tab.tsx";

const DRAFT_WRITE_MS = 400;

/** The draft goes to the ui doc after typing pauses, so another device and an agent see it without a write per key. */
export function useDraftWriter(setChanges: ChangesTabContext["setChanges"]): (draft: string) => void {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useCommittedRef(setChanges);
  useLayoutEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
  return (draft) => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => void latest.current({ draft }), DRAFT_WRITE_MS);
  };
}

/** The message box's text: what was typed here, over an earlier draft that shows late, until the saved one catches up. */
export function useDraftMessage(
  saved: string,
  onDraft: (draft: string) => void,
): readonly [string, (next: string) => void] {
  const [message = "", setTyped] = useViewerValue(saved);
  const type = (next: string): void => {
    setTyped(next);
    onDraft(next);
  };
  return [message, type];
}
