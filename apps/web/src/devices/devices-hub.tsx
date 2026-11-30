import { Badge, Button, cn } from "@doriface/ui";
import { Globe, Monitor, Plus, Server, Smartphone } from "lucide-react";
import { use, useMemo, useState, type ReactNode } from "react";
import { RevokeDeviceDialog, usePairedDevices } from "../settings/use-paired-devices.tsx";
import { useNow } from "../workspace/use-now.ts";
import { useMachinesContext } from "../workspace/use-machines.ts";
import { LiveTerminalsContext } from "../workspace/use-shown.ts";
import { useSpaceSelection } from "../workspace/space-selection.ts";
import {
  deviceRows,
  machineCounts,
  machineRows,
  STATE_LABEL,
  type MachineRow,
  type MachineStateName,
} from "./devices-model.ts";

const TONE: Readonly<Record<MachineStateName, "done" | "working" | "blocked" | "neutral">> = {
  connected: "done",
  connecting: "working",
  needs_login: "blocked",
  unreachable: "neutral",
};

/** hc's state as the mockup draws it: a pill one control-small tall, its word in body text. */
const CHIP = "h-6 rounded-full px-2.5 text-sm font-medium";

/** One row's five columns; under 36rem of width the detail joins the subline and the chip sits under the name. */
const ROW = cn(
  "grid min-h-14 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-2.5",
  "@xl/hub:grid-cols-[auto_minmax(0,1fr)_minmax(0,12rem)_7.5rem_6rem] @xl/hub:gap-x-4",
);

function Section({
  title,
  count,
  children,
}: {
  readonly title: string;
  readonly count: number;
  readonly children: ReactNode;
}) {
  const id = `devices-${title.toLowerCase().replace(/\s+/g, "-")}`;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="flex items-baseline justify-between px-4 text-sm font-medium text-muted-foreground">
        {title}
        <span className="tabular-nums">{count}</span>
      </h2>
      <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
        {children}
      </ul>
    </section>
  );
}

function Row({
  icon,
  name,
  subline,
  detail,
  chip,
  action,
}: {
  readonly icon: ReactNode;
  readonly name: string;
  readonly subline: string;
  readonly detail: string;
  readonly chip: ReactNode;
  readonly action: ReactNode;
}) {
  return (
    <li className={ROW}>
      <span
        aria-hidden
        className="flex size-8 items-center justify-center text-muted-foreground [&_svg:not([data-slot=spinner])]:size-5"
      >
        {icon}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-base font-medium text-foreground">{name}</span>
        <span className="truncate text-sm text-muted-foreground">{subline}</span>
        <span className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 @xl/hub:hidden">
          {chip}
          <span className="text-sm text-muted-foreground">{detail}</span>
        </span>
      </span>
      <span className="hidden truncate text-sm text-muted-foreground @xl/hub:block">{detail}</span>
      <span className="hidden @xl/hub:block">{chip}</span>
      <span className="flex justify-end @xl/hub:[&>button]:w-full">{action}</span>
    </li>
  );
}

function MachineActionButton({ row }: { readonly row: MachineRow }) {
  const machines = useMachinesContext();
  const { select } = useSpaceSelection();
  const [busy, setBusy] = useState(false);
  const label = `${row.name}`;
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
          aria-label={`Sign in to ${label}`}
          onClick={() => machines.start({ argv: ["hc", "machine", "login", row.name] })}
        >
          Sign in
        </Button>
      );
    case "retry":
      return (
        <Button
          size="sm"
          loading={busy}
          aria-label={`Retry ${label}`}
          onClick={() => {
            if (row.machine === null) return;
            setBusy(true);
            void machines.retry(row.machine).finally(() => setBusy(false));
          }}
        >
          Retry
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
  const counts = useMemo(
    () => machineCounts(spaces, (address) => live?.get(address)?.state === "live"),
    [spaces, live],
  );
  const rows = useMemo(() => machineRows(machines.entries, machines.views, counts, now), [machines, counts, now]);
  const devices = paired.view.kind === "listed" ? deviceRows(paired.view.devices, now) : [];
  return (
    <section
      aria-label="Devices"
      className="@container/hub flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-card"
      data-slot="devices-hub"
    >
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-4 py-8 @xl/hub:px-10 @xl/hub:py-12">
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

function PairedSection({
  paired,
  devices,
}: {
  readonly paired: ReturnType<typeof usePairedDevices>;
  readonly devices: ReturnType<typeof deviceRows>;
}) {
  const { view, note } = paired;
  const why =
    view.kind === "unsupported"
      ? "Paired phones and browsers are listed in the desktop app on the computer they were paired to."
      : view.kind === "asking"
        ? "Asking this computer's host…"
        : view.kind === "failed"
          ? view.reason
          : view.kind === "empty"
            ? "No phone or browser is paired with this computer."
            : null;
  return (
    <div className="flex flex-col gap-2">
      <Section title="Paired devices" count={devices.length}>
        {why !== null ? (
          <li className="px-4 py-3 text-sm text-muted-foreground">{why}</li>
        ) : (
          devices.map((device, index) => {
            const listed = view.kind === "listed" ? view.devices[index] : undefined;
            return (
              <Row
                key={device.id}
                icon={/browser|chrome|safari|firefox/i.test(device.name) ? <Globe /> : <Smartphone />}
                name={device.name}
                subline={device.subline}
                detail=""
                chip={
                  <Badge tone="done" className={CHIP}>
                    Paired
                  </Badge>
                }
                action={
                  <Button size="sm" aria-label={`Revoke ${device.name}`} onClick={() => paired.ask(listed ?? null)}>
                    Revoke
                  </Button>
                }
              />
            );
          })
        )}
      </Section>
      {note === null ? null : (
        <p role="status" className="px-4 text-sm text-muted-foreground">
          {note}
        </p>
      )}
    </div>
  );
}
