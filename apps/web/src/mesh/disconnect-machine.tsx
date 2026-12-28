import { Button, Dialog, Notice, Skeleton, TechnicalDetails } from "@doriface/ui";
import { useEffect, useState } from "react";
import { useMachineName } from "../connection/attached-name.ts";
import { useConnection } from "../connection/store.ts";
import type { MeshRevoke, Refusal, RevokeRef } from "../desktop/mesh-revoke.ts";

type Step =
  | { readonly kind: "previewing" }
  | { readonly kind: "ready"; readonly subjects: readonly RevokeRef[]; readonly clients: readonly RevokeRef[] }
  | { readonly kind: "writing"; readonly subjects: readonly RevokeRef[]; readonly clients: readonly RevokeRef[] }
  | { readonly kind: "refused"; readonly refusal: Refusal; readonly plan?: Plan };

type Plan = { readonly subjects: readonly RevokeRef[]; readonly clients: readonly RevokeRef[] };

const others = (plan: Plan, name: string, member: string): readonly string[] =>
  [...plan.subjects, ...plan.clients]
    .filter((ref) => ref.hostId !== member && ref.name !== member && ref.name !== name)
    .map((ref) => ref.name);

/**
 * What to do about a refusal. A computer whose host is in no mesh cannot sign the revoke, whatever is installed on it, so
 * the way on is the machine this app is connected to, `through`, or adding this computer (#5259).
 */
export function RefusedNotice({
  name,
  through,
  refusal,
}: {
  readonly name: string;
  readonly through: string;
  readonly refusal: Refusal;
}) {
  return (
    <Notice tone="error" title={`${name} was not disconnected`}>
      {refusal.refused}
      {refusal.elsewhere === true ? (
        <>
          {` Disconnect ${name} in Doriterm on ${through === "" || through === name ? "a computer in this mesh" : through}. `}
          To do it from here, first add this computer: Connect a device, then Computer.
        </>
      ) : null}
      <TechnicalDetails details={refusal.details ?? null} label={name} />
    </Notice>
  );
}

export interface DisconnectMachineDialogProps {
  /** The member asked about, as people know it; null while no question is open. */
  readonly name: string | null;
  /** What the host revokes: its mesh name or hostId (`doriface-host mesh revoke` takes either); the name when absent. */
  readonly member?: string | undefined;
  readonly revoke: MeshRevoke;
  readonly onClose: () => void;
  /** After the host wrote the revoke: the mesh status is read again, so the row leaves. */
  readonly onDone: (name: string) => void;
}

/**
 * The one question before a machine leaves the mesh (#3439): the host's own preview names who leaves with it, Cancel is
 * the default, and Disconnect writes exactly that plan. A refusal stays in the question, in the host's words.
 */
export function DisconnectMachineDialog({ name, member, revoke, onClose, onDone }: DisconnectMachineDialogProps) {
  // A row passes its member whether or not it is asked about: only an open question asks the host, and every time it opens,
  // as who leaves with the machine may have changed.
  const ref = name === null ? null : (member ?? name);
  const [step, setStep] = useState<Step>({ kind: "previewing" });
  const connection = useConnection();
  const through = useMachineName(connection.phase === "open" ? connection.connection : null);
  useEffect(() => {
    if (ref === null) return undefined;
    let live = true;
    setStep({ kind: "previewing" });
    void revoke(ref).then((answer) => {
      if (live) setStep("refused" in answer ? { kind: "refused", refusal: answer } : { kind: "ready", ...answer });
      return undefined;
    });
    return () => {
      live = false;
    };
  }, [ref, revoke]);
  if (name === null || ref === null) return null;
  const plan =
    step.kind === "ready" || step.kind === "writing" ? step : step.kind === "refused" ? step.plan : undefined;
  const submit = (): void => {
    if (plan === undefined) return;
    setStep({ kind: "writing", ...plan });
    const expect = [...plan.subjects, ...plan.clients].map((subject) => subject.hostId);
    void revoke(ref, expect).then((answer) => {
      if ("refused" in answer) {
        setStep({ kind: "refused", refusal: answer, plan });
        return undefined;
      }
      onDone(name);
      onClose();
      return undefined;
    });
  };
  const leaving = plan === undefined ? [] : others(plan, name, ref);
  return (
    <Dialog
      open
      alert
      onOpenChange={(open) => {
        // A revoke on its way cannot be taken back: the question stays until the host answers.
        if (!open && step.kind !== "writing") onClose();
      }}
      title={`Disconnect ${name}?`}
      description={`${name} leaves this mesh at once and can't reconnect until it's paired again.`}
      actions={
        <>
          <Button variant="ghost" onClick={onClose} disabled={step.kind === "writing"}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            loading={step.kind === "writing" || step.kind === "previewing"}
            disabled={plan === undefined}
            onClick={submit}
          >
            Disconnect
          </Button>
        </>
      }
    >
      {step.kind === "previewing" ? <Skeleton className="h-5 w-2/3 rounded-md" /> : null}
      {leaving.length === 0 ? null : (
        <p data-disconnect-also className="text-prose text-muted-foreground">
          {`Also leaving with it: ${leaving.join(", ")}.`}
        </p>
      )}
      {step.kind === "refused" ? <RefusedNotice name={name} through={through} refusal={step.refusal} /> : null}
    </Dialog>
  );
}

export interface DisconnectMachineButtonProps {
  readonly name: string;
  readonly member?: string | undefined;
  readonly revoke: MeshRevoke;
  readonly onDone: (name: string) => void;
  readonly size?: "sm" | "md";
}

/** Disconnect… on a mesh member's row, online or offline, with its own confirmation; its accessible name names it. */
export function DisconnectMachineButton({ name, member, revoke, onDone, size = "sm" }: DisconnectMachineButtonProps) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <Button
        variant="ghost"
        size={size}
        className="text-destructive"
        aria-label={`Disconnect ${name}…`}
        onClick={() => setAsking(true)}
      >
        Disconnect…
      </Button>
      <DisconnectMachineDialog
        name={asking ? name : null}
        member={member}
        revoke={revoke}
        onClose={() => setAsking(false)}
        onDone={onDone}
      />
    </>
  );
}
