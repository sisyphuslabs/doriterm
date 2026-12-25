import { buttonVariants } from "@doriface/ui";
import { Link } from "@tanstack/react-router";
import { useId } from "react";
import { connectionStore } from "../connection/store.ts";
import { desktopPairOffer } from "../desktop/pair-bridge.ts";
import { DigitsForm } from "./digits-form.tsx";
import { deviceQuestion, type PendingAnswer } from "./groups.ts";
import { settledText } from "./join-answer-text.ts";
import type { JoinRequest } from "./mesh-reader.ts";
import { OwnName } from "./own-name.tsx";
import type { JoinAnswer } from "./use-join-answer.ts";

export interface DeviceRequestProps {
  readonly join: JoinRequest["join"];
  readonly holder: string;
  /** Whether the host of this computer, the one the app runs, holds the request: only there the app opens invites. */
  readonly here: boolean;
  readonly state: Exclude<PendingAnswer, "expired">;
  readonly answer: JoinAnswer;
  readonly problem: string | undefined;
  readonly large?: boolean;
}

/** What a waiting device asks and the owner's answer to it, for the card and for the row in Settings. */
export function DeviceRequest({ join, holder, here, state, answer, problem, large }: DeviceRequestProps) {
  const about = useId();
  if (state === "deny" || state === "over" || state === "gone") {
    const opens = here && desktopPairOffer() !== null && connectionStore.settings.mode === "loopback";
    return (
      <div className="flex flex-col items-start gap-3" data-mesh-answer={state}>
        <p role="status" className="text-prose">
          {state === "deny"
            ? `It was not let in. ${opens ? "" : `Open a new invite on ${holder}.`}`
            : settledText(state, join, holder)}
        </p>
        {opens ? (
          <Link to="/settings" hash="device" className={buttonVariants({ variant: "secondary" })}>
            Open a new invite
          </Link>
        ) : null}
      </div>
    );
  }
  if (state === "approve")
    return (
      <p className="text-prose" data-mesh-answer={state}>
        It was let in.
      </p>
    );
  const { check, grant } = deviceQuestion(holder);
  return (
    <>
      <div id={about} className="flex max-w-measure flex-col gap-2 text-prose text-pretty text-muted-foreground">
        <OwnName join={join} />
        <p>{check}</p>
        <p className="text-foreground">{grant}</p>
      </div>
      <DigitsForm answer={answer} problem={problem} describedBy={about} large={large ?? false} />
    </>
  );
}
