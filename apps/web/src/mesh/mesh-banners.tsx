import { type MeshStatus, type MeshStuckReason, standingNotices } from "@doriface/protocol";
import type { ReactNode } from "react";
import { Notice } from "@doriface/ui";
import type { Disagreement } from "./groups.ts";
import { useOpenNotices } from "./dismissed-notices.ts";
import { JoinedNotice } from "./joined-notice.tsx";
import { MissingJoins } from "./missing-joins.tsx";
import { logFullText } from "./log-capacity.ts";
import { LogFillingBanner } from "./log-filling.tsx";
import type { NameOf } from "./mesh-rows.tsx";
import { dayOf } from "../storage/day-of.ts";

/** What an owner runs on an affected machine to found a fresh mesh after a fail-closed removal (design section 3.7). */
export const REFOUND_COMMAND = "doriface-host mesh leave && doriface-host mesh pair";

function stuckText(reason: MeshStuckReason, nameOf: NameOf): string {
  switch (reason.kind) {
    case "name_taken":
      return `"${reason.name}" and its fallback names are taken on this host's core (${nameOf(reason.member)}).`;
    case "invalid_name":
      return `herdr refused the name "${reason.name}": ${reason.message}`;
    case "copied_core":
      return `Another machine here answers with ${nameOf(reason.member)}'s core.`;
    case "line_idle":
      return `The line to ${nameOf(reason.member)} has been up for 60 s without connecting.`;
    case "possibly_revoked":
      return "This host may have been revoked.";
    case "read_only":
      return `This host was revoked${reason.by.length === 0 ? "" : ` by ${reason.by.map(nameOf).join(", ")}`} and only reads the mesh until ${dayOf(reason.until)}.`;
    case "removed_undecidable":
      return "This host was removed by a revoke this mesh cannot decide.";
    case "log_full":
      return logFullText(reason.records);
    case "counter_behind":
      return `Its record counter is behind (file ${reason.file}, mesh ${reason.mesh}); it syncs before it signs.`;
    case "unknown":
      return "The host gives a reason this app does not know yet. Update the app to see it.";
  }
}

export interface BannersProps {
  readonly status: MeshStatus;
  readonly disagreement: Disagreement | undefined;
  readonly nameOf: NameOf;
  readonly now?: number | undefined;
  readonly onRemoved: () => void;
  /** Leads to the list of connected devices. */
  readonly devicesLink: ReactNode;
}

/** The status document is advisory: a disagreement with what this device sees comes first, then problems, then news. */
export function MeshBanners({ status, disagreement, nameOf, now, onRemoved, devicesLink }: BannersProps) {
  const standing = standingNotices(status.notices, now ?? Date.now());
  const { open, dismiss } = useOpenNotices(standing.notices);
  const more = standing.more + (status.noticesMore ?? 0);
  return (
    <>
      {disagreement === undefined ? null : (
        <div data-mesh-banner="disagreement">
          <Notice tone="warning" title="The status document disagrees with machine.list">
            {disagreement.otherHost ? "It was written for another host. " : ""}
            {disagreement.names.length === 0 ? "" : `machine.list shows ${disagreement.names.join(", ")} differently. `}
            Anyone connected to this host can rewrite the document, so trust what the machines list shows.
          </Notice>
        </div>
      )}
      {status.stuck.length === 0 ? null : (
        <div data-mesh-banner="stuck">
          <Notice tone="error" title="Mesh sync is stuck">
            {status.stuck.map((reason) => (
              <span key={`${reason.kind}-${"member" in reason ? reason.member : ""}`} className="block">
                {stuckText(reason, nameOf)}
              </span>
            ))}
          </Notice>
        </div>
      )}
      <LogFillingBanner status={status} />
      <MissingJoins status={status} check={devicesLink} />
      {status.budget.halvedUntil === null ? null : (
        <div data-mesh-banner="rate-limit">
          <Notice tone="warning" title="The relay is limiting this address">
            Other hosts behind the same address share its limit, so new lines open more slowly for now.
          </Notice>
        </div>
      )}
      {open.map((notice) => (
        <JoinedNotice
          key={notice.id}
          notice={notice}
          admittedBy={nameOf(notice.admittedBy)}
          member={status.members.find(({ hostId }) => hostId === notice.hostId)}
          onDismiss={() => dismiss(notice)}
          onRemoved={onRemoved}
        />
      ))}
      {more === 0 ? null : (
        <div data-mesh-banner="more-notices">
          <Notice tone="info" title={`+${more} more joined the mesh in the last 7 days`}>
            The machines, browsers and phones that are members now are all in the lists here. To see every join, run
            doriface-host mesh joins on the computer this app is connected to.
          </Notice>
        </div>
      )}
    </>
  );
}
