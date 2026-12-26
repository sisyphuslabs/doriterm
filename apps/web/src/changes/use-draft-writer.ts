import { useCommittedRef } from "@doriface/ui";
import { useLayoutEffect, useRef, useState } from "react";
import type { ChangesTabContext } from "./changes-tab.tsx";

const DRAFT_WRITE_MS = 400;

/** Saves a draft; resolves once its write has ended, with whether it was written. */
export type SaveDraft = (draft: string) => Promise<boolean>;

/** The draft goes to the ui doc after typing pauses, so another device and an agent see it without a write per key. */
export function useDraftWriter(setChanges: ChangesTabContext["setChanges"]): SaveDraft {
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
    return new Promise((ended) => {
      timer.current = setTimeout(() => {
        latest.current({ draft }).then(
          (written) => ended(written !== false),
          () => ended(false),
        );
      }, DRAFT_WRITE_MS);
    });
  };
}

/** What was typed here. `since`: the saved draft as its own write ended; undefined before that, or when it failed. */
interface Typed {
  readonly text: string;
  readonly ended: boolean;
  readonly since: string | undefined;
}

/**
 * The message box's text: what was typed here, until its own write has ended and the saved draft shows it, or a later one
 * of another device. The saved draft alone does not tell: typed back to what is saved, it is equal while an earlier
 * write is still under way, which would then show in its place (#5120).
 */
export function useDraftMessage(saved: string, onDraft: SaveDraft): readonly [string, (next: string) => void] {
  const [typed, setTyped] = useState<Typed | null>(null);
  const savedNow = useCommittedRef(saved);
  if (typed?.ended === true && (saved === typed.text || (typed.since !== undefined && saved !== typed.since)))
    setTyped(null);
  const type = (next: string): void => {
    const now: Typed = { text: next, ended: false, since: undefined };
    setTyped(now);
    void onDraft(next).then((written) => {
      const since = written ? savedNow.current : undefined;
      // Only the write of what stands in the box says anything about it.
      setTyped((current) => (current === now ? { text: next, ended: true, since } : current));
      return written;
    });
  };
  return [typed?.text ?? saved, type];
}
