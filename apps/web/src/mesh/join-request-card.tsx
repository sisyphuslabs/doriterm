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
import { pendingAnswer } from "./groups.ts";
import { holderOf, type JoinRequest } from "./mesh-reader.ts";
import { shownName } from "./shown-name.ts";
import { useJoinAnswer } from "./use-join-answer.ts";
import { useMesh } from "./use-mesh.ts";

/** What approving gives, by what the join asks to be (#2939: an agent pairs as a device of the inviting host). */
const GRANTS: Readonly<Record<JoinRequest["join"]["kind"], string>> = {
  client: "Approve only if it shows the same code. It will reach every machine in this mesh.",
  machine: "Approve only if it shows the same code. It joins this mesh as a machine.",
  agent:
    "Approve only if the agent shows the same code. It can read and type into your terminals, run commands and write files on this computer.",
};
const TITLES: Readonly<Record<JoinRequest["join"]["kind"], (name: string) => string>> = {
  client: (name) => `${name} wants to join`,
  machine: (name) => `${name} wants to join`,
  // Its own free words, unlike a mesh name: quoted, so they cannot pass for ours.
  agent: (name) => `The agent "${shownName(name)}" wants to connect`,
};
const ICONS = { client: Smartphone, machine: Monitor, agent: Bot } as const;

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
  readonly onAnswer: (request: JoinRequest, verdict: "approve" | "deny") => Promise<void>;
  readonly onLater: () => void;
}

function Card({ request, holder, now, more, compact, onAnswer, onLater }: CardProps) {
  const { join } = request;
  const { busy, failure, send } = useJoinAnswer((verdict) => onAnswer(request, verdict));
  const state = pendingAnswer(join, now, request.answered);
  const shownFailure = failure ?? refusalText(join, holder, request.answered);
  const Icon = ICONS[join.kind];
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
          disabled={busy !== undefined || join.code === undefined}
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
        <h2 id="join-request-title" className="min-w-0 flex-1 truncate text-lg font-semibold">
          {TITLES[join.kind](join.name)}
        </h2>
        <IconButton label="Not now" icon={<X />} onClick={onLater} />
      </header>
      {join.code === undefined ? (
        <p className="text-prose text-muted-foreground">Update the inviting machine to compare a join code.</p>
      ) : (
        <p aria-label="Join code" data-selectable="all" className="font-mono text-2xl tabular-nums">
          {join.code}
        </p>
      )}
      <p className="max-w-measure text-prose text-muted-foreground">{GRANTS[join.kind]}</p>
      {shownFailure === undefined ? null : <p className="text-prose text-status-blocked-text">{shownFailure}</p>}
      {settled}
      {compact ? (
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
export function JoinRequestCard({ connection }: { readonly connection: HcConnection }) {
  const attachedName = useMachineName(connection);
  const { read, answer } = useMesh(connection);
  const now = useNow();
  const compact = useWidthTier() === "compact";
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
  const announced = first === undefined ? "" : TITLES[first.join.kind](first.join.name);
  const live = <LiveAnnounced text={announced} />;
  if (!onWorkspace) return null;
  if (first === undefined) return live;
  return (
    <>
      {live}
      <div
        className={cn(
          "pointer-events-none fixed z-40 flex",
          compact
            ? "inset-x-0 bottom-0 flex-col"
            : "right-3 bottom-[calc(var(--statusbar-height)+0.75rem)] justify-end",
        )}
      >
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
      </div>
    </>
  );
}
