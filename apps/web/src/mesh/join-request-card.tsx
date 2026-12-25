import type { MeshStatus } from "@doriface/protocol";
import { useMachineName } from "../connection/attached-name.ts";
import type { HcConnection } from "@doriface/client";
import { Button, IconButton, cn } from "@doriface/ui";
import { Bot, Monitor, Smartphone, X } from "lucide-react";
import { useRouterState } from "@tanstack/react-router";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { useWidthTier } from "../layout/width-tier.ts";
import { formatAge } from "../workspace/model.ts";
import { useNow } from "../workspace/use-now.ts";
import { refusalText, settledText } from "./join-answer-text.ts";
import { actMeans, agentGrant, asksForDigits, pendingAnswer, typedQuestion } from "./groups.ts";
import { holderOf, type JoinRequest } from "./mesh-reader.ts";
import { useOpenNotices } from "./dismissed-notices.ts";
import { JoinedNotice, joinedTitle } from "./joined-notice.tsx";
import { OwnName } from "./own-name.tsx";
import { TypedRequest } from "./typed-request.tsx";
import { useJoinAnswer } from "./use-join-answer.ts";
import { useMesh } from "./use-mesh.ts";

const memberName = (status: MeshStatus, hostId: string): string =>
  status.members.find((member) => member.hostId === hostId)?.name ?? hostId;

/**
 * What approving gives beside a code the host sent, by what the join asks to be (#2939: an agent pairs as a device of the
 * inviting host).
 */
const GRANTS: Readonly<Record<JoinRequest["join"]["kind"], (join: JoinRequest["join"], holder: string) => string>> = {
  client: () => "Approve only if it shows the same code. It will reach every machine in this mesh.",
  machine: () => "Approve only if it shows the same code. It joins this mesh as a machine.",
  device: () => "",
  agent: (join, holder) => `Approve only if the agent shows the same code. It can ${agentGrant(join, holder)}.`,
};
const TITLES: Readonly<Record<JoinRequest["join"]["kind"], (name: string) => string>> = {
  client: (name) => `${name} wants to join`,
  machine: (name) => `${name} wants to join`,
  // It chooses its name freely: such a name stands below, on its own.
  agent: () => "An assistant wants to connect",
  device: () => "",
};
const titleOf = (join: JoinRequest["join"]): string =>
  asksForDigits(join) ? typedQuestion(join, "").title : TITLES[join.kind](join.name);
const ICONS = { client: Smartphone, machine: Monitor, agent: Bot, device: Smartphone } as const;

/** The live region draws again only when its words change, not on every render of the card that holds it. */
const LiveAnnounced = memo(function LiveAnnounced({ text }: { readonly text: string }) {
  return (
    <p aria-live="polite" aria-atomic="true" className="sr-only" data-join-request-live>
      {text}
    </p>
  );
});

/**
 * The card never takes focus from a terminal, but a person may tab or click into it; when it leaves (answered, Not now)
 * with focus inside, focus goes back to where it came from instead of falling to the page body.
 */
function useFocusReturn(): (node: HTMLElement | null) => void {
  const card = useRef<HTMLElement | null>(null);
  const came = useRef<HTMLElement | null>(null);
  const onFocusIn = useCallback((event: FocusEvent) => {
    const from = event.relatedTarget;
    if (from instanceof HTMLElement && card.current?.contains(from) !== true) came.current = from;
  }, []);
  useEffect(
    () => () => {
      const from = came.current;
      const inside =
        card.current?.contains(document.activeElement) === true || document.activeElement === document.body;
      if (from !== null && from.isConnected && inside) from.focus({ preventScroll: true });
    },
    [],
  );
  return useCallback(
    (node: HTMLElement | null) => {
      card.current?.removeEventListener("focusin", onFocusIn);
      card.current = node ?? card.current;
      node?.addEventListener("focusin", onFocusIn);
    },
    [onFocusIn],
  );
}

interface CardProps {
  readonly request: JoinRequest;
  readonly holder: string;
  readonly now: number;
  readonly more: number;
  readonly compact: boolean;
  readonly onAnswer: (request: JoinRequest, verdict: "approve" | "deny", digits?: string) => Promise<void>;
  readonly onLater: () => void;
}

function Card({ request, holder, now, more, compact, onAnswer, onLater }: CardProps) {
  const { join } = request;
  const answer = useJoinAnswer((verdict, digits) => onAnswer(request, verdict, digits));
  const { busy, failure, send } = answer;
  const state = pendingAnswer(join, now, request.answered);
  const shownFailure = failure ?? refusalText(join, holder, request.answered);
  const Icon = ICONS[join.kind];
  const act = join.kind === "agent" ? actMeans(join, holder) : undefined;
  const typed = asksForDigits(join);
  const keepFocus = useFocusReturn();
  const source = `Invite from ${holder} · ends in ${formatAge(0, Date.parse(join.expiresAt) - now)}${more > 0 ? ` · ${more} more in Settings` : ""}`;
  const buttons =
    state === "open" ? (
      <div className={cn("flex gap-2", compact && "flex-col-reverse")} data-mesh-answer="open">
        <Button
          size={compact ? "lg" : "md"}
          data-mesh-verdict="deny"
          loading={busy === "deny"}
          disabled={busy !== undefined}
          onClick={() => send("deny")}
        >
          Deny
        </Button>
        <Button
          size={compact ? "lg" : "md"}
          variant="primary"
          data-mesh-verdict="approve"
          loading={busy === "approve"}
          disabled={busy !== undefined}
          onClick={() => send("approve")}
        >
          Approve
        </Button>
      </div>
    ) : null;
  // Once answered the line takes the buttons' turn above the footer, so the footer's source never shrinks to fit it.
  const settled =
    state === "open" || state === "expired" ? null : (
      <p className="text-prose" data-mesh-answer={state}>
        {settledText(state, join, holder)}
      </p>
    );
  return (
    <section
      ref={keepFocus}
      aria-labelledby="join-request-title"
      data-join-request={join.nonce}
      className={cn(
        "motion-arrive pointer-events-auto flex flex-col gap-3 border border-border bg-popover p-5 text-popover-foreground shadow-overlay [--arrive-duration:var(--duration-card)] [--arrive-ease:var(--ease-enter)] [--arrive-from:translateY(8px)]",
        compact
          ? "rounded-t-xl border-x-0 border-b-0 pr-[calc(var(--safe-right)+1.25rem)] pb-[calc(var(--safe-bottom)+1.25rem)] pl-[calc(var(--safe-left)+1.25rem)]"
          : "w-[25rem] rounded-xl",
      )}
    >
      <header className="flex items-center gap-2">
        <Icon aria-hidden className="size-4 text-muted-foreground" />
        <h2 id="join-request-title" className={cn("min-w-0 flex-1 text-lg font-semibold", !typed && "truncate")}>
          {titleOf(join)}
        </h2>
        <IconButton label="Not now" icon={<X />} onClick={onLater} />
      </header>
      {typed && state !== "expired" ? (
        <TypedRequest
          join={join}
          holder={holder}
          here={request.machine === null}
          state={state}
          answer={answer}
          problem={shownFailure}
          large={compact}
        />
      ) : (
        <>
          <p aria-label="Join code" data-selectable="all" className="font-mono text-2xl tabular-nums">
            {join.code}
          </p>
          {join.kind === "agent" ? <OwnName join={join} /> : null}
          <p className="max-w-measure text-prose text-muted-foreground">{GRANTS[join.kind](join, holder)}</p>
          {act === undefined ? null : <p className="max-w-measure text-prose text-muted-foreground">{act}</p>}
          {shownFailure === undefined ? null : <p className="text-prose text-status-blocked-text">{shownFailure}</p>}
          {settled}
        </>
      )}
      {typed ? (
        <p className="text-sm text-muted-foreground">{source}</p>
      ) : compact ? (
        <>
          {buttons}
          <p className="text-center text-sm text-muted-foreground">{source}</p>
        </>
      ) : (
        <div className="flex items-center gap-3">
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">{source}</p>
          {buttons}
        </div>
      )}
    </section>
  );
}

/**
 * The trust step wherever the owner is looking (#2939): the first join waiting on any machine this app reaches, with
 * its code and what approving gives, answered on the machine that holds it. "Not now" hides that one join here; it
 * stays in Settings > Machines until its offer ends.
 */
export function JoinRequestCard({
  connection,
  keyboard,
}: {
  readonly connection: HcConnection;
  /** The soft keyboard's reach over the page, and the height it leaves. */
  readonly keyboard: { readonly inset: number; readonly room: number | undefined };
}) {
  const attachedName = useMachineName(connection);
  const { read, answer, refresh } = useMesh(connection);
  const { open: joined, dismiss } = useOpenNotices(read.phase === "ready" ? read.status.notices : []);
  const now = useNow();
  const compact = useWidthTier() === "compact";
  const sheet = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // With the keyboard up the card is taller than what is left: the digits and both answers come first.
    const active = document.activeElement;
    if (keyboard.room !== undefined && sheet.current?.contains(active) === true)
      active?.closest("form")?.scrollIntoView({ block: "end" });
  }, [keyboard.room]);
  const [later, setLater] = useState<ReadonlySet<string>>(new Set());
  // The workspace stays mounted under Settings, whose Machines section lists the same joins: the card is the workspace's.
  const onWorkspace = useRouterState({ select: (state) => state.location.pathname }) === "/";
  const waiting =
    read.phase === "ready" || read.phase === "none"
      ? read.requests.filter(
          (request) => !later.has(request.join.nonce) && pendingAnswer(request.join, now, undefined) !== "expired",
        )
      : [];
  const first = waiting[0];
  // Mounted, empty, before any card, so a screen reader announces a card arriving without moving focus to it.
  // A machine that came in without a question is told where the person is looking; the others stay in Settings.
  const unasked = joined.find((notice) => notice.unasked === true);
  const announced = first !== undefined ? titleOf(first.join) : unasked === undefined ? "" : joinedTitle(unasked);
  const live = <LiveAnnounced text={announced} />;
  if (!onWorkspace) return null;
  if (first === undefined && unasked === undefined) return live;
  return (
    <>
      {live}
      <div
        ref={sheet}
        style={compact ? { bottom: keyboard.inset, maxHeight: keyboard.room ?? "100dvh" } : undefined}
        className={cn(
          "pointer-events-none fixed z-40 flex",
          compact
            ? "inset-x-0 flex-col overflow-y-auto overscroll-contain"
            : "right-3 bottom-[calc(var(--statusbar-height)+0.75rem)] justify-end",
        )}
      >
        {first === undefined ? (
          unasked === undefined || read.phase !== "ready" ? null : (
            <div className="pointer-events-auto max-w-[25rem] border border-border bg-popover text-popover-foreground shadow-overlay max-sm:max-w-none sm:rounded-xl">
              <JoinedNotice
                key={unasked.id}
                notice={unasked}
                admittedBy={memberName(read.status, unasked.admittedBy)}
                member={read.status.members.some(({ hostId }) => hostId === unasked.hostId)}
                size={compact ? "lg" : "md"}
                onDismiss={() => dismiss(unasked)}
                onRemoved={refresh}
              />
            </div>
          )
        ) : (
          <Card
            key={first.join.nonce}
            request={first}
            holder={read.phase === "ready" ? holderOf(first, read.status) : attachedName}
            now={now}
            more={waiting.length - 1}
            compact={compact}
            onAnswer={answer}
            onLater={() => setLater((hidden) => new Set([...hidden, first.join.nonce]))}
          />
        )}
      </div>
    </>
  );
}
