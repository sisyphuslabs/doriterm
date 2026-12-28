import { buildPairingDeepLink } from "@doriface/crypto";
import { Button, Notice } from "@doriface/ui";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { connectionStore } from "../connection/store.ts";
import { desktopBridge } from "../desktop/bridge.ts";
import { startThisComputer } from "../desktop/local-host.ts";
import {
  ADDS_THIS_COMPUTER,
  type DesktopMeshJoin,
  type MeshJoinAnswer,
  meshJoinProblem,
} from "../desktop/mesh-join.ts";
import { JoinDigits } from "../mesh/join-digits.tsx";
import { JoinAlready, JoinRefusal } from "../mesh/join-result.tsx";
import { trackMeshJoin } from "../telemetry/track.ts";
import type { PairingOffer } from "./fragment.ts";

export type JoinPhase =
  | { readonly step: "ready" }
  | { readonly step: "joining"; readonly digits?: string }
  | { readonly step: "done"; readonly answer: MeshJoinAnswer };

export function JoinThisComputerView({
  offer,
  phase,
  onJoin,
  onOpen,
}: {
  readonly offer: PairingOffer;
  readonly phase: JoinPhase;
  readonly onJoin: () => void;
  readonly onOpen?: (() => void) | undefined;
}) {
  const refusal = phase.step === "done" && "refused" in phase.answer ? phase.answer : null;
  const problem = refusal === null ? null : meshJoinProblem(refusal);
  if (phase.step === "done" && problem === null) {
    if ("joined" in phase.answer && phase.answer.already === true) return <JoinAlready leave={phase.answer.leave} />;
    return (
      <Notice
        title="This computer joined the mesh"
        actions={onOpen === undefined ? undefined : <Button onClick={onOpen}>Open its terminals</Button>}
      >
        Its terminals show on every device in the mesh. Doriterm keeps running in the background so they stay reachable
        after this window closes.
      </Notice>
    );
  }
  return (
    <section aria-labelledby="join-this-computer" className="flex flex-col gap-3 rounded-lg border border-border p-4">
      <h2 id="join-this-computer" className="font-semibold text-foreground">
        Add this computer to the mesh
      </h2>
      <p className="max-w-measure text-prose text-muted-foreground">
        Its terminals become reachable from every machine and device in the mesh. {ADDS_THIS_COMPUTER} Join only on an
        invite from a computer you own.
      </p>
      <dl data-selectable className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        <dt className="text-muted-foreground">Inviting host</dt>
        <dd className="font-mono break-all">{offer.hostId}</dd>
        <dt className="text-muted-foreground">Host key</dt>
        <dd className="font-mono break-all">{offer.fingerprint}</dd>
      </dl>
      {problem === null || refusal === null ? null : (
        <Notice tone="error" title="Not joined">
          <JoinRefusal text={problem} leave={refusal.leave} />
        </Notice>
      )}
      {phase.step === "joining" && phase.digits !== undefined ? (
        <JoinDigits digits={phase.digits} inviter="the inviting computer" />
      ) : null}
      <Button variant="primary" loading={phase.step === "joining"} onClick={onJoin}>
        Join this computer
      </Button>
    </section>
  );
}

/**
 * In the desktop app, a machine invite adds this computer to the mesh, so the inviting host reaches its terminals: what a
 * Windows PC does instead of the macOS and Linux install line (#3416). It names the inviting host and its key first.
 */
export function JoinThisComputer({ offer, join }: { readonly offer: PairingOffer; readonly join: DesktopMeshJoin }) {
  const [phase, setPhase] = useState<JoinPhase>({ step: "ready" });
  const navigate = useNavigate();
  if (offer.secret.mode !== "link") return null;
  const link = buildPairingDeepLink({
    hostId: offer.hostId,
    noiseStaticPub: offer.noiseStaticPub,
    signPub: offer.signPub,
    linkSecret: offer.secret.linkSecret,
    relayUrl: offer.relayUrl,
    mesh: true,
  });
  const start = (): void => {
    setPhase({ step: "joining" });
    void join(link, undefined, (digits) => setPhase({ step: "joining", digits })).then((answer) => {
      if ("joined" in answer) trackMeshJoin("success");
      else trackMeshJoin(answer.refused === "failed" ? "other" : "refused");
      setPhase({ step: "done", answer });
      return undefined;
    });
  };
  const bridge = desktopBridge();
  const open =
    bridge === null
      ? undefined
      : (): void => {
          void startThisComputer(bridge, connectionStore).then(() => navigate({ to: "/" }));
        };
  return <JoinThisComputerView offer={offer} phase={phase} onJoin={start} onOpen={open} />;
}
