import { cn, SegmentedControl } from "@doriface/ui";
import { use, useMemo, useState } from "react";
import { HubHeader, Row, Section } from "./hub-rows.tsx";
import { PairedSection } from "./paired-section.tsx";
import { RecentPairings } from "./recent-pairings.tsx";
import { RevokeDeviceDialog, usePairedDevices } from "../settings/use-paired-devices.tsx";
import { guardedLocalStorage } from "../storage/guarded.ts";
import { useNow } from "../workspace/use-now.ts";
import { useHostInfoOf } from "../workspace/host-facts.ts";
import { useCutOff } from "../roster/line-wait.ts";
import { useMachinesContext } from "../roster/use-machines.ts";
import { LiveTerminalsContext } from "../roster/live-terminals.ts";
import { useSpaceSelection } from "../workspace/space-selection.ts";
import { machineCounts } from "./machine-counts.ts";
import { useMachineCounts } from "./use-machine-counts.ts";
import { deviceRows, machineRows, STATE_LABEL } from "./devices-model.ts";
import { DevicesMap } from "./devices-map.tsx";
import { MachineRowActions } from "./machine-row-actions.tsx";
import { DisconnectMachineDialog } from "../mesh/disconnect-machine.tsx";
import { useMeshRevoke } from "../mesh/use-mesh-revoke.ts";
import type { MachineRow } from "./devices-model.ts";
import { MACHINE_TONE } from "./machine-tone.ts";
import { MachineIcon } from "./map-detail.tsx";
import { machineGroups } from "./machine-groups.ts";
import { HUB_VIEWS } from "./hub-views.ts";
import { SegmentView } from "../workspace/segment-view.tsx";

type HubView = "map" | "list";

const VIEW_KEY = "doriterm.devices.view";

export { HUB_VIEWS } from "./hub-views.ts";

/** A phone reads the list first: state before geography (audit F3). */
const PHONE_VIEWS = [HUB_VIEWS[1], HUB_VIEWS[0]] as const;
const PHONE_ORDER: readonly HubView[] = PHONE_VIEWS.map((option) => option.value);
const HUB_ORDER: readonly HubView[] = HUB_VIEWS.map((option) => option.value);

/** The view this device last chose; until it chose one, the list on a phone and the map elsewhere. */
function useHubView(fallback: HubView): readonly [HubView, (view: HubView) => void] {
  const [view, setView] = useState<HubView>(() => {
    const stored = guardedLocalStorage().getItem(VIEW_KEY);
    return stored === "list" || stored === "map" ? stored : fallback;
  });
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
export function DevicesHub({
  heading = true,
  phone = false,
}: {
  readonly heading?: boolean;
  /** The phone's Devices tab: its header is the root header (title, +), and the view switch is the full-width segment. */
  readonly phone?: boolean;
}) {
  const machines = useMachinesContext();
  const { spaces } = useSpaceSelection();
  const live = use(LiveTerminalsContext);
  const now = useNow(60_000);
  const paired = usePairedDevices();
  const [view, setView] = useHubView(phone ? "list" : "map");
  const revoke = useMeshRevoke();
  const [leaving, setLeaving] = useState<MachineRow | null>(null);
  const counted = useMemo(
    () => machineCounts(spaces, (address) => live?.get(address)?.state === "live"),
    [spaces, live],
  );
  const counts = useMachineCounts(machines.entries, counted);
  const hostOf = useHostInfoOf();
  const cutOff = useCutOff();
  const rows = useMemo(
    () => machineRows(machines.entries, machines.views, counts, now, hostOf, cutOff),
    [machines, counts, now, hostOf, cutOff],
  );
  const devices = useMemo(
    () => (paired.view.kind === "listed" ? deviceRows(paired.view.devices, now) : []),
    [paired.view, now],
  );
  const listed = paired.view.kind === "listed" ? paired.view.devices : [];
  return (
    <section
      aria-label="Devices"
      className={cn(
        "@container/hub flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto",
        phone ? "bg-sidebar" : "bg-card",
      )}
      data-slot="devices-hub"
    >
      <div
        className={
          phone
            ? "flex w-full flex-1 flex-col gap-5 px-4 pt-2 pb-4"
            : "flex w-full flex-col gap-6 px-4 pt-6 pb-8 @xl/hub:px-8"
        }
      >
        {phone ? null : (
          <HubHeader
            heading={heading}
            onPair={() => machines.openConnect("phone")}
            onAdd={() => machines.openConnect("computer")}
          />
        )}
        <RecentPairings onDisconnect={paired.canRevoke ? paired.ask : null} />
        <HubViewSwitch phone={phone} view={view} setView={setView} />
        <SegmentView activeKey={view} order={phone ? PHONE_ORDER : HUB_ORDER} grow={phone}>
          {view === "map" ? (
            <DevicesMap
              machines={rows}
              devices={devices}
              fill={phone}
              stored={(id) => listed.find((device) => device.id === id) ?? null}
              actions={{
                addMachine: () => machines.openConnect("computer"),
                revoke: paired.canRevoke ? (device) => paired.ask(device) : null,
                disconnect: revoke === null ? null : setLeaving,
              }}
            />
          ) : (
            <div className="flex flex-col gap-6">
              {(phone ? machineGroups(rows) : [{ title: "Machines", rows }]).map((group) => (
                <Section key={group.title} title={group.title} count={group.rows.length}>
                  {group.rows.map((row) => (
                    <Row
                      key={row.id}
                      icon={<MachineIcon row={row} />}
                      name={row.name}
                      subline={row.subline}
                      detail={row.detail}
                      status={{ label: STATE_LABEL[row.state], tone: MACHINE_TONE[row.state] }}
                      details={row.problem?.details ?? null}
                      action={<MachineRowActions row={row} revoke={revoke} onDisconnect={setLeaving} />}
                    />
                  ))}
                </Section>
              ))}
              <PairedSection paired={paired} devices={devices} />
            </div>
          )}
        </SegmentView>
      </div>
      <RevokeDeviceDialog paired={paired} />
      {revoke === null ? null : (
        <DisconnectMachineDialog
          name={leaving?.name ?? null}
          member={leaving?.member}
          revoke={revoke}
          onClose={() => setLeaving(null)}
          onDone={() => machines.refresh()}
        />
      )}
    </section>
  );
}

function HubViewSwitch({
  phone,
  view,
  setView,
}: {
  readonly phone: boolean;
  readonly view: HubView;
  readonly setView: (view: HubView) => void;
}) {
  return (
    <SegmentedControl
      label="Show devices as"
      options={phone ? PHONE_VIEWS : HUB_VIEWS}
      value={view}
      onValueChange={setView}
      sliding={phone}
      {...(phone ? {} : { className: "self-start" })}
    />
  );
}
