import { useState } from "react";
import type { WorkspaceTab } from "./workspace-tab.ts";

/** A tab that moved, by any path (drag, its menu, a key); counted so moving it to the same place again is news. */
export interface TabMoved {
  readonly id: string;
  readonly count: number;
}

export function MoveAnnouncement({
  tabs,
  moved,
}: {
  readonly tabs: readonly WorkspaceTab[];
  readonly moved: TabMoved | null | undefined;
}) {
  // Said once per move, as the strip stood then: a later title change or a tab opening or closing does not say it again.
  // The count's parity changes the text each time, so a second move to the same place is still read out.
  const [said, setSaid] = useState({ count: 0, text: "" });
  const last = moved ?? null;
  if (last !== null && last.count !== said.count) {
    const at = tabs.findIndex((tab) => tab.id === last.id);
    const tab = tabs[at];
    const text =
      tab === undefined
        ? ""
        : `Moved ${tab.title} to position ${at + 1} of ${tabs.length}${last.count % 2 === 0 ? "" : "\u00a0"}`;
    setSaid({ count: last.count, text });
  }

  return (
    <span role="status" aria-live="polite" className="sr-only">
      {said.text}
    </span>
  );
}
