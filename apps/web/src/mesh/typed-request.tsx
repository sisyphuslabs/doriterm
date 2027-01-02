import { buttonVariants } from "@doriface/ui";
import { Link } from "@tanstack/react-router";
import { useId } from "react";
import { connectionStore } from "../connection/store.ts";
import { desktopPairOffer } from "../desktop/pair-bridge.ts";
import { DigitsForm } from "./digits-form.tsx";
import { actMeans, type PendingAnswer, typedQuestion } from "./groups.ts";
import { settledText } from "./join-answer-text.ts";
import type { JoinRequest } from "./join-requests.ts";
import { OwnName } from "./own-name.tsx";
import type { JoinAnswer } from "./use-join-answer.ts";

export interface TypedRequestProps {
  readonly join: JoinRequest["join"];
  readonly holder: string;
  /** Whether the host of this computer, the one the app runs, holds the request: only there the app opens invites. */
  readonly here: boolean;
  readonly state: Exclude<PendingAnswer, "expired">;
  readonly answer: JoinAnswer;
  readonly problem: string | undefined;
  readonly large?: boolean;
}

/** What a waiting request asks and the owner's answer to it by its digits, for the card and for the row in Settings. */
export function TypedRequest({ join, holder, here, state, answer, problem, large }: TypedRequestProps) {
  const about = useId();
  if (state === "deny" || state === "over" || state === "gone") {
    const opens =
      join.kind === "device" && here && desktopPairOffer() !== null && connectionStore.settings.mode === "loopback";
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
        {join.kind === "device" || join.joinerConfirmed ? "It was let in." : settledText(state, join, holder)}
      </p>
    );
  const { check, grant, field } = typedQuestion(join, holder);
  const act = join.kind === "agent" ? actMeans(join, holder) : undefined;
  return (
    <>
      <div id={about} className="flex max-w-measure flex-col gap-2 text-prose text-pretty text-muted-foreground">
        <OwnName join={join} />
        <p>{check}</p>
        <p className="text-foreground">{grant}</p>
        {act === undefined ? null : <p className="text-foreground">{act}</p>}
      </div>
      <DigitsForm answer={answer} label={field} problem={problem} describedBy={about} large={large ?? false} />
    </>
  );
}
