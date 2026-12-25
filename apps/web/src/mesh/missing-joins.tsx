import type { MeshStatus } from "@doriface/protocol";
import { Button, Notice } from "@doriface/ui";
import { type ReactNode, useMemo } from "react";
import { useOpenNotices } from "./dismissed-notices.ts";

export interface MissingJoinsProps {
  readonly status: Pick<MeshStatus, "noticesProblem" | "noticesLost">;
  /** Where the connected devices are listed. */
  readonly check: ReactNode;
}

/**
 * Says that this host's record of new members cannot be read, or that joins are missing from it. The person puts missing
 * joins away on this device by the name of that loss, so the next one shows again.
 */
export function MissingJoins({ status: { noticesProblem, noticesLost }, check }: MissingJoinsProps) {
  const losses = useMemo(() => (noticesLost === undefined ? [] : [{ id: noticesLost }]), [noticesLost]);
  const { open, dismiss } = useOpenNotices(losses);
  const [loss] = open;
  if (noticesProblem === undefined || (noticesLost !== undefined && loss === undefined)) return null;
  const damaged = noticesProblem === "damaged";
  return (
    <div data-mesh-banner="notices-problem">
      <Notice
        tone="warning"
        title={damaged ? "New-member notices may be missing" : "New-member notices are unavailable"}
      >
        {damaged
          ? "The record of new members on this host was damaged, so earlier joins may be missing."
          : "This host cannot read its record of new members, so recent joins are not shown here."}
        <span className="block">{check}</span>
        {loss === undefined ? null : (
          <Button className="mt-3" onClick={() => dismiss(loss)}>
            I have seen this
          </Button>
        )}
      </Notice>
    </div>
  );
}
