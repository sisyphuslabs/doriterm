import { Button, Notice } from "@doriface/ui";
import { useEffect, useState } from "react";
import { bridgeMethod } from "../desktop/bridge.ts";
import { ADDS_THIS_COMPUTER, desktopMeshJoin, type MeshJoinAnswer, meshJoinProblem } from "../desktop/mesh-join.ts";
import { JoinAlready, JoinRefusal } from "../mesh/join-result.tsx";
import type { MachineEntry } from "../roster/machine-entries.ts";
import { trackMeshJoin } from "../telemetry/track.ts";

type Step =
  | { readonly kind: "ready" }
  | { readonly kind: "joining" }
  | { readonly kind: "done"; readonly answer: MeshJoinAnswer };

/**
 * Whether this computer is missing from `machines`, in the desktop app: its own core is none of theirs, or it has none
 * yet. False until the shell answered, and in a browser, which runs no host.
 */
function useMissingHere(machines: readonly MachineEntry[]): boolean {
  const [core, setCore] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    const ask = bridgeMethod("localCore", globalThis);
    if (ask === null) return undefined;
    let live = true;
    void Promise.resolve(ask()).then((id: unknown) => {
      if (live) setCore(typeof id === "string" ? id : null);
      return undefined;
    });
    return () => {
      live = false;
    };
  }, []);
  return core !== undefined && !machines.some((machine) => machine.core === core);
}

export function AddThisComputerView({
  step,
  ready,
  onAdd,
}: {
  readonly step: Step;
  /** The invite the join uses is there. */
  readonly ready: boolean;
  readonly onAdd: () => void;
}) {
  const refusal = step.kind === "done" && "refused" in step.answer ? step.answer : null;
  const problem = refusal === null ? null : meshJoinProblem(refusal, "Add this computer");
  if (step.kind === "done" && problem === null) {
    if ("joined" in step.answer && step.answer.already === true) return <JoinAlready leave={step.answer.leave} />;
    return (
      <Notice title="This computer was added">
        Its terminals show here and on every device in the mesh. Doriterm keeps running in the background so they stay
        reachable after this window closes.
      </Notice>
    );
  }
  return (
    <section aria-labelledby="add-this-computer" className="flex flex-col gap-3 border-b border-border pb-4">
      <h3 id="add-this-computer" className="font-semibold text-foreground">
        Use this computer too
      </h3>
      <p className="max-w-measure text-prose text-muted-foreground">
        This computer is not in the list yet. {ADDS_THIS_COMPUTER}
      </p>
      {problem === null || refusal === null ? null : (
        <Notice tone="error" title="This computer was not added">
          <JoinRefusal text={problem} leave={refusal.leave} />
        </Notice>
      )}
      <div>
        <Button variant="primary" loading={step.kind === "joining"} disabled={!ready} onClick={onAdd}>
          Add this computer
        </Button>
      </div>
    </section>
  );
}

/**
 * The way back to this computer once the app is paired with another one (#5262): the first screen's Use this computer is
 * gone then. The offer's own invite joins it, so there is nothing to copy, and the app keeps its connection.
 */
export function AddThisComputer({
  link,
  machines,
}: {
  readonly link: string | null;
  readonly machines: readonly MachineEntry[];
}) {
  const [join] = useState(() => desktopMeshJoin());
  const [step, setStep] = useState<Step>({ kind: "ready" });
  const missing = useMissingHere(machines);
  if (join === null || (!missing && step.kind === "ready")) return null;
  const add = (): void => {
    if (link === null) return;
    setStep({ kind: "joining" });
    void join(link).then((answer) => {
      if ("joined" in answer) trackMeshJoin("success");
      else trackMeshJoin(answer.refused === "failed" ? "other" : "refused");
      setStep({ kind: "done", answer });
      return undefined;
    });
  };
  return <AddThisComputerView step={step} ready={link !== null} onAdd={add} />;
}
