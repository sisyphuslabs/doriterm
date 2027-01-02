import { useCommittedRef } from "@doriface/ui";
import {
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
  type Dispatch,
} from "react";
import { dropPerHostViews, loadView, rememberSeen, saveView, type Seen, type View } from "../layout/view.ts";
import { seenOn, storedSeen, storedView, viewOn } from "../layout/view-keys.ts";
import type { MachineIds } from "../roster/tab-keys.ts";

/**
 * What this screen shows and has looked at (`View`), kept across reloads. It is saved by machine id and read as this page
 * addresses the machines, so it follows the person to another core.
 */
export function useKeptView(
  core: string,
  ids: MachineIds,
  idsNow: RefObject<MachineIds>,
  /** The view could not be saved for the next reload; said once until a save works again. */
  unsaved: (message: string) => void,
): {
  readonly view: View;
  readonly setView: Dispatch<SetStateAction<View>>;
  readonly seen: Seen;
  readonly remember: (marks: Seen) => void;
} {
  const [view, setView] = useState<View>(() => loadView(core));
  // A finish this screen has shown is noted with what it asked from (its turn, or when it finished), so the agent stops
  // asking here and the next finish asks again; one already noted is not written, so looking at an agent stops there.
  // Marks are kept by machine id (#2537): `idsNow` names the machines as this page addresses them when a mark is made.
  const remember = useCallback(
    (marks: Seen): void => setView((prev) => rememberSeen(prev, storedSeen(marks, core, idsNow.current))),
    [core, idsNow],
  );
  // Read through a ref: the toast it raises re-renders the workspace, which must not count as another write.
  const tellUnsaved = useCommittedRef(unsaved);
  const refused = useRef(false);
  const dropped = useRef(false);
  // The route can move mid-session (a drop that reconnects through another host): the view in memory is keyed for the
  // core it was loaded through, so it is re-keyed for the new one before anything is saved under it (#2538 review).
  // Re-keyed during render, not in an effect: no render (and no effect of it) ever sees the old route's keys.
  const [keyedFor, setKeyedFor] = useState(core);
  if (keyedFor !== core) {
    setKeyedFor(core);
    setView((prev) => viewOn(storedView(prev, keyedFor), core));
  }
  useEffect(() => {
    if (keyedFor !== core) return;
    const reason = saveView(core, view);
    if (reason === null) {
      // The per-host views read at load are dropped once the one view has been saved (#2537).
      if (!dropped.current) dropPerHostViews();
      dropped.current = true;
      refused.current = false;
    } else if (!refused.current) {
      refused.current = true;
      tellUnsaved.current(reason);
    }
  }, [core, view, keyedFor, tellUnsaved]);
  const seen = useMemo(() => seenOn(view.seen, core, ids), [view.seen, core, ids]);
  // A mark made before its machine was named kept its address; once the list names it, it is kept by id (#2538 review).
  useEffect(() => {
    setView((prev) => {
      const kept = storedSeen(prev.seen, core, ids);
      return JSON.stringify(kept) === JSON.stringify(prev.seen) ? prev : { ...prev, seen: kept };
    });
  }, [core, ids]);
  return { view, setView, seen, remember };
}
