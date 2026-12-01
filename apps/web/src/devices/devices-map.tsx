import { Input } from "@doriface/ui";
import { Search } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import type { DesktopPairedDevice } from "../desktop/pair-bridge.ts";
import { DEVICE_STATE_LABEL, STATE_LABEL, type DeviceRow, type MachineRow } from "./devices-model.ts";
import { MapLegend, MapStats } from "./map-chrome.tsx";
import {
  DetailPanel,
  DetailSheet,
  deviceIcon,
  machineIcon,
  type DetailActions,
  type MapSubject,
} from "./map-detail.tsx";
import { COMPACT_BELOW, layoutOrbit, type MapEntry, type MapMode, type OrbitLayout } from "./map-layout.ts";
import { MapLinks } from "./map-links.tsx";
import { deviceKey, legendTones, mapCounts, mapItems, matches, movingIds, type LinkState } from "./map-model.ts";
import { usePausedAway, useReducedMotion, useToneChanges, useWidth } from "./map-motion.ts";
import { HubNode, MapNode } from "./map-node.tsx";

const SELF = "self";
const NONE: ReadonlySet<string> = new Set();
/** A compact orbit names every node while it has this few; past it only the ones that need attention. */
const NAME_ALL_UP_TO = 8;

/** The layout, redone when who is on the map, its width or its mode changes, never on a state change alone. */
function useLayout(entries: readonly MapEntry[], width: number, mode: MapMode): OrbitLayout | null {
  const shape = JSON.stringify(entries);
  // `shape` stands for the entries: the array is new on every render, its content is not.
  return useMemo(() => (width === 0 ? null : layoutOrbit(entries, width, mode)), [shape, width, mode]);
}

/** The person's first job on the map: a machine that needs them, else this device. */
function firstSubject(machines: readonly MachineRow[]): string {
  return machines.find((row) => row.action === "sign-in" || row.action === "retry")?.id ?? SELF;
}

/** The relay's shimmer: an HTML ring over the shell, turned by transform alone so the compositor runs it. */
function Shimmer({ layout }: { readonly layout: OrbitLayout }) {
  const outer = layout.relay.r + layout.relay.band / 2;
  const inner = layout.relay.r - layout.relay.band / 2;
  const ring = `radial-gradient(circle, transparent ${inner - 0.5}px, #000 ${inner}px, #000 ${outer - 0.5}px, transparent ${outer}px)`;
  return (
    <span
      aria-hidden
      className="dmap-shimmer"
      style={{
        left: layout.center.x - outer,
        top: layout.center.y - outer,
        width: outer * 2,
        height: outer * 2,
        mask: ring,
        WebkitMask: ring,
      }}
    />
  );
}

/**
 * The Devices hub's map (#3329): one orbit after GOAT's Fleet graph. This device at the centre inside the Encrypted
 * Relay, every machine and paired device around it with its terminals as satellites, each link styled by its state and
 * sealed at the relay's gate; direct links pass under the relay. A wide card shows the selection's panel beside the
 * orbit; a compact one opens it in a sheet. State changes restyle in place; the layout follows only who is on the map.
 */
export function DevicesMap({
  machines,
  devices,
  stored,
  actions,
}: {
  readonly machines: readonly MachineRow[];
  readonly devices: readonly DeviceRow[];
  readonly stored: (id: string) => DesktopPairedDevice | null;
  readonly actions: DetailActions;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const width = useWidth(frame);
  const mode: MapMode = width > 0 && width < COMPACT_BELOW ? "compact" : "wide";
  const entries = useMemo<MapEntry[]>(
    () => [
      ...machines.map((row) => ({ id: row.id, route: row.route, name: row.name })),
      ...devices.map((row) => ({ id: deviceKey(row.id), route: "relay" as const, name: row.name, device: true })),
    ],
    [machines, devices],
  );
  const layout = useLayout(entries, width, mode);
  const reduced = useReducedMotion();
  usePausedAway(frame);
  const items = useMemo(() => mapItems(machines, devices), [machines, devices]);
  const changes = useToneChanges(items);
  const moving = reduced ? NONE : movingIds(items);
  const [query, setQuery] = useState("");
  const [picked, pick] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const dimmed = (name: string) => query.trim() !== "" && !matches(name, query);
  const states = new Map<string, LinkState>(
    items.map((item) => [
      item.id,
      {
        tone: item.tone,
        moving: moving.has(item.id),
        dimmed: dimmed(item.name),
        changes: changes.get(item.id) ?? 0,
        terminals: item.terminals,
      },
    ]),
  );
  const machineOf = new Map(machines.map((row) => [row.id, row]));
  const deviceOf = new Map(devices.map((row) => [deviceKey(row.id), row]));
  const chosen = picked ?? firstSubject(machines);
  const subject: MapSubject = (() => {
    const machine = machineOf.get(chosen);
    if (machine !== undefined) return { kind: "machine", row: machine };
    const device = deviceOf.get(chosen);
    if (device !== undefined) return { kind: "device", row: device, stored: stored(device.id) };
    return { kind: "self" };
  })();
  const select = (id: string) => {
    pick(id);
    if (mode === "compact") setSheet(true);
  };
  const find = () => {
    const first = items.find((item) => !dimmed(item.name));
    if (first !== undefined && query.trim() !== "") pick(first.id);
  };
  const reachable = machines.filter((row) => row.state === "connected").length;
  const counts = mapCounts(items);
  const itemOf = new Map(items.map((item) => [item.id, item]));
  return (
    <div data-slot="devices-map" className="dmap-card">
      <div className="flex flex-col gap-2 border-b border-border px-3 py-2 @2xl/dmap:flex-row @2xl/dmap:items-center">
        <label className="relative flex w-full max-w-64 shrink-0 items-center">
          <Search aria-hidden className="pointer-events-none absolute left-2.5 size-4 text-muted-foreground" />
          <Input
            type="search"
            aria-label="Find a machine"
            placeholder="Find a machine"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") find();
            }}
            className="pl-8"
          />
        </label>
        <MapStats reachable={reachable} machines={machines.length} {...counts} />
      </div>
      <div className="dmap-body">
        <div className="flex min-w-0 flex-col">
          <div ref={frame} className="dmap" data-mode={mode} role="group" aria-label="Devices map">
            {layout === null ? null : (
              <div className="dmap-layer" style={{ width: layout.width, height: layout.height }}>
                {reduced || counts.sealed === 0 ? null : <Shimmer layout={layout} />}
                <MapLinks layout={layout} states={states} reduced={reduced} />
                <HubNode
                  center={layout.center}
                  line={`${reachable} of ${machines.length} machines reachable`}
                  selected={chosen === SELF}
                  onSelect={() => select(SELF)}
                />
                {layout.nodes.map((node) => {
                  const item = itemOf.get(node.id);
                  const state = states.get(node.id);
                  if (item === undefined || state === undefined) return null;
                  const machine = machineOf.get(node.id);
                  const device = deviceOf.get(node.id);
                  const word =
                    machine !== undefined
                      ? STATE_LABEL[machine.state]
                      : device !== undefined
                        ? DEVICE_STATE_LABEL[device.state]
                        : "";
                  const detail = machine?.detail ?? device?.subline ?? "";
                  const attention = item.tone === "connecting" || item.tone === "login" || item.tone === "unreachable";
                  return (
                    <MapNode
                      key={node.id}
                      node={node}
                      icon={
                        machine !== undefined ? machineIcon(machine) : device !== undefined ? deviceIcon(device) : null
                      }
                      name={item.name}
                      line={[word, detail].filter((part) => part !== "").join(" · ")}
                      word={word}
                      tone={item.tone}
                      terminals={item.terminals}
                      selected={chosen === node.id}
                      dimmed={state.dimmed}
                      changes={state.changes}
                      sealed={item.path === "relay"}
                      named={mode === "wide" || attention || chosen === node.id || items.length <= NAME_ALL_UP_TO}
                      onSelect={select}
                    />
                  );
                })}
              </div>
            )}
          </div>
          <div className="border-t border-border px-3 py-2">
            <MapLegend
              tones={legendTones(items)}
              relay={items.some((item) => item.path === "relay")}
              direct={counts.direct > 0}
            />
          </div>
        </div>
        {mode === "wide" ? (
          <DetailPanel subject={subject} actions={actions} />
        ) : (
          <DetailSheet subject={subject} actions={actions} open={sheet} onOpenChange={setSheet} />
        )}
      </div>
    </div>
  );
}
