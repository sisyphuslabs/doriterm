import { Button } from "@doriface/ui";
import { useState } from "react";
import { useLines } from "../roster/line-wait.ts";
import { useMachinesContext } from "../roster/use-machines.ts";
import { useSpaceSelection } from "../workspace/space-selection.ts";
import type { MachineAction, MachineRow } from "./devices-model.ts";

/** The verb the map's detail names; a list row reads "Open" for every state (mockup 04) and says the rest to readers. */
const VERB: Readonly<Record<MachineAction, string>> = {
  open: "Open",
  wait: "Connecting…",
  "sign-in": "Sign in",
  retry: "Reconnect",
};

/** A machine's one action, by its state: open its first space, wait, sign in to it, or try to reach it again. */
export function MachineActionButton({
  row,
  verb = false,
  variant,
}: {
  readonly row: MachineRow;
  /** Name what the action does on the button (the map's detail) rather than "Open" (a list row). */
  readonly verb?: boolean;
  readonly variant?: "primary";
}) {
  const machines = useMachinesContext();
  const { select } = useSpaceSelection();
  const lines = useLines();
  const [busy, setBusy] = useState(false);
  const text = verb ? VERB[row.action] : "Open";
  const label = row.name;
  switch (row.action) {
    case "open":
      return (
        <Button
          size="sm"
          variant={variant}
          aria-label={`Open ${label}`}
          // With no space there yet, Open starts its first terminal.
          waiting={row.space === undefined ? lines.of(row.machine) : null}
          onClick={() => {
            if (row.space !== undefined) select(row.space);
            else if (row.machine === null) machines.start({});
            else machines.newTerminalOn(row.machine);
          }}
        >
          {text}
        </Button>
      );
    case "wait":
      return (
        <Button size="sm" variant={variant} disabled aria-label={`Open ${label}, connecting`}>
          {text}
        </Button>
      );
    case "sign-in":
      return (
        <Button
          size="sm"
          variant={variant}
          aria-label={`Open ${label}: sign in`}
          onClick={() => machines.start({ argv: ["hc", "machine", "login", row.name] })}
        >
          {text}
        </Button>
      );
    case "retry":
      return (
        <Button
          size="sm"
          variant={variant}
          loading={busy}
          aria-label={`Open ${label}: try to reach it again`}
          onClick={() => {
            if (row.machine === null) return;
            setBusy(true);
            void machines.retry(row.machine).finally(() => setBusy(false));
          }}
        >
          {text}
        </Button>
      );
  }
}
