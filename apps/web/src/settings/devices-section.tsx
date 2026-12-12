import { useMachineName } from "../connection/attached-name.ts";
import { Button, SettingRow, TechnicalDetails } from "@doriface/ui";
import { Laptop, Monitor, Server } from "lucide-react";
import type { ReactNode } from "react";
import { hostFailure } from "../connection/host-failure.ts";
import { useConnection, useConnectionSettings, type ConnectionState } from "../connection/store.ts";
import { hostRouteOf } from "./host-route.ts";
import { PairDeviceOffer } from "./pair-device-offer.tsx";
import { deviceSummary, type PairedDevicesView } from "./paired-devices.ts";
import { RevokeDeviceDialog, usePairedDevices } from "./use-paired-devices.tsx";
import { sessionPathLabel } from "./session-path.ts";
import { linkFacts } from "./round-trip.ts";
import { useHostRoundTrip } from "./use-host-round-trip.ts";
import { desktopBridge } from "../desktop/bridge.ts";
import { admissionText, useAdmission } from "../mesh/admission.ts";
import { useBrowserMembership } from "../mesh/membership-state.ts";
import { MembershipDeviceSection } from "./membership-device.tsx";

function describe(state: ConnectionState): ReactNode {
  switch (state.phase) {
    case "open":
      // A session being carried on is not connected: say why the host is not back, once a dial has said (#496).
      if (state.resuming === true)
        return state.resumeFailure === undefined ? "Reconnecting" : hostFailure(state.resumeFailure);
      return "Connected";
    case "connecting":
      // A redial keeps saying why the host is not back, as a session being carried on does (#496, #3084).
      return state.lastFailure === undefined ? "Connecting" : hostFailure(state.lastFailure);
    case "failed":
      return (
        <>
          {hostFailure(state.error)}
          {/* The transport's own words (a close code) only behind a disclosure, for a report (#477, #3439). */}
          <TechnicalDetails details={state.error.message} label="the connection to this host" />
        </>
      );
    case "host-failed":
      return state.failure.message;
    case "unconfigured":
      return "Not paired yet";
  }
}

function label(icon: ReactNode, text: string, prefix = "") {
  return (
    <span className="flex items-start gap-2 [&_svg:not([data-slot=spinner])]:size-4 [&_svg]:text-muted-foreground">
      {/* One line tall, so the icon centres on the text's first line however many lines the text takes. */}
      <span className="flex h-[1lh] shrink-0 items-center">{icon}</span>
      <span className="min-w-0">
        {prefix}
        {text}
      </span>
    </span>
  );
}

/** What the paired-devices row says above the list: why it is empty, or what revoking does. */
function devicesDescription(view: PairedDevicesView): string {
  switch (view.kind) {
    case "unsupported":
      return "";
    case "asking":
      return "Asking this computer's host…";
    case "failed":
      return view.reason;
    case "empty":
      return "No phone or browser is paired with this computer.";
    case "listed":
      return "These devices reach this computer's terminals. Revoking one closes its session at once.";
  }
}

/**
 * This device, the host it is set up for, — on this computer's own host — the offer that pairs a new device to it and
 * the devices already paired. The list and the revoke come from the shell, which asks the running host over its
 * token-guarded loopback, so a member revokes a lost phone from the computer it was paired to, with no terminal.
 */
function PairedDevicesSection() {
  const state = useConnection();
  const attachedName = useMachineName(state.phase === "open" ? state.connection : null);
  const settings = useConnectionSettings();
  const route = hostRouteOf(settings);
  const admission = useAdmission(settings.hostId);
  const roundTrip = useHostRoundTrip(state.phase === "open" ? state.connection : null);
  const paired = usePairedDevices();
  const { view, note } = paired;
  // The host names itself as it answers; that name is kept beside the paired host, so the row still names it once the
  // link drops or the page is loaded again while it is down (#496). The id is only left when no name was ever learned.
  const name = state.phase === "open" ? attachedName : settings.hostName;
  const host = name !== "" ? name : settings.mode === "relay" ? settings.hostId || "No host" : settings.loopbackUrl;

  return (
    <>
      <SettingRow
        title={label(<Monitor aria-hidden />, desktopBridge() === null ? "This browser" : host)}
        description={
          desktopBridge() !== null ? "This device" : state.phase === "open" ? admissionText(admission) : "Not in a mesh"
        }
        control={null}
      />
      <SettingRow
        title={label(<Server aria-hidden />, host, desktopBridge() === null ? "Connected through " : "")}
        description={
          <>
            {describe(state)}
            {state.phase === "open" ? (
              <span className="block text-muted-foreground">
                {sessionPathLabel(state.path, state.directReason)}
                {linkFacts(state.connectMs, roundTrip).map((fact) =>
                  fact.kind === "connect" ? ` · connected in ${fact.ms} ms` : ` · ${fact.ms} ms round trip`,
                )}
              </span>
            ) : route.label === undefined ? null : (
              <span className="block text-muted-foreground">{route.label}</span>
            )}
          </>
        }
        control={null}
      />
      {/* A connected browser is in its machine's mesh or being added to it; it is not asked to join one (#3069). */}
      {desktopBridge() === null && state.phase !== "open" ? (
        <Button render={<a href="/join" />}>Join a mesh</Button>
      ) : null}
      <PairDeviceOffer />
      {view.kind === "unsupported" ? null : (
        <>
          <SettingRow
            title={label(<Laptop aria-hidden />, "Other devices")}
            description={devicesDescription(view)}
            control={null}
          />
          {view.kind === "listed"
            ? view.devices.map((device) => (
                <SettingRow
                  key={device.id}
                  title={device.name}
                  description={deviceSummary(device)}
                  control={<Button onClick={() => paired.ask(device)}>Revoke</Button>}
                />
              ))
            : null}
          {note === null ? null : (
            <p role="status" className="text-prose text-muted-foreground">
              {note}
            </p>
          )}
        </>
      )}
      <RevokeDeviceDialog paired={paired} />
    </>
  );
}

export function DevicesSection() {
  const mesh = useBrowserMembership();
  return mesh.phase !== "empty" && desktopBridge() === null ? <MembershipDeviceSection /> : <PairedDevicesSection />;
}
