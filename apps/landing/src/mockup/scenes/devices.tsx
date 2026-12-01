import { Globe, Monitor, Server, Smartphone } from "lucide-react";
import { Badge, Button } from "@doriface/ui";
import {
  DEVICE_STATE_LABEL,
  DEVICE_STATE_TONE,
  STATE_LABEL,
  STATE_TONE,
  type DeviceStateName,
  type MachineStateName,
} from "../../../../web/src/devices/devices-model.ts";
import { CHIP, HubHeader, Row, Section } from "../../../../web/src/devices/hub-rows.tsx";
import { useSceneClock } from "../clock.ts";

const LOOP_MS = 10_000;
const REACHED_AT = 3_000;
const PHONE_ON_AT = 5_600;
const noop = () => undefined;

interface Machine {
  readonly name: string;
  readonly local: boolean;
  readonly state: MachineStateName;
  readonly subline: string;
  readonly detail: string;
}

interface Device {
  readonly name: string;
  readonly browser: boolean;
  readonly state: DeviceStateName;
  readonly subline: string;
  readonly detail: string;
}

function machinesAt(ms: number): readonly Machine[] {
  const reached = ms >= REACHED_AT;
  return [
    {
      name: "studio",
      local: true,
      state: "connected",
      subline: "This machine · macOS",
      detail: "4 terminals · load 1.8",
    },
    {
      name: "build-box",
      local: false,
      state: reached ? "connected" : "connecting",
      subline: "Linux · x86_64 · via relay",
      detail: reached ? "2 terminals · load 0.6" : "Reaching it now",
    },
    {
      name: "pi",
      local: false,
      state: "unreachable",
      subline: "Linux · aarch64 · last seen 2h ago",
      detail: "Asleep or offline",
    },
  ];
}

function devicesAt(ms: number): readonly Device[] {
  return [
    {
      name: "iPhone",
      browser: false,
      state: ms >= PHONE_ON_AT ? "online" : "idle",
      subline: "Safari · paired 3 days ago",
      detail: "Can type into lanes",
    },
    { name: "Work laptop", browser: true, state: "paired", subline: "app.doriterm.com · Chrome", detail: "Read only" },
  ];
}

/** The Devices hub: build-box comes back, a phone comes on, and every row keeps one Open action. */
export function DevicesScene() {
  const { ms } = useSceneClock(LOOP_MS);
  const machines = machinesAt(ms);
  const devices = devicesAt(ms);
  return (
    <section aria-label="Devices" className="@container/hub flex h-full min-h-0 flex-col overflow-hidden bg-card">
      <div className="flex w-full flex-col gap-8 px-4 py-8 @xl/hub:px-8 @4xl/hub:px-10">
        <HubHeader heading onPair={noop} onAdd={noop} />
        <Section title="Machines" count={machines.length}>
          {machines.map((machine) => (
            <Row
              key={machine.name}
              icon={machine.local ? <Monitor /> : <Server />}
              name={machine.name}
              subline={machine.subline}
              detail={machine.detail}
              chip={
                <Badge tone={STATE_TONE[machine.state]} className={CHIP}>
                  {STATE_LABEL[machine.state]}
                </Badge>
              }
              action={
                <Button size="sm" disabled={machine.state === "connecting"}>
                  Open
                </Button>
              }
            />
          ))}
        </Section>
        <Section title="Paired devices" count={devices.length}>
          {devices.map((device) => (
            <Row
              key={device.name}
              icon={device.browser ? <Globe /> : <Smartphone />}
              name={device.name}
              subline={device.subline}
              detail={device.detail}
              chip={
                <Badge tone={DEVICE_STATE_TONE[device.state]} className={CHIP}>
                  {DEVICE_STATE_LABEL[device.state]}
                </Badge>
              }
              action={<Button size="sm">Open</Button>}
            />
          ))}
        </Section>
      </div>
    </section>
  );
}
