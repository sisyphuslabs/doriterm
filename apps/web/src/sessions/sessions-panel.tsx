import { messageOf } from "@doriface/protocol";
import type { HcConnection } from "@doriface/client";
import type { JsonObject } from "@doriface/protocol";
import { Notice } from "@doriface/ui";
import { use, useState, useSyncExternalStore } from "react";
import { useLines } from "../roster/line-wait.ts";
import { NO_TERMINALS } from "../roster/terminals-state.ts";
import { LiveTerminalsContext } from "../roster/live-terminals.ts";
import { restorable } from "./restorable.ts";
import { restoreAll } from "./restore-run.ts";
import { running } from "./running.ts";
import { SessionsPane } from "./sessions-pane.tsx";

/** What Sessions needs from the shell it is drawn in: the desktop's panes, or the phone's screens. */
export interface SessionsHost {
  readonly show: (address: string) => void;
  /** Opens a running terminal as a pane to look at: beside Sessions on a desktop, its own screen on a phone. */
  readonly peek: (address: string) => void;
  readonly spaceOf: (address: string) => string | undefined;
  readonly placeOf: (address: string) => string | undefined;
  readonly editLayout: (machine: string | undefined, edit: (doc: JsonObject) => JsonObject | null) => Promise<unknown>;
  readonly typeWhenShown: (address: string, text: string) => void;
}

export interface SessionsPanelProps {
  readonly connection: HcConnection;
  readonly host: SessionsHost;
  /** False where the screen around it already titles it (the phone). */
  readonly heading?: boolean;
}

const nothing = (): (() => void) => () => undefined;

export function SessionsPanel({ connection, host, heading = true }: SessionsPanelProps) {
  const live = use(LiveTerminalsContext);
  const lines = useLines();
  const terminals = useSyncExternalStore(
    live?.subscribe ?? nothing,
    () => (live?.state ?? NO_TERMINALS).terminals,
    () => (live?.state ?? NO_TERMINALS).terminals,
  );
  const [handled, setHandled] = useState<ReadonlySet<string>>(new Set());
  const [failure, setFailure] = useState<string | null>(null);
  const rows = restorable(terminals, host.placeOf).filter((row) => !handled.has(row.address));
  const settle = (addresses: readonly string[]): void => setHandled((was) => new Set([...was, ...addresses]));
  const runningNow = running(terminals, host.spaceOf);
  const restore = (addresses: readonly string[]): void => {
    const retry = new Set(addresses);
    const picked = rows.filter((row) => retry.has(row.address));
    // Before the rows leave the list: a press that starts nothing changes nothing (#5085).
    if (picked.some((row) => lines.refused(row.machine ?? null))) return;
    settle(addresses);
    setFailure(null);
    restoreAll(picked, {
      run: (params) => connection.call("terminal.run", params),
      onStarted: (address) => retry.delete(address),
      editLayout: host.editLayout,
      typeWhenShown: host.typeWhenShown,
    }).catch((cause: unknown) => {
      setHandled((was) => new Set([...was].filter((address) => !retry.has(address))));
      setFailure(messageOf(cause));
    });
  };
  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-background">
      {failure === null ? null : (
        <Notice tone="error" title="Restore stopped" className="mx-auto mt-6 max-w-5xl">
          {failure}
        </Notice>
      )}
      <SessionsPane
        rows={rows}
        now={Date.now()}
        onRestore={restore}
        waitOf={(machine) => lines.of(machine ?? null)}
        onDismiss={settle}
        running={runningNow}
        onShow={host.show}
        onPeek={host.peek}
        heading={heading}
      />
    </div>
  );
}
