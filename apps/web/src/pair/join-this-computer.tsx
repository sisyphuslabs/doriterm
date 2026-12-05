import { buildPairingDeepLink } from "@doriface/crypto";
import { Button, Notice } from "@doriface/ui";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { connectionStore } from "../connection/store.ts";
import { desktopBridge } from "../desktop/bridge.ts";
import { startThisComputer } from "../desktop/local-host.ts";
import { type MeshJoinAnswer, meshJoinProblem } from "../desktop/mesh-join.ts";
import { trackMeshAction } from "../telemetry/runtime.ts";
import type { PairingOffer } from "./fragment.ts";

type Phase =
  | { readonly step: "ready" }
  | { readonly step: "joining" }
  | { readonly step: "done"; readonly answer: MeshJoinAnswer };

/**
 * In the desktop app, a machine invite adds this computer to the mesh, so the inviting host reaches its terminals: what a
 * Windows PC does instead of the macOS and Linux install line (#3416). It names the inviting host and its key first.
 */
export function JoinThisComputer({
  offer,
  join,
}: {
  readonly offer: PairingOffer;
  readonly join: (link: string) => Promise<MeshJoinAnswer>;
}) {
  const [phase, setPhase] = useState<Phase>({ step: "ready" });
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
    void join(link).then((answer) => {
      if ("joined" in answer) trackMeshAction("join", "success");
      else trackMeshAction("join", answer.refused === "failed" ? "other" : "refused");
      setPhase({ step: "done", answer });
      return undefined;
    });
  };
  const problem = phase.step === "done" ? meshJoinProblem(phase.answer) : null;
  const bridge = desktopBridge();
  if (phase.step === "done" && problem === null)
    return (
      <Notice
        title="This computer joined the mesh"
        actions={
          bridge === null ? undefined : (
            <Button onClick={() => void startThisComputer(bridge, connectionStore).then(() => navigate({ to: "/" }))}>
              Open its terminals
            </Button>
          )
        }
      >
        Its terminals show on every device in the mesh. Doriterm keeps running in the background so they stay reachable
        after this window closes.
      </Notice>
    );
  return (
    <section aria-labelledby="join-this-computer" className="flex flex-col gap-3 rounded-lg border border-border p-4">
      <h2 id="join-this-computer" className="font-semibold text-foreground">
        Add this computer to the mesh
      </h2>
      <p className="max-w-measure text-prose text-muted-foreground">
        Its terminals become reachable from every machine and device in the mesh. Join only on an invite from a computer
        you own.
      </p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        <dt className="text-muted-foreground">Inviting host</dt>
        <dd className="font-mono break-all">{offer.hostId}</dd>
        <dt className="text-muted-foreground">Host key</dt>
        <dd className="font-mono break-all">{offer.fingerprint}</dd>
      </dl>
      {problem === null ? null : (
        <Notice tone="error" title="Not joined">
          {problem}
        </Notice>
      )}
      <Button variant="primary" loading={phase.step === "joining"} onClick={start}>
        Join this computer
      </Button>
    </section>
  );
}
