import { SegmentedControl } from "@doriface/ui";
import { HUB_VIEWS } from "../../../../web/src/devices/devices-hub.tsx";
import { DevicesMap } from "../../../../web/src/devices/devices-map.tsx";
import type { DeviceRow, MachineRow } from "../../../../web/src/devices/devices-model.ts";
import { HubHeader } from "../../../../web/src/devices/hub-rows.tsx";
import { useSceneClock } from "../clock.ts";

const LOOP_MS = 10_000;
const REACHED_AT = 3_000;
const PHONE_ON_AT = 5_600;
const noop = () => undefined;

function machinesAt(ms: number): readonly MachineRow[] {
  const reached = ms >= REACHED_AT;
  return [
    {
      id: "m1",
      machine: null,
      name: "studio",
      local: true,
      state: "connected",
      subline: "This machine · macOS",
      detail: "4 terminals · load 1.8",
      action: "open",
      space: "api",
      route: "local",
      terminals: 4,
      load: 1.8,
      problem: undefined,
      member: undefined,
    },
    {
      id: "m2",
      machine: "build-box",
      name: "build-box",
      local: false,
      state: reached ? "connected" : "connecting",
      subline: "Linux · x86_64 · via relay",
      detail: reached ? "2 terminals · load 0.6" : "Reaching it now",
      action: reached ? "open" : "wait",
      space: "infra",
      route: "relay",
      terminals: reached ? 2 : undefined,
      load: reached ? 0.6 : undefined,
      problem: undefined,
      member: undefined,
    },
    {
      id: "m3",
      machine: "pi",
      name: "pi",
      local: false,
      state: "unreachable",
      subline: "Linux · aarch64 · last seen 2h ago",
      detail: "Asleep or offline",
      action: "retry",
      space: undefined,
      route: "relay",
      terminals: undefined,
      load: undefined,
      problem: undefined,
      member: undefined,
    },
  ];
}

function devicesAt(ms: number): readonly DeviceRow[] {
  return [
    {
      id: "d1",
      name: "iPhone",
      browser: false,
      state: ms >= PHONE_ON_AT ? "online" : "idle",
      subline: "Safari · paired 3 days ago",
      detail: "Can type into lanes",
    },
    {
      id: "d2",
      name: "Work laptop",
      browser: true,
      state: "paired",
      subline: "app.doriterm.com · Chrome",
      detail: "Read only",
    },
  ];
}

/** The Devices hub's map: build-box comes back over the relay and the phone comes on, each link changing as it does. */
export function DevicesScene() {
  const { ms } = useSceneClock(LOOP_MS);
  return (
    <section aria-label="Devices" className="@container/hub flex h-full min-h-0 flex-col overflow-hidden bg-card">
      <div className="flex w-full flex-col gap-6 px-4 py-8 @xl/hub:px-8 @4xl/hub:px-10">
        <HubHeader heading onPair={noop} onAdd={noop} />
        <SegmentedControl
          label="Show devices as"
          options={HUB_VIEWS}
          value="map"
          onValueChange={noop}
          className="self-start"
        />
        <DevicesMap
          machines={machinesAt(ms)}
          devices={devicesAt(ms)}
          stored={() => null}
          actions={{ addMachine: noop, revoke: noop, disconnect: null }}
        />
      </div>
    </section>
  );
}
