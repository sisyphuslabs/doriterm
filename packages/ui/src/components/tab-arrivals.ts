import { useState } from "react";
import type { WorkspaceTab } from "./workspace-tab.ts";

export function useTabArrivals(tabs: readonly WorkspaceTab[]) {
  // Tabs the strip drew before its last change carry data-arrived, so reordering, pinning (#2013), or giving a
  // provisional tab its saved id does not replay their arrival. Only a tab new to the strip arrives.
  const arrivals = tabs.map((tab) => tab.arrivalKey ?? tab.id);
  const key = tabs.map((tab) => (tab.pinned === true ? `${tab.id}*` : tab.id)).join("\n");
  const [drawn, setDrawn] = useState(() => ({
    key,
    before: new Set<string>(),
    now: new Set(arrivals),
  }));
  if (drawn.key !== key) setDrawn({ key, before: drawn.now, now: new Set(arrivals) });
  return drawn;
}
