import { Button, Sheet, TechnicalDetails } from "@doriface/ui";
import { Globe, Lock, Monitor, Server, Smartphone } from "lucide-react";
import type { DesktopPairedDevice } from "../desktop/pair-bridge.ts";
import {
  DEVICE_STATE_LABEL,
  DEVICE_STATE_TONE,
  STATE_LABEL,
  type DeviceRow,
  type MachineRow,
} from "./devices-model.ts";
import { StatusText } from "./hub-rows.tsx";
import { MachineActionButton } from "./machine-action.tsx";
import { MACHINE_TONE } from "./machine-tone.ts";

/** What the map has selected: this device, one machine, or one paired phone or browser. */
export type MapSubject =
  | { readonly kind: "self" }
  | { readonly kind: "machine"; readonly row: MachineRow }
  | { readonly kind: "device"; readonly row: DeviceRow; readonly stored: DesktopPairedDevice | null };

export interface DetailActions {
  readonly addMachine: () => void;
  /** Asks before a paired device is revoked; null where this client cannot revoke (no desktop shell, #2002). */
  readonly revoke: ((device: DesktopPairedDevice) => void) | null;
  /** Asks before a mesh member leaves the mesh (#3439); null where this page can reach no revoke. */
  readonly disconnect: ((row: MachineRow) => void) | null;
}

/** How the selection is reached, drawn as three stops: this device, the relay or a direct line, then the node. */
function RouteTrace({ subject }: { readonly subject: MapSubject }) {
  if (subject.kind === "self") return null;
  const route = subject.kind === "device" ? "relay" : subject.row.route;
  if (route === "local") return null;
  const relay = route === "relay";
  const away = subject.kind === "machine" ? subject.row.state !== "connected" : subject.row.state !== "online";
  return (
    <ol aria-label="Route" className="dmap-route" data-relay={relay || undefined} data-away={away || undefined}>
      <li>
        <span aria-hidden className="dmap-route-stop" />
        This device
      </li>
      <li data-hop>
        {relay ? (
          <>
            <span aria-hidden className="dmap-route-lock">
              <Lock />
            </span>
            <span>
              <span className="text-foreground">Encrypted Relay</span> · end-to-end encrypted
            </span>
          </>
        ) : (
          <>
            <span aria-hidden className="dmap-route-stop" />
            {route === "ssh" ? "Direct · ssh" : "Direct · its own command"}
          </>
        )}
      </li>
      <li>
        <span aria-hidden className="dmap-route-stop" data-end />
        <span className="truncate">{subject.row.name}</span>
      </li>
    </ol>
  );
}

export function MachineIcon({ row }: { readonly row: MachineRow }) {
  return row.local ? <Monitor /> : <Server />;
}

export function DeviceIcon({ row }: { readonly row: DeviceRow }) {
  return row.browser ? <Globe /> : <Smartphone />;
}

/** The selected node's facts and its one action, laid out as the row under the map (desktop) or a sheet's body. */
function DetailBody({ subject, actions }: { readonly subject: MapSubject; readonly actions: DetailActions }) {
  const parts =
    subject.kind === "self"
      ? {
          icon: <Monitor />,
          name: "This device",
          line: "The window you are using; every link on the map starts here.",
          chip: null,
          action: (
            <Button size="sm" variant="primary" onClick={actions.addMachine}>
              Add machine
            </Button>
          ),
        }
      : subject.kind === "machine"
        ? {
            icon: <MachineIcon row={subject.row} />,
            name: subject.row.name,
            line: [subject.row.subline, subject.row.detail].filter((part) => part !== "").join(" · "),
            chip: (
              <StatusText status={{ label: STATE_LABEL[subject.row.state], tone: MACHINE_TONE[subject.row.state] }} />
            ),
            details: subject.row.problem?.details ?? null,
            action: (
              <span className="flex flex-wrap justify-end gap-2">
                {actions.disconnect !== null && subject.row.member !== undefined ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-destructive"
                    aria-label={`Disconnect ${subject.row.name}\u2026`}
                    onClick={() => actions.disconnect?.(subject.row)}
                  >
                    Disconnect…
                  </Button>
                ) : null}
                <MachineActionButton row={subject.row} verb variant="primary" />
              </span>
            ),
          }
        : {
            icon: <DeviceIcon row={subject.row} />,
            name: subject.row.name,
            line: [subject.row.subline, subject.row.detail].filter((part) => part !== "").join(" · "),
            chip: (
              <StatusText
                status={{ label: DEVICE_STATE_LABEL[subject.row.state], tone: DEVICE_STATE_TONE[subject.row.state] }}
              />
            ),
            action:
              actions.revoke === null ? null : (
                <Button
                  size="sm"
                  disabled={subject.stored === null}
                  onClick={() => {
                    if (subject.stored !== null) actions.revoke?.(subject.stored);
                  }}
                >
                  Revoke…
                </Button>
              ),
          };
  return (
    <div data-slot="dmap-detail" className="dmap-detail">
      <div className="flex min-w-0 items-center gap-3">
        <span
          aria-hidden
          className="flex size-8 shrink-0 items-center justify-center text-muted-foreground [&_svg:not([data-slot=spinner])]:size-5"
        >
          {parts.icon}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-base font-medium text-foreground">{parts.name}</span>
            {parts.chip}
          </span>
          <span className="text-sm text-muted-foreground [text-wrap:pretty]">{parts.line}</span>
          {"details" in parts ? <TechnicalDetails details={parts.details ?? null} label={parts.name} /> : null}
        </span>
      </div>
      <RouteTrace subject={subject} />
      <span className="dmap-detail-action">{parts.action}</span>
    </div>
  );
}

/** Desktop: the selection's panel beside the orbit (under it on a narrower card), always showing the selection. */
export function DetailPanel(props: { readonly subject: MapSubject; readonly actions: DetailActions }) {
  return (
    <aside aria-label="Selected" className="dmap-panel">
      <DetailBody {...props} />
    </aside>
  );
}

/** Phone: a bottom sheet with the same facts and action, opened by tapping a node. */
export function DetailSheet({
  subject,
  actions,
  open,
  onOpenChange,
}: {
  readonly subject: MapSubject;
  readonly actions: DetailActions;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const title = subject.kind === "self" ? "This device" : subject.row.name;
  return (
    <Sheet title={title} side="bottom" open={open} onOpenChange={onOpenChange}>
      <div className="px-4 pb-6">
        <DetailBody subject={subject} actions={actions} />
      </div>
    </Sheet>
  );
}
