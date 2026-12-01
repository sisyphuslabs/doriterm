import { Badge, Button, Dialog } from "@doriface/ui";
import { Globe, Smartphone } from "lucide-react";
import { useState } from "react";
import type { DesktopPairedDevice } from "../desktop/pair-bridge.ts";
import type { usePairedDevices } from "../settings/use-paired-devices.tsx";
import { DEVICE_STATE_LABEL, type deviceRows, type DeviceRow, type DeviceStateName } from "./devices-model.ts";
import { CHIP, Row, Section } from "./hub-rows.tsx";

/** The device a dialog shows; kept after it closes so the closing frames still name it. */
interface Shown {
  readonly row: DeviceRow;
  readonly device: DesktopPairedDevice | null;
}

const DEVICE_TONE: Readonly<Record<DeviceStateName, "done" | "neutral">> = {
  online: "done",
  idle: "neutral",
  paired: "neutral",
};

export function PairedSection({
  paired,
  devices,
}: {
  readonly paired: ReturnType<typeof usePairedDevices>;
  readonly devices: ReturnType<typeof deviceRows>;
}) {
  const { view, note } = paired;
  const [shown, show] = useState<Shown | null>(null);
  const [open, setOpen] = useState(false);
  const listed = view.kind === "listed" ? view.devices : [];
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
          devices.map((device) => {
            const stored = listed.find((each) => each.id === device.id) ?? null;
            return (
              <Row
                key={device.id}
                icon={device.browser ? <Globe /> : <Smartphone />}
                name={device.name}
                subline={device.subline}
                detail={device.detail}
                chip={
                  <Badge tone={DEVICE_TONE[device.state]} className={CHIP}>
                    {DEVICE_STATE_LABEL[device.state]}
                  </Badge>
                }
                action={
                  <Button
                    size="sm"
                    aria-label={`Open ${device.name}`}
                    onClick={() => {
                      show({ row: device, device: stored });
                      setOpen(true);
                    }}
                  >
                    Open
                  </Button>
                }
              />
            );
          })
        )}
      </Section>
      <DeviceDialog
        shown={shown}
        open={open}
        onClose={() => setOpen(false)}
        onRevoke={(device) => {
          setOpen(false);
          paired.ask(device);
        }}
      />
      {note === null ? null : (
        <p role="status" className="px-4 text-sm text-muted-foreground">
          {note}
        </p>
      )}
    </div>
  );
}

/** A paired device's facts and its one irreversible action, Revoke, which asks again before it happens. */
export function DeviceDialog({
  shown,
  open,
  onClose,
  onRevoke,
}: {
  readonly shown: Shown | null;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onRevoke: (device: DesktopPairedDevice) => void;
}) {
  const facts = shown === null ? [] : [shown.row.subline, shown.row.detail, DEVICE_STATE_LABEL[shown.row.state]];
  return (
    <Dialog
      open={open && shown !== null}
      title={shown?.row.name ?? "Device"}
      description={facts.filter((fact) => fact !== "").join(" · ")}
      className="w-[min(28rem,calc(100%-2rem))]"
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      actions={
        <>
          <Button
            variant="ghost"
            disabled={shown?.device === null}
            onClick={() => {
              if (shown?.device) onRevoke(shown.device);
            }}
          >
            Revoke…
          </Button>
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </>
      }
    />
  );
}
