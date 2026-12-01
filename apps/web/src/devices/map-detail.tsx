import { Badge, Button, Sheet } from "@doriface/ui";
import { Globe, Monitor, Server, Smartphone } from "lucide-react";
import type { ReactNode } from "react";
import type { DesktopPairedDevice } from "../desktop/pair-bridge.ts";
import { DEVICE_STATE_LABEL, STATE_LABEL, type DeviceRow, type MachineRow } from "./devices-model.ts";
import { CHIP } from "./hub-rows.tsx";
import { MachineActionButton } from "./machine-action.tsx";
import { MACHINE_TONE } from "./machine-tone.ts";

/** What the map has selected: this device, one machine, or one paired phone or browser. */
export type MapSubject =
  | { readonly kind: "self" }
  | { readonly kind: "machine"; readonly row: MachineRow }
  | { readonly kind: "device"; readonly row: DeviceRow; readonly stored: DesktopPairedDevice | null };

export interface DetailActions {
  readonly addMachine: () => void;
  readonly revoke: (device: DesktopPairedDevice) => void;
}

export const machineIcon = (row: MachineRow): ReactNode => (row.local ? <Monitor /> : <Server />);
export const deviceIcon = (row: DeviceRow): ReactNode => (row.browser ? <Globe /> : <Smartphone />);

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
            icon: machineIcon(subject.row),
            name: subject.row.name,
            line: [subject.row.subline, subject.row.detail].filter((part) => part !== "").join(" · "),
            chip: (
              <Badge tone={MACHINE_TONE[subject.row.state]} className={CHIP}>
                {STATE_LABEL[subject.row.state]}
              </Badge>
            ),
            action: <MachineActionButton row={subject.row} verb variant="primary" />,
          }
        : {
            icon: deviceIcon(subject.row),
            name: subject.row.name,
            line: [subject.row.subline, subject.row.detail].filter((part) => part !== "").join(" · "),
            chip: (
              <Badge tone={subject.row.state === "online" ? "done" : "neutral"} className={CHIP}>
                {DEVICE_STATE_LABEL[subject.row.state]}
              </Badge>
            ),
            action: (
              <Button
                size="sm"
                disabled={subject.stored === null}
                onClick={() => {
                  if (subject.stored !== null) actions.revoke(subject.stored);
                }}
              >
                Revoke…
              </Button>
            ),
          };
  return (
    <div data-slot="dmap-detail" className="flex min-w-0 items-center gap-3">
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
      </span>
      <span className="shrink-0">{parts.action}</span>
    </div>
  );
}

/** Desktop: the detail row under the map, always showing the selection. */
export function DetailRow(props: { readonly subject: MapSubject; readonly actions: DetailActions }) {
  return (
    <div className="border-t border-border px-4 py-3">
      <DetailBody {...props} />
    </div>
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
