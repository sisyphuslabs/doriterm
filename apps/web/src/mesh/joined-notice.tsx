import { type MeshNotice, meshRevokeCommand } from "@doriface/protocol";
import { Button, Notice } from "@doriface/ui";
import { useState } from "react";
import { DisconnectMachineDialog } from "./disconnect-machine.tsx";
import { Command } from "./mesh-rows.tsx";
import { shownName } from "./shown-name.ts";
import { useMeshRevoke } from "./use-mesh-revoke.ts";

const dayOf = (iso: string): string => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });

export const joinedTitle = ({ name, unasked }: MeshNotice): string =>
  `"${shownName(name)}" joined ${unasked === true ? "your mesh, and nobody was asked" : "the mesh"}`;

export interface JoinedNoticeProps {
  readonly notice: MeshNotice;
  readonly admittedBy: string;
  /** The machine is in the mesh now: one that left can neither reach anything nor be removed. */
  readonly member: boolean;
  readonly size?: "md" | "lg" | undefined;
  readonly onDismiss: () => void;
  /** After the host removed the machine: the mesh is read again, so the notice leaves with it. */
  readonly onRemoved: () => void;
}

/** Who joined and who let it in; one that came in without a question can be removed right here. */
export function JoinedNotice({ notice, admittedBy, member, size = "md", onDismiss, onRemoved }: JoinedNoticeProps) {
  const revoke = useMeshRevoke();
  const [asking, setAsking] = useState(false);
  const unasked = notice.unasked === true;
  const command = meshRevokeCommand(notice.name);
  return (
    <div data-mesh-banner="notice" data-mesh-notice={notice.hostId} data-mesh-notice-id={notice.id}>
      <Notice
        tone={unasked ? "error" : "info"}
        title={unasked ? <span className="text-status-blocked-text">{joinedTitle(notice)}</span> : joinedTitle(notice)}
        actions={
          unasked ? undefined : (
            <Button size="sm" onClick={onDismiss}>
              Dismiss
            </Button>
          )
        }
      >
        <p>
          {unasked && member
            ? "It used an invite that lets a machine in without a question, and it can reach every machine in this mesh. If you don't know it, disconnect it. "
            : null}
          {`Admitted by ${admittedBy} on ${dayOf(notice.seenAt)}. Its key is `}
          <span data-selectable className="font-mono tabular-nums">
            {notice.fingerprint}
          </span>
          .
        </p>
        {unasked ? (
          <>
            {member && revoke === null && command !== undefined ? (
              <Command command={command} label="Copy the command that disconnects it" />
            ) : null}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size={size} onClick={onDismiss}>
                Dismiss
              </Button>
              {!member || revoke === null ? null : (
                <Button size={size} variant="destructive" onClick={() => setAsking(true)}>
                  Disconnect this machine
                </Button>
              )}
            </div>
          </>
        ) : null}
      </Notice>
      {revoke === null ? null : (
        <DisconnectMachineDialog
          name={asking ? notice.name : null}
          member={notice.hostId}
          revoke={revoke}
          onClose={() => setAsking(false)}
          onDone={onRemoved}
        />
      )}
    </div>
  );
}
