import { cn, Input } from "@doriface/ui";
import { Monitor, Search } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import type { DesktopPairedDevice } from "../desktop/pair-bridge.ts";
import { DEVICE_STATE_LABEL, ROUTE_LABEL, STATE_LABEL, type DeviceRow, type MachineRow } from "./devices-model.ts";
import { MapLegend, ZoomControls } from "./map-chrome.tsx";
import { DetailRow, DetailSheet, deviceIcon, machineIcon, type DetailActions, type MapSubject } from "./map-detail.tsx";
import { layoutMap, TALL_BELOW, type MapBox, type MapMode } from "./map-layout.ts";
import { MapLinks, type LinkState } from "./map-links.tsx";
import { deviceKey, legendTones, mapItems, matches, movingIds } from "./map-model.ts";
import { usePausedAway, useReducedMotion, useToneChanges, useWidth } from "./map-motion.ts";
import { MapNode } from "./map-node.tsx";

const SELF = "self";
const NONE: ReadonlySet<string> = new Set();

/** Who is on the map and how each machine is reached, as one string: the layout is redone only when it changes. */
const shapeOf = (machines: readonly MachineRow[], devices: readonly DeviceRow[]) =>
  JSON.stringify([machines.map((row) => [row.id, row.route]), devices.map((row) => deviceKey(row.id))]);

/** The layout, redone when who is on the map, its width or its mode changes, never on a state change alone. */
function useLayout(machines: readonly MachineRow[], devices: readonly DeviceRow[], width: number, mode: MapMode) {
  const shape = shapeOf(machines, devices);
  return useMemo(
    () =>
      width === 0
        ? null
        : layoutMap(
            machines.map((row) => ({ id: row.id, route: row.route })),
            devices.map((row) => deviceKey(row.id)),
            width,
            mode,
          ),
    // `shape` stands for machines and devices: their arrays are new on every render, their shape is not.
    [shape, width, mode],
  );
}

/** The person's first job on the map: a machine that needs them, else this device. */
function firstSubject(machines: readonly MachineRow[]): string {
  return machines.find((row) => row.action === "sign-in" || row.action === "retry")?.id ?? SELF;
}

/**
 * The Devices hub's map (#3273): this device, every machine (grouped by route) and every paired phone or browser, with
 * a link each whose style says its state. Desktop shows the selection's one action under the map; a phone opens it in a
 * sheet. State changes restyle in place; the layout follows only who is on the map.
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
  const mode: MapMode = width > 0 && width < TALL_BELOW ? "tall" : "wide";
  const layout = useLayout(machines, devices, width, mode);
  const reduced = useReducedMotion();
  usePausedAway(frame);
  const items = useMemo(() => mapItems(machines, devices), [machines, devices]);
  const changes = useToneChanges(items);
  const moving = reduced ? NONE : movingIds(items);
  const [query, setQuery] = useState("");
  const [picked, pick] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const [zoom, setZoom] = useState(1);
  // A phone's map fits its width and scrolls with the page; only the wide map zooms.
  const scale = mode === "tall" ? 1 : zoom;
  const dimmed = (name: string) => query.trim() !== "" && !matches(name, query);
  const states = new Map<string, LinkState>(
    items.map((item) => [
      item.id,
      { tone: item.tone, moving: moving.has(item.id), dimmed: dimmed(item.name), changes: changes.get(item.id) ?? 0 },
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
    if (mode === "tall") setSheet(true);
  };
  const find = () => {
    const first = items.find((item) => !dimmed(item.name));
    if (first === undefined || query.trim() === "") return;
    pick(first.id);
    frame.current?.querySelector(`[data-slot="dmap-node"][data-id="${CSS.escape(first.id)}"]`)?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  };
  const nodeAt = new Map(layout?.nodes.map((node) => [node.id, node]));
  const routeOf = new Map(machines.map((row) => [row.id, row.route]));
  const reachable = machines.filter((row) => row.state === "connected").length;
  const node = (id: string, box: MapBox | undefined) => {
    if (box === undefined) return null;
    const state = states.get(id);
    const machine = machineOf.get(id);
    const device = deviceOf.get(id);
    const line =
      machine !== undefined
        ? [STATE_LABEL[machine.state], mode === "tall" ? ROUTE_LABEL[machine.route] : "", machine.detail]
        : device !== undefined
          ? [DEVICE_STATE_LABEL[device.state], device.subline]
          : [];
    return (
      <MapNode
        key={id}
        id={id}
        box={box}
        icon={machine !== undefined ? machineIcon(machine) : device !== undefined ? deviceIcon(device) : null}
        name={machine?.name ?? device?.name ?? id}
        line={line.filter((part) => part !== "").join(" · ")}
        tone={state?.tone ?? null}
        load={machine?.load}
        selected={chosen === id}
        dimmed={state?.dimmed ?? false}
        changes={state?.changes ?? 0}
        onSelect={select}
      />
    );
  };
  return (
    <div data-slot="devices-map" className="flex flex-col overflow-hidden rounded-lg border border-border bg-card">
      <div className="flex items-center gap-3 border-b border-border px-3 py-2">
        <label className="relative flex w-full max-w-64 items-center">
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
      </div>
      <div ref={frame} className="dmap" data-mode={mode} role="group" aria-label="Devices map">
        {layout === null ? null : (
          <div style={{ width: layout.width * scale, height: layout.height * scale }}>
            <div
              className="dmap-layer"
              style={{
                width: layout.width,
                height: layout.height,
                transform: scale === 1 ? undefined : `scale(${scale})`,
              }}
            >
              <MapLinks layout={layout} states={states} />
              {layout.headings.map((heading) => (
                <span
                  key={heading.label}
                  aria-hidden
                  className="dmap-heading"
                  style={{ transform: `translate(${heading.x}px, ${heading.y - 12}px)` }}
                >
                  {heading.label}
                </span>
              ))}
              {layout.links.map((link) =>
                link.pill === null ? null : (
                  <span
                    key={`pill:${link.id}`}
                    aria-hidden
                    className={cn("dmap-pill", states.get(link.id)?.dimmed === true && "dmap-dim")}
                    style={{ transform: `translate(${link.pill.x}px, ${link.pill.y}px) translate(-50%, -50%)` }}
                  >
                    {ROUTE_LABEL[routeOf.get(link.id) ?? "other"]}
                  </span>
                ),
              )}
              <MapNode
                id={SELF}
                box={layout.self}
                icon={<Monitor />}
                name="This device"
                line={`${reachable} of ${machines.length} machines reachable`}
                tone={null}
                selected={chosen === SELF}
                dimmed={false}
                changes={0}
                onSelect={select}
                self
              />
              {items.map((item) => node(item.id, nodeAt.get(item.id)))}
            </div>
          </div>
        )}
      </div>
      {mode === "wide" ? (
        <>
          <div className="flex items-center justify-between gap-3 border-t border-border px-3 py-1.5">
            <MapLegend tones={legendTones(items)} />
            <ZoomControls
              zoom={zoom}
              onZoom={setZoom}
              onFit={() => setZoom(layout === null ? 1 : Math.max(0.5, Math.min(1, width / layout.width)))}
            />
          </div>
          <DetailRow subject={subject} actions={actions} />
        </>
      ) : (
        <>
          <div className="border-t border-border px-3 py-2">
            <MapLegend tones={legendTones(items)} />
          </div>
          <DetailSheet subject={subject} actions={actions} open={sheet} onOpenChange={setSheet} />
        </>
      )}
    </div>
  );
}
