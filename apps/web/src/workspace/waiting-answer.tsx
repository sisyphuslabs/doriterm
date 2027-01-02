import { useNow } from "@doriface/ui";
import type { HcConnection } from "@doriface/client";
import { useEffect, useRef } from "react";
import { useMachineName } from "../connection/attached-name.ts";
import { askInDialog } from "../mesh/asked-in-dialog.ts";
import { asksForDigits, pendingAnswer, typedQuestion } from "../mesh/groups.ts";
import { refusalText } from "../mesh/join-answer-text.ts";
import { holderOf, type JoinRequest } from "../mesh/join-requests.ts";
import { TypedRequest } from "../mesh/typed-request.tsx";
import { useJoinAnswer } from "../mesh/use-join-answer.ts";
import { type Mesh, useMesh } from "../mesh/use-mesh.ts";

function Asked({
  request,
  holder,
  now,
  besides,
  onAnswer,
}: {
  readonly request: JoinRequest;
  readonly holder: string;
  readonly now: number;
  readonly besides: HTMLElement | null;
  readonly onAnswer: Mesh["answer"];
}) {
  const { join, answered } = request;
  const answer = useJoinAnswer((verdict, digits) => onAnswer(request, verdict, digits));
  const state = pendingAnswer(join, now, answered);
  useEffect(() => askInDialog(join.nonce), [join.nonce]);
  const section = useRef<HTMLElement>(null);
  // The dialog may be taller than the screen: the question comes into view as it arrives, and again with the digits. They
  // go first: where both do not fit, the question is what stays.
  useEffect(() => {
    besides?.scrollIntoView({ block: "nearest" });
    section.current?.scrollIntoView({ block: "nearest" });
  }, [besides]);
  if (state === "expired") return null;
  return (
    // The margin keeps it above the dialog's own buttons, which stick to its bottom edge.
    <section
      ref={section}
      aria-label={typedQuestion(join, holder).title}
      className="flex scroll-mt-5 scroll-mb-20 flex-col gap-3"
      data-waiting-answer
    >
      <h3 className="font-semibold text-foreground">{typedQuestion(join, holder).title}</h3>
      <TypedRequest
        join={join}
        holder={holder}
        here={request.machine === null}
        state={state}
        answer={answer}
        problem={answer.failure ?? refusalText(join, holder, answered)}
      />
    </section>
  );
}

/**
 * Who waits for the owner on the invite a dialog shows, answered in that dialog: the card in the workspace stands behind it.
 * Nothing while no such request waits. `besides`: where this computer shows its digits, above it; both come into view.
 */
export function WaitingAnswer({
  connection,
  kind,
  besides = null,
}: {
  readonly connection: HcConnection;
  readonly kind: JoinRequest["join"]["kind"];
  readonly besides?: HTMLElement | null;
}) {
  const attachedName = useMachineName(connection);
  const { read, answer } = useMesh(connection);
  const now = useNow();
  if (read.phase !== "ready" && read.phase !== "none") return null;
  const request = read.requests.find(
    ({ machine, join }) =>
      machine === null &&
      join.kind === kind &&
      asksForDigits(join) &&
      pendingAnswer(join, now, undefined) !== "expired",
  );
  if (request === undefined) return null;
  return (
    <Asked
      key={request.join.nonce}
      request={request}
      holder={read.phase === "ready" ? holderOf(request, read.status) : attachedName}
      now={now}
      besides={besides}
      onAnswer={answer}
    />
  );
}
