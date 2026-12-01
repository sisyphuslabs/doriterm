import { Button } from "@doriface/ui";
import { useState } from "react";
import { readReattachCounts, resetReattachCounts } from "./reattach-counts.ts";

/** The /perf page's count of how reattaches ended on this device (reattach-counts.ts, #2033). */
export function ReattachCountsPanel({ className }: { readonly className: string }) {
  const [counts, setCounts] = useState(readReattachCounts);
  return (
    <section role="group" aria-label="Reattach history" className={className}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-medium">Reattach history</h2>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            resetReattachCounts();
            setCounts(readReattachCounts());
          }}
        >
          Reset
        </Button>
      </div>
      <div role="status" aria-label="Reattach counts" className="flex flex-wrap gap-3 font-mono text-xs">
        <span>Nothing missed {counts.none}</span>
        <span>Read back {counts.recovered}</span>
        <span>Gap {counts.gap}</span>
        <span>Lines added {counts.lines}</span>
      </div>
    </section>
  );
}
