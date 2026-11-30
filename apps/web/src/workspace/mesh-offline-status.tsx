import type { MeshUplink } from "@doriface/protocol";
import { INDICATOR_MIN_MS, type ShowTiming, Spinner, StatusBarItem, useShownAfter } from "@doriface/ui";
import { CloudOff } from "lucide-react";
import type { MeshRecovery } from "./mesh-recovery.ts";
import { formatAge } from "./model.ts";
import { RetryButton } from "./retry-button.tsx";

/**
 * How long the uplink may be redialing before the bar says so: a stable uplink the relay ends redials within a second
 * (#2498), so only an outage past one redial and its backoff is said.
 */
export const UPLINK_NOTICE_TIMING: ShowTiming = { delayMs: 15_000, minMs: INDICATOR_MIN_MS };

/** The uplink to say in the bar, or null: a stopped one at once, a redialing one past {@link UPLINK_NOTICE_TIMING}. */
export function useMeshOffline(uplink: MeshUplink | undefined): MeshUplink | null {
  const redialing = useShownAfter(uplink?.state === "reconnecting", UPLINK_NOTICE_TIMING);
  if (uplink === undefined || uplink.state === "up") return null;
  return uplink.state !== "reconnecting" || redialing ? uplink : null;
}

export function meshOfflineDetail(uplink: MeshUplink, now: number): string {
  const why = uplink.reason === null ? "" : ` (${uplink.reason})`;
  const head = `This machine has had no link to the relay for ${formatAge(Date.parse(uplink.since), now)}${why}, so the other devices in your mesh see it offline.`;
  switch (uplink.state) {
    case "reconnecting":
      return `${head} It keeps reconnecting.`;
    case "stopped":
    case "unknown":
    case "up":
      return `${head} It will not reconnect by itself: quit and reopen Doriterm, or restart doriface-host.`;
  }
}

/**
 * Takes Connected's place while this machine's host is out of the mesh (#2378): this page reaches the host, but no other
 * device does, so Connected would say a state the mesh does not share.
 */
export function MeshOfflineStatus({
  uplink,
  recovery,
}: {
  readonly uplink: MeshUplink;
  readonly recovery: MeshRecovery;
}) {
  const failed = recovery.failure === null ? "" : ` Restarting it failed: ${recovery.failure}`;
  const detail = `${meshOfflineDetail(uplink, Date.now())}${failed}`;
  const restarting = recovery.step === "restarting";
  return (
    <span
      role="status"
      data-mesh-offline={uplink.state}
      data-mesh-recovery={recovery.step}
      className="flex min-w-0 items-center gap-2"
      title={detail}
    >
      <StatusBarItem icon={restarting ? <Spinner /> : <CloudOff aria-hidden />}>
        <span className="text-foreground">
          {restarting ? "Mesh offline · restarting this computer's host" : "Mesh offline"}
        </span>
      </StatusBarItem>
      {recovery.step === "retry" ? <RetryButton size="sm" onRetry={recovery.retry} /> : null}
    </span>
  );
}
