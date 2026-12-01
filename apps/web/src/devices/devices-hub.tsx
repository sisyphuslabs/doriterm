import { Badge, Button, SegmentedControl } from "@doriface/ui";
import { Plus } from "lucide-react";
import { use, useMemo, useState } from "react";
import { CHIP, Row, Section } from "./hub-rows.tsx";
import { PairedSection } from "./paired-section.tsx";
import { RevokeDeviceDialog, usePairedDevices } from "../settings/use-paired-devices.tsx";
import { guardedLocalStorage } from "../storage/guarded.ts";
import { useNow } from "../workspace/use-now.ts";
import { useHostInfoOf } from "../workspace/host-facts.ts";
import { useMachinesContext } from "../workspace/use-machines.ts";
import { LiveTerminalsContext } from "../workspace/use-shown.ts";
import { useSpaceSelection } from "../workspace/space-selection.ts";
import { machineCounts } from "./machine-counts.ts";
import { useMachineCounts } from "./use-machine-counts.ts";
import { deviceRows, machineRows, STATE_LABEL } from "./devices-model.ts";
import { DevicesMap } from "./devices-map.tsx";
import { MachineActionButton } from "./machine-action.tsx";
import { MACHINE_TONE } from "./machine-tone.ts";
import { machineIcon } from "./map-detail.tsx";

type HubView = "map" | "list";

const VIEW_KEY = "doriterm.devices.view";

const VIEWS = [
  { value: "map", label: "Map" },
  { value: "list", label: "List" },
] as const;

/** The view this device last chose; the map until it chose the list. */
function useHubView(): readonly [HubView, (view: HubView) => void] {
  const [view, setView] = useState<HubView>(() =>
    guardedLocalStorage().getItem(VIEW_KEY) === "list" ? "list" : "map",
  );
  return [
    view,
    (next) => {
      guardedLocalStorage().setItem(VIEW_KEY, next);
      setView(next);
    },
  ];
}

/**
 * Every machine this window can show and every phone or browser paired to this computer (#3091): as a map of how this
 * device reaches each of them (#3273) or as rows, one each with its state and one action. It is the `devices` panel of
 * the layout document, so it shows as a tab on every device and an agent opens it with `dt.devices.show()`.
 */
export function DevicesHub({ heading = true }: { readonly heading?: boolean }) {
  const machines = useMachinesContext();
  const { spaces } = useSpaceSelection();
  const live = use(LiveTerminalsContext);
  const now = useNow(60_000);
  const paired = usePairedDevices();
  const [view, setView] = useHubView();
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
  const devices = useMemo(
    () => (paired.view.kind === "listed" ? deviceRows(paired.view.devices, now) : []),
    [paired.view, now],
  );
  const listed = paired.view.kind === "listed" ? paired.view.devices : [];
  return (
    <section
      aria-label="Devices"
      className="@container/hub flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-card"
      data-slot="devices-hub"
    >
      <div className="flex w-full flex-col gap-6 px-4 py-8 @xl/hub:px-8 @4xl/hub:px-10">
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
        <SegmentedControl
          label="Show devices as"
          options={VIEWS}
          value={view}
          onValueChange={setView}
          className="self-start"
        />
        {view === "map" ? (
          <DevicesMap
            machines={rows}
            devices={devices}
            stored={(id) => listed.find((device) => device.id === id) ?? null}
            actions={{ addMachine: () => machines.openConnect("computer"), revoke: (device) => paired.ask(device) }}
          />
        ) : (
          <>
            <Section title="Machines" count={rows.length}>
              {rows.map((row) => (
                <Row
                  key={row.id}
                  icon={machineIcon(row)}
                  name={row.name}
                  subline={row.subline}
                  detail={row.detail}
                  chip={
                    <Badge tone={MACHINE_TONE[row.state]} className={CHIP}>
                      {STATE_LABEL[row.state]}
                    </Badge>
                  }
                  action={<MachineActionButton row={row} />}
                />
              ))}
            </Section>
            <PairedSection paired={paired} devices={devices} />
          </>
        )}
      </div>
      <RevokeDeviceDialog paired={paired} />
    </section>
  );
}
