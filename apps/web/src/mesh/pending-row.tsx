import type { MeshPendingJoin } from "@doriface/protocol";
import { Button, Fingerprint, SettingRow, cn, formatAge } from "@doriface/ui";
import { rowValueClass } from "../appearance/row-classes.ts";
import { actMeans, approvalConsequence, asksForDigits, pendingAnswer, typedQuestion } from "./groups.ts";
import { TypedRequest } from "./typed-request.tsx";
import { OwnName } from "./own-name.tsx";
import { refusalText, settledText } from "./join-answer-text.ts";
import type { Answered } from "./join-requests.ts";
import type { Verdict } from "./join-requests.ts";
import { useJoinAnswer } from "./use-join-answer.ts";
import { ExpiredJoinRow } from "./expired-join-row.tsx";

export interface PendingRowProps {
  readonly join: MeshPendingJoin;
  /** The machine that holds the join, whose approval document answers it. */
  readonly holder: string;
  /** Whether this computer's own host holds it. */
  readonly here: boolean;
  readonly now: number;
  /** The holder's answer document, when it names this join. */
  readonly answered: Answered | undefined;
  readonly onAnswer: (verdict: Verdict, digits?: string) => Promise<void>;
}

/** What a join asks to be, as the row's title names it. */
const JOIN_KINDS: Readonly<Record<MeshPendingJoin["kind"], string>> = {
  client: "browser",
  machine: "machine",
  agent: "AI agent",
  device: "device",
};

export function PendingRow({ join, holder, here, now, answered, onAnswer }: PendingRowProps) {
  const answer = useJoinAnswer(onAnswer);
  const { busy, failure, send } = answer;
  const left = Date.parse(join.expiresAt) - now;
  const state = pendingAnswer(join, now, answered);
  const shownFailure = failure ?? refusalText(join, holder, answered);
  const consequence = approvalConsequence(join, holder);
  const act = join.kind === "agent" ? actMeans(join, holder) : undefined;
  // The offer can end while the row is up, before the groups move it.
  if (state === "expired") return <ExpiredJoinRow join={join} holder={holder} now={now} />;
  if (asksForDigits(join))
    return (
      <SettingRow
        title={typedQuestion(join, holder).title}
        description={
          <div className="flex flex-col gap-3">
            <span>{`through ${holder}, offer open for ${formatAge(0, left)} more`}</span>
            <TypedRequest
              join={join}
              holder={holder}
              here={here}
              state={state}
              answer={answer}
              problem={shownFailure}
            />
          </div>
        }
        control={null}
      />
    );
  return (
    <SettingRow
      title={
        join.kind === "agent" ? "An assistant wants to connect" : `Approve "${join.name}" (${JOIN_KINDS[join.kind]})?`
      }
      description={
        <>
          {join.kind === "agent" ? <OwnName join={join} /> : null}
          <span className="block">{`through ${holder}, offer open for ${formatAge(0, left)} more`}</span>
          <span
            aria-label="Join code"
            data-selectable="all"
            className="my-3 block font-mono text-2xl tracking-widest tabular-nums"
          >
            {join.code}
          </span>
          <span className="block">
            Approve only if the joining screen shows the same code. Look at it, or ask by a call or in person, not in
            the chat that carried the link.
          </span>
          <details className="mt-2">
            <summary>Details</summary>
            <Fingerprint
              label={join.kind === "agent" ? "This agent's key" : `${join.name}'s key`}
              value={join.fingerprint.replaceAll(" ", "")}
            />
          </details>
          {shownFailure === undefined ? null : (
            <span className="mt-1 block text-status-blocked-text">{shownFailure}</span>
          )}
          {consequence === undefined ? null : <span className="mt-1 block">{consequence}</span>}
          {act === undefined ? null : <span className="mt-1 block">{act}</span>}
        </>
      }
      control={
        state === "open" ? (
          <div className="flex gap-2" data-mesh-answer={state}>
            <Button
              data-mesh-verdict="deny"
              loading={busy === "deny"}
              disabled={busy !== undefined}
              onClick={() => send("deny")}
            >
              The codes differ
            </Button>
            <Button
              variant="primary"
              data-mesh-verdict="approve"
              loading={busy === "approve"}
              disabled={busy !== undefined}
              onClick={() => send("approve")}
            >
              Approve
            </Button>
          </div>
        ) : (
          // As tall as the buttons it replaces, so the rows below stay where they were.
          <span
            data-row-value
            className={cn("inline-flex min-h-(--control) items-center", rowValueClass)}
            data-mesh-answer={state}
          >
            {settledText(state, join, holder)}
          </span>
        )
      }
    />
  );
}
