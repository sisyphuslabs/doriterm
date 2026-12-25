import {
  type MeshPendingJoin,
  type MeshRemovedStatus,
  type MeshStatus,
  type MeshStuckReason,
  standingNotices,
} from "@doriface/protocol";
import { type ReactNode, useMemo } from "react";
import { Button, Fingerprint, Notice, SettingRow, cn } from "@doriface/ui";
import { rowValueClass } from "../settings/row-classes.ts";
import { formatAge } from "../workspace/model.ts";
import {
  type Disagreement,
  actMeans,
  approvalConsequence,
  asksForDigits,
  pendingAnswer,
  typedQuestion,
} from "./groups.ts";
import { TypedRequest } from "./typed-request.tsx";
import { OwnName } from "./own-name.tsx";
import { refusalText, settledText } from "./join-answer-text.ts";
import { shownName } from "./shown-name.ts";
import { useOpenNotices } from "./dismissed-notices.ts";
import { JoinedNotice } from "./joined-notice.tsx";
import { logFullText } from "./log-capacity.ts";
import { LogFillingBanner } from "./log-filling.tsx";
import { Command, type NameOf } from "./mesh-rows.tsx";
import type { Answered } from "./mesh-reader.ts";
import type { Verdict } from "./use-mesh.ts";
import { useJoinAnswer } from "./use-join-answer.ts";

/** What an owner runs on an affected machine to found a fresh mesh after a fail-closed removal (design section 3.7). */
const REFOUND_COMMAND = "doriface-host mesh leave && doriface-host mesh pair";

export interface ExpiredJoinRowProps {
  readonly join: MeshPendingJoin;
  readonly holder: string;
  readonly now: number;
}

/** A join whose offer ended: it takes no answer, so the row has none to give. */
export function ExpiredJoinRow({ join, holder, now }: ExpiredJoinRowProps) {
  return (
    <SettingRow
      title={
        join.kind === "agent" || join.kind === "device"
          ? `"${shownName(join.name)}" asked to join`
          : `${join.name} asked to join`
      }
      description={`through ${holder}; its offer ended ${formatAge(Date.parse(join.expiresAt), now)} ago`}
      control={
        <span data-row-value className={rowValueClass} data-mesh-answer="expired">
          Expired
        </span>
      }
    />
  );
}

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

export function RemovedRows({ removal }: { readonly removal: MeshRemovedStatus }) {
  const who = removal.members.map((entry) => entry.name).join(", ");
  return (
    <>
      {removal.members.map((entry) => (
        <SettingRow
          key={entry.hostId}
          inline
          title={entry.name}
          description={`removed by a backdated revoke from ${removal.revokedKey.name}'s key that this mesh cannot decide`}
          control={null}
        />
      ))}
      <SettingRow
        title="Re-found the mesh"
        description={
          <>
            <span className="block text-pretty">
              {`The mesh failed closed: no key of ${removal.revokedKey.name}'s gets in, and ${who} cannot rejoin this mesh. ` +
                `On ${who}, leave and found a new mesh, or rotate its keys.`}
            </span>
            <Command command={REFOUND_COMMAND} label="Copy the re-found command" />
          </>
        }
        control={null}
      />
    </>
  );
}

const dayOf = (iso: string): string => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });

function stuckText(reason: MeshStuckReason, nameOf: NameOf): string {
  switch (reason.kind) {
    case "name_taken":
      return `"${reason.name}" and its fallback names are taken on this host's core (${nameOf(reason.member)}).`;
    case "invalid_name":
      return `herdr refused the name "${reason.name}": ${reason.message}`;
    case "copied_core":
      return `Another machine here answers with ${nameOf(reason.member)}'s core.`;
    case "line_idle":
      return `The line to ${nameOf(reason.member)} has been up for 60 s without connecting.`;
    case "possibly_revoked":
      return "This host may have been revoked.";
    case "read_only":
      return `This host was revoked${reason.by.length === 0 ? "" : ` by ${reason.by.map(nameOf).join(", ")}`} and only reads the mesh until ${dayOf(reason.until)}.`;
    case "removed_undecidable":
      return "This host was removed by a revoke this mesh cannot decide.";
    case "log_full":
      return logFullText(reason.records);
    case "counter_behind":
      return `Its record counter is behind (file ${reason.file}, mesh ${reason.mesh}); it syncs before it signs.`;
    case "unknown":
      return "The host gives a reason this app does not know yet. Update the app to see it.";
  }
}

/** The warning about missing joins, put away on this device by the name of the loss, so the next one shows again. */
function useLoss(id: string | undefined): { readonly dismissed: boolean; readonly dismiss: (() => void) | undefined } {
  const losses = useMemo(() => (id === undefined ? [] : [{ id }]), [id]);
  const { open, dismiss } = useOpenNotices(losses);
  const [loss] = open;
  return { dismissed: id !== undefined && loss === undefined, dismiss: loss && (() => dismiss(loss)) };
}

export interface BannersProps {
  readonly status: MeshStatus;
  readonly disagreement: Disagreement | undefined;
  readonly nameOf: NameOf;
  readonly now?: number | undefined;
  readonly onRemoved: () => void;
  /** Leads to the list of connected devices. */
  readonly devicesLink: ReactNode;
}

/** The status document is advisory: a disagreement with what this device sees comes first, then problems, then news. */
export function MeshBanners({ status, disagreement, nameOf, now, onRemoved, devicesLink }: BannersProps) {
  const lost = useLoss(status.noticesLost);
  const standing = standingNotices(status.notices, now ?? Date.now());
  const { open, dismiss } = useOpenNotices(standing.notices);
  const more = standing.more + (status.noticesMore ?? 0);
  return (
    <>
      {disagreement === undefined ? null : (
        <div data-mesh-banner="disagreement">
          <Notice tone="warning" title="The status document disagrees with machine.list">
            {disagreement.otherHost ? "It was written for another host. " : ""}
            {disagreement.names.length === 0 ? "" : `machine.list shows ${disagreement.names.join(", ")} differently. `}
            Anyone connected to this host can rewrite the document, so trust what the machines list shows.
          </Notice>
        </div>
      )}
      {status.stuck.length === 0 ? null : (
        <div data-mesh-banner="stuck">
          <Notice tone="error" title="Mesh sync is stuck">
            {status.stuck.map((reason) => (
              <span key={`${reason.kind}-${"member" in reason ? reason.member : ""}`} className="block">
                {stuckText(reason, nameOf)}
              </span>
            ))}
          </Notice>
        </div>
      )}
      <LogFillingBanner status={status} />
      {status.noticesProblem === undefined || lost.dismissed ? null : (
        <div data-mesh-banner="notices-problem">
          <Notice
            tone="warning"
            title={
              status.noticesProblem === "damaged"
                ? "New-member notices may be missing"
                : "New-member notices are unavailable"
            }
          >
            {status.noticesProblem === "damaged"
              ? "The record of new members on this host was damaged, so earlier joins may be missing."
              : "This host cannot read its record of new members, so recent joins are not shown here."}
            <span className="block">{devicesLink}</span>
            {lost.dismiss === undefined ? null : (
              <Button className="mt-3" onClick={lost.dismiss}>
                I have seen this
              </Button>
            )}
          </Notice>
        </div>
      )}
      {status.budget.halvedUntil === null ? null : (
        <div data-mesh-banner="rate-limit">
          <Notice tone="warning" title="The relay is limiting this address">
            Other hosts behind the same address share its limit, so new lines open more slowly for now.
          </Notice>
        </div>
      )}
      {open.map((notice) => (
        <JoinedNotice
          key={notice.id}
          notice={notice}
          admittedBy={nameOf(notice.admittedBy)}
          member={status.members.some(({ hostId }) => hostId === notice.hostId)}
          onDismiss={() => dismiss(notice)}
          onRemoved={onRemoved}
        />
      ))}
      {more === 0 ? null : (
        <div data-mesh-banner="more-notices">
          <Notice tone="info" title={`+${more} more joined the mesh in the last 7 days`}>
            The machines, browsers and phones that are members now are all in the lists here.
          </Notice>
        </div>
      )}
    </>
  );
}
