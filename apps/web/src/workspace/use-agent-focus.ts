import { useSteady } from "@doriface/ui";
import type { FocusRequest } from "@doriface/protocol/panels";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { focusStep, type FocusTarget } from "./agent-focus.ts";
import type { Layout } from "./tab-layout.ts";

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
  // A remote close can remove the target without a new focus request. Retire that offer before it can be clicked.
  if (
    offer !== null &&
    !tabs.some((tab) => tab.key === offer.key && tab.panes.some((pane) => pane.id === offer.pane))
  ) {
    setOffer(null);
  }
  const activate = useCallback(
    (target: FocusTarget) => {
      focusPane(target.key, target.pane);
      setOffer(null);
    },
    [focusPane],
  );
  const machines = [...new Set([null, ...tabs.map((tab) => tab.machine)])];
  const requests = useSteady(
    machines.flatMap((name) => {
      const machine = layoutOf(name);
      return machine?.uiLoaded ? [{ machineId: machine.machineId, request: machine.ui?.focus }] : [];
    }),
  );

  // An incoming request uses the latest committed layout and input time. Changes to either alone never replay it.
  const follow = useEffectEvent((machineId: string | null, request: FocusRequest | undefined) => {
    const { seen: next, step } = focusStep({
      request,
      machineId,
      tabs,
      seen: seen.current.get(machineId),
      lastInput: lastInput.current,
      now: clock(),
    });
    seen.current.set(machineId, next);
    if (step.kind === "move") activate(step);
    else if (step.kind === "offer") setOffer(step);
  });
  // Apply the incoming focus before the workspace paints a frame with the previous pane still active.
  useLayoutEffect(() => {
    for (const { machineId, request } of requests) follow(machineId, request);
  }, [requests]);

  const go = useCallback((): void => {
    if (offer !== null) activate(offer);
  }, [activate, offer]);
  const dismiss = useCallback((): void => setOffer(null), []);
  return { offer, go, dismiss };
}
