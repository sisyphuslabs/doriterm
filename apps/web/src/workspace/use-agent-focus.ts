import { useCallback, useEffect, useRef, useState } from "react";
import { focusStep, type FocusTarget } from "./agent-focus.ts";
import type { Layout } from "./use-layout.ts";

export interface AgentFocus {
  /** A pane an agent asked this device to show while the person was busy, offered with Go; null when none waits. */
  readonly offer: FocusTarget | null;
  readonly go: () => void;
  readonly dismiss: () => void;
}

/**
 * Follows agents' `dt.workspace.focus` requests in every machine's `doriterm.ui` document: a newer request moves this
 * device to the pane, unless the person typed or clicked a moment ago, when it is offered instead.
 */
export function useAgentFocus(layout: Layout, clock: () => number = Date.now): AgentFocus {
  const lastInput = useRef<number | null>(null);
  const seen = useRef(new Map<string | null, number>());
  const [offer, setOffer] = useState<FocusTarget | null>(null);

  useEffect(() => {
    const mark = (): void => {
      lastInput.current = clock();
    };
    addEventListener("keydown", mark, true);
    addEventListener("pointerdown", mark, true);
    return () => {
      removeEventListener("keydown", mark, true);
      removeEventListener("pointerdown", mark, true);
    };
  }, [clock]);

  const { tabs, layoutOf, focusPane } = layout;
  const machines = [...new Set([null, ...tabs.map((tab) => tab.machine)])];
  const requests = machines.map((machine) => layoutOf(machine)).filter((each) => each?.uiLoaded === true);
  const key = requests.map((each) => `${each?.machineId ?? ""}:${each?.ui?.focus?.at ?? 0}`).join(",");

  useEffect(() => {
    for (const machine of requests) {
      if (machine === undefined) continue;
      const { seen: next, step } = focusStep({
        request: machine.ui?.focus,
        seen: seen.current.get(machine.machineId),
        machineId: machine.machineId,
        tabs,
        lastInput: lastInput.current,
        now: clock(),
      });
      seen.current.set(machine.machineId, next);
      if (step.kind === "move") {
        focusPane(step.key, step.pane);
        setOffer(null);
      } else if (step.kind === "offer") {
        setOffer(step);
      }
    }
    // The requests are compared by their machine and time (`key`); tabs only name the pane once it is asked for.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const go = useCallback((): void => {
    if (offer !== null) focusPane(offer.key, offer.pane);
    setOffer(null);
  }, [focusPane, offer]);
  const dismiss = useCallback((): void => setOffer(null), []);
  return { offer, go, dismiss };
}
