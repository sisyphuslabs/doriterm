import { base64urlDecode } from "@doriface/crypto";
import type { HcConnection } from "@doriface/client";
import { Button, Dialog, Notice } from "@doriface/ui";
import { useState } from "react";
import type { MemberEntry } from "../connection/mesh-connections.ts";
import { connectionStore, useMeshMembers } from "../connection/store.ts";
import { runsInstalled } from "../device/install.ts";
import { forgetMembership } from "../mesh/membership-lifecycle.ts";
import { showMachine, useBrowserMembership, useHeldMeshes } from "../mesh/membership-state.ts";
import { leaveMembership } from "../mesh/roster-refresh.ts";
import { forgetStorageMark } from "../storage/storage-mark.ts";
import { useMesh } from "../mesh/use-mesh.ts";
import { RestoreSetting } from "../restore/restore-setting.tsx";
import { fingerprintOf } from "../pair/fragment.ts";
import { MeshDevice, MeshMachineList, sortedMachines } from "./mesh-device.tsx";
import { MeshPicker } from "./mesh-picker.tsx";
import { useNavigate } from "@tanstack/react-router";
import { BrowserMemberList, RevokeCommand } from "./browser-members.tsx";
import { useNow } from "../workspace/use-now.ts";

/**
 * How many machines the This device row counts as online, decided away from React so the rule can be tested: a session
 * being carried on over a new socket is not online yet, and its own row says Reconnecting meanwhile (#2424).
 */
export function onlineCount(entries: readonly MemberEntry[]): number {
  return entries.filter((entry) => entry.state.phase === "open" && entry.state.resuming !== true).length;
}

export function RemovedMembership() {
  const { replacedAt } = useBrowserMembership();
  const [error, setError] = useState<string>();
  const again = async (): Promise<void> => {
    try {
      await forgetMembership();
      window.location.assign("/join");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };
  return (
    <div className="flex flex-col gap-4 p-6">
      <Notice
        title={
          replacedAt === undefined ? "This browser was removed from the mesh" : "This device was replaced by a restore"
        }
      >
        {replacedAt === undefined ? null : (
          <p>
            Readmitted at{" "}
            <time dateTime={new Date(replacedAt).toISOString()}>{new Date(replacedAt).toLocaleString()}</time>.
          </p>
        )}
        Join again with an invite to make a new browser identity.
      </Notice>
      {error === undefined ? null : (
        <Notice tone="error" title="Could not clear this identity">
          {error}
        </Notice>
      )}
      <Button onClick={() => void again()}>Join again</Button>
    </div>
  );
}

export function LeaveMeshDialog({ open, close }: { readonly open: boolean; readonly close: () => void }) {
  const mesh = useBrowserMembership();
  const othersStay = useHeldMeshes().length > 1;
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);
  const leave = async (local: boolean): Promise<void> => {
    setBusy(true);
    setFailure(undefined);
    try {
      if (local) await forgetMembership();
      else await leaveMembership();
      if (!othersStay) await forgetStorageMark();
      window.location.assign(othersStay ? "/settings#machines" : "/join");
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title="Leave this mesh"
      description="Remove this browser's membership and delete its keys from this device."
      actions={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button loading={busy} onClick={() => void leave(false)}>
            Leave this mesh
          </Button>
        </>
      }
    >
      {failure === undefined ? null : (
        <div className="flex flex-col gap-3">
          <Notice title="Could not reach the mesh" tone="warning">
            {failure}
          </Notice>
          <p className="text-prose text-muted-foreground">
            The mesh still lists this browser until a member removes it.
          </p>
          <RevokeCommand name={mesh.self?.name ?? "browser"} />
          <Button onClick={() => void leave(true)}>Forget this mesh here</Button>
        </div>
      )}
    </Dialog>
  );
}

export function MembershipDeviceSection() {
  const mesh = useBrowserMembership();
  const entries = useMeshMembers();
  const [leaving, setLeaving] = useState(false);
  if (mesh.phase === "removed") return <RemovedMembership />;
  if (mesh.self === undefined) return null;
  return (
    <>
      <MeshPicker />
      <MeshDevice
        name={mesh.self.name}
        mesh={mesh.mesh}
        fingerprint={fingerprintOf(base64urlDecode(mesh.self.signPub))}
        installed={runsInstalled()}
        online={onlineCount(entries)}
        onLeave={() => setLeaving(true)}
      />
      <LeaveMeshDialog open={leaving} close={() => setLeaving(false)} />
    </>
  );
}

export function MembershipMachines() {
  const mesh = useBrowserMembership();
  const entries = useMeshMembers();
  const navigate = useNavigate();
  const observer = sortedMachines(entries).find((entry) => entry.state.phase === "open");
  return (
    <div className="flex flex-col gap-6">
      <MeshMachineList
        entries={entries}
        ownComputer={undefined}
        retry={(hostId) => connectionStore.retry(hostId)}
        openMember={(hostId) => {
          void showMachine(hostId);
          void navigate({ to: "/" });
        }}
      />
      <RestoreSetting />
      {observer?.state.phase === "open" ? (
        <ObservedBrowserMembers
          key={observer.target.hostId}
          connection={observer.state.connection}
          observer={observer.target.hostName}
        />
      ) : (
        <BrowserMemberList
          clients={mesh.clients}
          self={mesh.self?.signPub}
          observer={undefined}
          observations={undefined}
          readmissions={mesh.readmissions}
          now={Date.now()}
        />
      )}
    </div>
  );
}

function ObservedBrowserMembers({
  connection,
  observer,
}: {
  readonly connection: HcConnection;
  readonly observer: string;
}) {
  const mesh = useBrowserMembership();
  const { read } = useMesh(connection);
  const now = useNow();
  return (
    <BrowserMemberList
      clients={mesh.clients}
      self={mesh.self?.signPub}
      observer={observer}
      observations={read.phase === "ready" ? read.status.members : undefined}
      readmissions={mesh.readmissions}
      now={now}
    />
  );
}
