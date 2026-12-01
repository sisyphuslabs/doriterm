import { Badge, Button } from "@doriface/ui";
import { Monitor, Plus, Server } from "lucide-react";
import { use, useMemo, useState, type ReactNode } from "react";
import { CHIP, Row, Section } from "./hub-rows.tsx";
import { PairedSection } from "./paired-section.tsx";
import { RevokeDeviceDialog, usePairedDevices } from "../settings/use-paired-devices.tsx";
import { useNow } from "../workspace/use-now.ts";
import { useHostInfoOf } from "../workspace/host-facts.ts";
import { useMachinesContext } from "../workspace/use-machines.ts";
import { LiveTerminalsContext } from "../workspace/use-shown.ts";
import { useSpaceSelection } from "../workspace/space-selection.ts";
import { machineCounts } from "./machine-counts.ts";
import { useMachineCounts } from "./use-machine-counts.ts";
import { deviceRows, machineRows, STATE_LABEL, type MachineRow, type MachineStateName } from "./devices-model.ts";

const TONE: Readonly<Record<MachineStateName, "done" | "working" | "blocked" | "neutral">> = {
  connected: "done",
  connecting: "working",
  needs_login: "blocked",
  unreachable: "neutral",
};

function MachineActionButton({ row }: { readonly row: MachineRow }) {
  const machines = useMachinesContext();
  const { select } = useSpaceSelection();
  const [busy, setBusy] = useState(false);
  const label = `${row.name}`;
  // Every row's one action reads "Open" (mockup 04); what opening does follows the state, and its name says so.
  switch (row.action) {
    case "open":
      return (
        <Button
          size="sm"
          aria-label={`Open ${label}`}
          onClick={() => {
            if (row.space !== undefined) select(row.space);
            else if (row.machine === null) machines.start({});
            else machines.newTerminalOn(row.machine);
          }}
        >
          Open
        </Button>
      );
    case "wait":
      return (
        <Button size="sm" disabled aria-label={`Open ${label}, connecting`}>
          Open
        </Button>
      );
    case "sign-in":
      return (
        <Button
          size="sm"
          aria-label={`Open ${label}: sign in`}
          onClick={() => machines.start({ argv: ["hc", "machine", "login", row.name] })}
        >
          Open
        </Button>
      );
    case "retry":
      return (
        <Button
          size="sm"
          loading={busy}
          aria-label={`Open ${label}: try to reach it again`}
          onClick={() => {
            if (row.machine === null) return;
            setBusy(true);
            void machines.retry(row.machine).finally(() => setBusy(false));
          }}
        >
          Open
        </Button>
      );
  }
}

const machineIcon = (row: MachineRow): ReactNode => (row.local ? <Monitor /> : <Server />);

/**
 * Every machine this window can show and every phone or browser paired to this computer, one row each with its state
 * and one action (#3091). It is the `devices` panel of the layout document, so it shows as a tab on every device and an
 * agent opens it with `dt.devices.show()`.
 */
export function DevicesHub({ heading = true }: { readonly heading?: boolean }) {
  const machines = useMachinesContext();
  const { spaces } = useSpaceSelection();
  const live = use(LiveTerminalsContext);
  const now = useNow(60_000);
  const paired = usePairedDevices();
  const counted = useMemo(
    () => machineCounts(spaces, (address) => live?.get(address)?.state === "live"),
    [spaces, live],
  );
  const counts = useMachineCounts(machines.entries, counted);
  const hostOf = useHostInfoOf();
  const rows = useMemo(
    () => machineRows(machines.entries, machines.views, counts, now, hostOf),
    [machines, counts, now, hostOf],
  );
  const devices = paired.view.kind === "listed" ? deviceRows(paired.view.devices, now) : [];
  return (
    <section
      aria-label="Devices"
      className="@container/hub flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-card"
      data-slot="devices-hub"
    >
      <div className="flex w-full flex-col gap-8 px-4 py-8 @xl/hub:px-8 @4xl/hub:px-10">
        <header className="flex flex-col gap-4 @xl/hub:flex-row @xl/hub:items-end @xl/hub:justify-between">
          <div className="flex min-w-0 flex-col gap-1">
            {heading ? <h1 className="text-2xl font-semibold text-foreground">Devices</h1> : null}
            <p className="text-prose text-muted-foreground [text-wrap:pretty]">
              Machines whose terminals this window can show, and phones paired to it.
            </p>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button onClick={() => machines.openConnect("phone")}>Pair a phone</Button>
            <Button variant="primary" onClick={() => machines.openConnect("computer")}>
              <Plus aria-hidden />
              Add machine
            </Button>
          </div>
        </header>
        <Section title="Machines" count={rows.length}>
          {rows.map((row) => (
            <Row
              key={row.id}
              icon={machineIcon(row)}
              name={row.name}
              subline={row.subline}
              detail={row.detail}
              chip={
                <Badge tone={TONE[row.state]} className={CHIP}>
                  {STATE_LABEL[row.state]}
                </Badge>
              }
              action={<MachineActionButton row={row} />}
            />
          ))}
        </Section>
        <PairedSection paired={paired} devices={devices} />
      </div>
      <RevokeDeviceDialog paired={paired} />
    </section>
  );
}
