import { rowListClass } from "../appearance/row-classes.ts";
import { useMachineName } from "../connection/attached-name.ts";
import type { HcConnection } from "@doriface/client";
import { formatBytes, type MeshRelayUsage, relayUsageKindWord } from "@doriface/protocol";
import { Notice, SettingRow, cn } from "@doriface/ui";
import { useConnection } from "../connection/store.ts";
import { type RelayUsageState as UsageState, useRelayUsage } from "../mesh/use-relay-usage.ts";
import { addressOf } from "./host-route.ts";

const both = (count: { readonly received: number; readonly sent: number }): string =>
  `${formatBytes(count.received)} received · ${formatBytes(count.sent)} sent`;

const sumOf = (counts: readonly { readonly received: number; readonly sent: number }[]) => ({
  received: counts.reduce((total, count) => total + count.received, 0),
  sent: counts.reduce((total, count) => total + count.sent, 0),
});

const Detail = ({ children }: { readonly children: string }) => (
  <p className="py-3 text-(length:--settings-row-detail) leading-5 text-pretty text-muted-foreground">{children}</p>
);

export function RelayUsageRows({ usage }: { readonly usage: MeshRelayUsage }) {
  if (usage.days.length === 0) return <Detail>Nothing has passed through the relay yet.</Detail>;
  const days = sumOf(usage.days);
  return (
    <ul aria-label="Relay usage" className={cn("flex flex-col divide-y divide-border", rowListClass)}>
      <li>
        <SettingRow
          className="border-b-0"
          control={null}
          title="Last 24 hours"
          description={both(sumOf(usage.quarters))}
        />
      </li>
      {usage.recent.map((row) => (
        <li key={`${row.peer} ${row.kind} ${row.relay}`}>
          <SettingRow
            className="border-b-0"
            control={null}
            title={`${row.name ?? "Unknown device"} · ${relayUsageKindWord(row.kind)}`}
            description={`${both(row)} · ${addressOf(row.relay)}`}
          />
        </li>
      ))}
      <li>
        <SettingRow
          className="border-b-0"
          control={null}
          title={`Last ${usage.days.length} ${usage.days.length === 1 ? "day" : "days"}`}
          description={both(days)}
        />
      </li>
    </ul>
  );
}

/** One of the host's count states: the numbers, or a line saying why there are none. */
export function RelayUsageState({ state }: { readonly state: UsageState }) {
  switch (state.kind) {
    case "counted":
      return <RelayUsageRows usage={state.usage} />;
    case "loading":
      return <Detail>Reading this host's count…</Detail>;
    case "no-uplink":
      return <Detail>This host keeps no relay uplink, so nothing passes through a relay.</Detail>;
    case "older-host":
      return <Detail>This host does not count its relay traffic yet. Update it to see the numbers here.</Detail>;
  }
}

function HostRelayUsage({ connection }: { readonly connection: HcConnection }) {
  return <RelayUsageState state={useRelayUsage(connection)} />;
}

/**
 * What the connected host passed through the relay, as that host counts it: encrypted bytes only, kept on the host,
 * sent nowhere else.
 */
export function RelayUsageSection() {
  const state = useConnection();
  const attachedName = useMachineName(state.phase === "open" ? state.connection : null);
  if (state.phase !== "open")
    return (
      <Notice tone="info" title="Not connected">
        Connect to your host to see what it passed through the relay.
      </Notice>
    );
  return (
    <>
      <p className="py-3 text-(length:--settings-row-detail) leading-5 text-pretty text-muted-foreground">
        The encrypted bytes {attachedName} passed through the relay, counted on that computer. It adds up lengths only,
        never reads what they carry, and sends the numbers nowhere.
      </p>
      <HostRelayUsage connection={state.connection} />
    </>
  );
}
