import { messageOf } from "@doriface/protocol";
import { base64urlEncode } from "@doriface/crypto";
import { checkName } from "@doriface/mesh";
import { Button, buttonVariants, Field, Input, Notice } from "@doriface/ui";
import { useState } from "react";
import { desktopMeshJoin } from "../desktop/mesh-join.ts";
import { isIos, runsInstalled } from "../device/install.ts";
import { deviceName } from "../device/device-name.ts";
import type { PairingOffer } from "./fragment.ts";
import { carryInvite } from "./invite-handoff.ts";
import { JoinThisComputer } from "./join-this-computer.tsx";
import { useBrowserJoin } from "./use-browser-join.ts";
import { VerifyStep } from "./verify-step.tsx";
import { meshNameOf } from "../mesh/member-name.ts";

/** A browser joins with its own card, and only its person's answer confirms the shared join ceremony. */
export function MeshInvite({ offer }: { readonly offer?: PairingOffer }) {
  const flow = useBrowserJoin();
  const [machineJoin] = useState(() => desktopMeshJoin());
  const installed = runsInstalled();
  const [name, setName] = useState(() => meshNameOf(`${deviceName()}${installed ? "-app" : ""}`));
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string>();
  // A typed code from `doriface-host pair` opens a device pairing: the same code pairs this browser with that host.
  if (flow.device !== undefined) return <VerifyStep offer={flow.device} />;
  const transfer = async (): Promise<void> => {
    if (offer?.secret.mode !== "link") return;
    try {
      const params = new URLSearchParams({
        h: offer.hostId,
        k: base64urlEncode(offer.noiseStaticPub),
        s: base64urlEncode(offer.signPub),
        p: base64urlEncode(offer.secret.linkSecret),
        r: offer.relayUrl,
        m: "1",
      });
      await carryInvite(`${location.origin}/pair#${params}`);
      setCopied(true);
    } catch (error) {
      setCopyError(messageOf(error));
    }
  };
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center gap-5 px-4 py-10 md:px-6">
      {joinStatus(flow, installed) ?? (
        <>
          <h1 className="text-2xl font-semibold text-balance">Join this mesh</h1>
          {machineJoin === null || offer === undefined ? null : <JoinThisComputer offer={offer} join={machineJoin} />}
          <p className="max-w-measure text-base text-muted-foreground">
            This browser becomes a member and reaches every machine in the mesh.
          </p>
          <Field
            label="This browser's name"
            htmlFor="mesh-member-name"
            hint="Lowercase letters, digits, dots, underscores and hyphens"
          >
            <Input id="mesh-member-name" value={name} onValueChange={setName} maxLength={32} />
          </Field>
          {offer?.secret.mode === "link" && isIos() && !installed ? (
            <Button onClick={() => void transfer()}>Join in the home-screen app</Button>
          ) : null}
          {copied ? (
            <Notice title="Invite copied">
              In Safari, tap Share, then Add to Home Screen. Open the app and tap Paste invite. No card was sent.
            </Notice>
          ) : null}
          {copyError === undefined ? null : (
            <Notice title="Could not copy" tone="error">
              {copyError}
            </Notice>
          )}
          <Button
            variant="primary"
            size="lg"
            loading={flow.busy}
            disabled={offer === undefined || !checkName(name)}
            onClick={() => void flow.start(offer, name)}
          >
            Join
          </Button>
          <details className="text-prose text-muted-foreground">
            <summary>I meant to add a computer</summary>
            <p className="my-3">
              On that computer, run this with the invite, then compare the join code on both screens. On Windows, open
              the invite in the Doriterm app there and choose Join this computer.
            </p>
            <code className="block rounded-md bg-raised p-3 text-foreground">doriface-host mesh join &lt;link&gt;</code>
          </details>
        </>
      )}
    </main>
  );
}

type JoinFlow = ReturnType<typeof useBrowserJoin>;

function joinStatus(flow: JoinFlow, installed: boolean) {
  const state = flow.state;
  if (state?.phase === "comparing" || state?.phase === "waiting")
    return <JoinConfirmation state={state} inviter={flow.inviter} answer={flow.answer} installed={installed} />;
  if (state?.phase === "mismatch")
    return (
      <>
        <Notice title="Not joined" tone="warning">
          This invite may not come from your mesh. Ask for a new one from a machine you can see. No bundle and no
          membership were stored.
        </Notice>
        <a className={buttonVariants()} href="/join">
          Ask for a new invite
        </a>
      </>
    );
  if (state?.phase === "refused" || flow.failure !== undefined)
    return (
      <>
        <Notice title="Not joined" tone="error">
          {state?.phase === "refused" ? state.reason : flow.failure} This invite did not add a membership.
        </Notice>
        <a className={buttonVariants()} href="/join">
          Join again
        </a>
      </>
    );
  if (state?.phase === "interrupted")
    return (
      <Notice title="Resuming this join">
        The session dropped. This browser will continue the same invite and show the same code.
      </Notice>
    );
  return null;
}

function JoinConfirmation({
  state,
  inviter,
  answer,
  installed,
}: Pick<JoinFlow, "inviter" | "answer"> & {
  readonly state: Extract<JoinFlow["state"], { phase: "comparing" | "waiting" }>;
  readonly installed: boolean;
}) {
  return (
    <>
      <h1 className="text-2xl font-semibold text-balance">
        {state.phase === "comparing" ? `Have this code typed on ${inviter}` : `Waiting for approval on ${inviter}`}
      </h1>
      <p aria-label="Join code" className="text-center text-4xl font-semibold tracking-widest tabular-nums">
        {state.code}
      </p>
      <p className="max-w-measure text-base text-muted-foreground">
        {`Type it there yourself, or tell it the person who sent the invite by a call or in person, not in the chat that carried the link. If ${inviter} asks for no code or refuses this one, the invite is not from your mesh. An older ${inviter} shows a code instead: it has to be this one.`}
      </p>
      {installed && isIos() ? (
        <p className="text-prose text-muted-foreground">Switch to Safari to approve, then come back.</p>
      ) : null}
      {state.phase === "comparing" ? (
        <div className="flex flex-col gap-2">
          <Button variant="primary" size="lg" onClick={() => answer(true)}>
            The codes match
          </Button>
          <Button size="lg" onClick={() => answer(false)}>
            The codes differ
          </Button>
        </div>
      ) : null}
    </>
  );
}
