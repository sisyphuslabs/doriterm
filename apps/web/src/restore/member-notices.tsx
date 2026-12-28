import { base64urlEncode } from "@doriface/crypto";
import { parseReadmit, readmitApprovalMessage, readmitCode, type ReadmitSubject, verifyReadmit } from "@doriface/mesh";
import { Button, Notice } from "@doriface/ui";
import { useEffect, useState } from "react";
import { relayUpgrades } from "../connection/relay-dial-budget.ts";
import type { BundleView } from "../mesh/bundle-view.ts";
import { loadBrowserIdentity } from "../mesh/identity.ts";
import { slotKeys } from "../mesh/identity-slots.ts";
import { inViewSlot, membershipBundle, useBrowserMembership } from "../mesh/membership-state.ts";
import { deviceStore } from "../storage/idb.ts";
import type { RestoreHolder } from "./blobs.ts";
import { PendingAsks } from "./pending-asks.ts";
import { restoreOwner } from "./transport.ts";

interface Prompt {
  /** The mesh and slot the request was read for: it is answered only while they are still in view. */
  readonly mesh: string;
  readonly slot: string;
  readonly holder: RestoreHolder;
  readonly relayUrl: string;
  readonly proof: ReadmitSubject;
}

interface Query {
  readonly mesh: BundleView;
  readonly slot: string;
  readonly ignored: string | undefined;
}

function watchPending({ mesh, slot, ignored }: Query, show: (prompt: Prompt | undefined) => void): () => void {
  let live = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let relayUrl = "";
  const asks = new PendingAsks<BundleView["machines"][number], Prompt>(() => relayUpgrades.takeSpare(relayUrl));
  const read = async (): Promise<void> => {
    const state = await membershipBundle(slot)?.read();
    if (!live || state === undefined || state.relayUrl === "") return;
    const identity = await loadBrowserIdentity(slotKeys(deviceStore, slot));
    if (!live) return;
    relayUrl = state.relayUrl;
    const prompts = await asks.round(mesh.machines, async (holder) => {
      const pending = await restoreOwner(state.relayUrl, holder, identity, { t: "pending" }, undefined, 1);
      if (!live || !Array.isArray(pending)) return [];
      return pending.flatMap((raw: unknown) => {
        const proof = parseReadmit(raw);
        return proof === undefined || proof.newSig === ignored || !verifyReadmit(mesh.mesh, proof)
          ? []
          : [{ mesh: mesh.mesh, slot, holder, proof, relayUrl: state.relayUrl }];
      });
    });
    if (live) show(prompts[0]);
  };
  // A failed read retries on the same cadence. Never overlap rounds.
  const schedule = (): void => {
    if (live) timer = setTimeout(poll, 15_000);
  };
  const poll = (): void => void read().then(schedule, schedule);
  poll();
  return () => {
    live = false;
    clearTimeout(timer);
  };
}

export function RestoreMemberNotices() {
  const mesh = useBrowserMembership();
  const slot = inViewSlot();
  const [dismissed, dismiss] = useState<ReadonlySet<string>>(() => new Set());
  if (mesh.phase !== "joined" || mesh.self === undefined) return null;
  const self = mesh.self.signPub;
  const readmission = mesh.readmissions?.find((entry) => entry.signPub !== self && !dismissed.has(entry.newSig));
  return (
    <>
      {readmission === undefined ? null : (
        <Notice title={`${readmission.name} was restored on a new device`}>
          Readmitted at{" "}
          <time dateTime={new Date(readmission.at).toISOString()}>{new Date(readmission.at).toLocaleString()}</time>.
          <Button variant="ghost" onClick={() => dismiss(new Set([...dismissed, readmission.newSig]))}>
            Dismiss
          </Button>
        </Notice>
      )}
      <PendingRestore key={JSON.stringify([slot, mesh.mesh, self])} mesh={mesh} slot={slot} self={self} />
    </>
  );
}

function PendingRestore({
  mesh,
  slot,
  self,
}: {
  readonly mesh: BundleView;
  readonly slot: string;
  readonly self: string;
}) {
  const [prompt, setPrompt] = useState<Prompt>();
  const [ignored, setIgnored] = useState<string>();
  useEffect(() => watchPending({ mesh, slot, ignored }, setPrompt), [mesh, slot, ignored]);
  if (prompt === undefined || prompt.proof.newSig === ignored) return null;
  return (
    <RestoreRequest
      key={prompt.proof.newSig}
      current={prompt}
      self={self}
      onAnswered={() => setIgnored(prompt.proof.newSig)}
    />
  );
}

function RestoreRequest({
  current,
  self,
  onAnswered,
}: {
  readonly current: Prompt;
  readonly self: string;
  readonly onAnswered: () => void;
}) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const answer = async (approve: boolean) => {
    const { holder, relayUrl, proof, slot, mesh } = current;
    if (approve && code !== readmitCode(mesh, proof)) return;
    setBusy(true);
    setError(undefined);
    try {
      const identity = await loadBrowserIdentity(slotKeys(deviceStore, slot));
      const approval = approve
        ? { by: self, sig: base64urlEncode(await identity.card.sign(readmitApprovalMessage(mesh, proof))) }
        : null;
      if ((await restoreOwner(relayUrl, holder, identity, { t: "answer", proof, approval })) !== true)
        throw new Error("The machine no longer has this restore request.");
      onAnswered();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The machine did not accept the answer.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Notice title={`Allow ${current.proof.name} to restore on a new device?`}>
      <p>Ask for the code shown on the new device to confirm that this is the request you expect.</p>
      <label>
        Restore comparison code
        <input
          className="ml-2 rounded border p-1"
          inputMode="numeric"
          maxLength={6}
          value={code}
          onChange={(event) => setCode(event.currentTarget.value)}
        />
      </label>
      <div className="flex gap-2">
        <Button disabled={busy || code !== readmitCode(current.mesh, current.proof)} onClick={() => void answer(true)}>
          Allow restore
        </Button>
        <Button variant="secondary" disabled={busy} onClick={() => void answer(false)}>
          Deny restore
        </Button>
      </div>
      {error === undefined ? null : <p role="status">{error}</p>}
    </Notice>
  );
}
