import { type SetStateAction, useCallback, type RefObject, type Dispatch } from "react";
import type { View } from "../layout/view.ts";
import type { Leaving } from "./use-drop-pane.ts";

/** How many panes a tab's focus history keeps. */
export const HISTORY = 32;

/** `now` with `gone` back where it was in `had`: before the first pane that came after it there and is still in `now`. */
function putBack(now: readonly string[], had: readonly string[], gone: string): string[] {
  if (now.includes(gone)) return [...now];
  const after = new Set(had.slice(had.indexOf(gone) + 1));
  const at = now.findIndex((id) => after.has(id));
  return (at === -1 ? [...now, gone] : now.toSpliced(at, 0, gone)).slice(-HISTORY);
}

/**
 * As herdr-app's remove_pane: focus goes back to the pane focused before the closed one that is still there. A write that
 * fails puts the pane back: in its old place in the focus history, and focus with it only when this took focus off it and
 * nothing has moved focus since.
 */
export function useLeavePane(
  /** Panes focused per tab, oldest first. */
  history: RefObject<Map<string, string[]>>,
  focusedIn: View["focused"],
  setView: Dispatch<SetStateAction<View>>,
): (leaving: Leaving) => () => void {
  return useCallback(
    (leaving: Leaving): (() => void) => {
      const key = leaving.tab.key;
      const gone = leaving.pane.id;
      const had = history.current.get(key) ?? [];
      const left = had.filter((id) => id !== gone);
      history.current.set(key, left);
      const here = new Set(leaving.tab.panes.map((pane) => pane.id));
      const before = left.findLast((id) => here.has(id));
      const moved = before !== undefined && focusedIn[key] === gone;
      if (moved)
        setView((prev) =>
          prev.focused[key] === gone ? { ...prev, focused: { ...prev.focused, [key]: before } } : prev,
        );
      return () => {
        if (had.includes(gone)) history.current.set(key, putBack(history.current.get(key) ?? [], had, gone));
        if (moved)
          setView((prev) =>
            prev.focused[key] === before ? { ...prev, focused: { ...prev.focused, [key]: gone } } : prev,
          );
      };
    },
    [focusedIn, history, setView],
  );
}
