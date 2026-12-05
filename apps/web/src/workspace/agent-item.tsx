import {
  AgentCard,
  AgentFold,
  AgentRow,
  IconButton,
  Menu,
  MenuItem,
  MenuSeparator,
  RowWithActions,
  type Agent,
  type AgentStatus,
} from "@doriface/ui";
import { Ellipsis, Pencil, Pin, PinOff, Power } from "lucide-react";
import { memo, type PointerEvent } from "react";
import { useAskSession } from "./session-context.ts";
import { useTerminalGrab } from "./terminal-drag.tsx";
import { agentShort, isAgentKind } from "./agent-kind.ts";
import { usePin } from "./use-pin.ts";

/** What can be done with an agent: its "..." menu and its right-click menu hold the same items. */
export function AgentMenuItems({ agent }: { readonly agent: Agent }) {
  const pin = usePin();
  const ask = useAskSession();
  const pinned = agent.pinned === true;
  return (
    <>
      <MenuItem icon={pinned ? <PinOff /> : <Pin />} onClick={() => pin(agent.id, !pinned)}>
        {pinned ? "Unpin" : "Pin to top"}
      </MenuItem>
      <MenuItem icon={<Pencil />} onClick={() => ask({ kind: "rename", address: agent.id })}>
        Rename…
      </MenuItem>
      <MenuSeparator />
      <MenuItem icon={<Power />} destructive onClick={() => ask({ kind: "end", address: agent.id })}>
        End session…
      </MenuItem>
    </>
  );
}

/**
 * Hover or keyboard focus shows only these two; everything else about the agent is in the "..." menu. A touch screen
 * draws More alone: Pin is its menu's first item, and the row keeps its age and machine (#950, after #798/#808).
 */
export function AgentActions({ agent }: { readonly agent: Agent }) {
  const pin = usePin();
  const pinned = agent.pinned === true;
  return (
    <>
      <IconButton
        label={pinned ? `Unpin ${agent.name}` : `Pin ${agent.name} to the top`}
        // One pin shape at the resting pin's 14 px: Unpin draws that same pin filled, since PinOff's slashed body is drawn
        // smaller inside the same box and would shrink under the pointer (#1562). Only Unpin stands in for that pin; an
        // unpinned row's Pin to top keeps the actions' own size, the same as More beside it (#1555).
        icon={pinned ? <Pin className="fill-current" /> : <Pin />}
        className={pinned ? "size-6 coarse:hidden [&_svg:not([data-slot=spinner])]:size-3.5" : "size-6 coarse:hidden"}
        onClick={() => pin(agent.id, !pinned)}
      />
      <Menu
        align="end"
        trigger={<IconButton label={`More for ${agent.name}`} icon={<Ellipsis />} className="size-6" />}
      >
        <AgentMenuItems agent={agent} />
      </Menu>
    </>
  );
}

export interface AgentItemProps {
  readonly agent: Agent;
  readonly selected: boolean;
  readonly compactBlocked: boolean;
  readonly onOpen: (address: string) => void;
  readonly rail: boolean;
  /** The phone's Agents screen: the agent as a card with its state, what it said and where it runs (#3020). */
  readonly card: boolean;
  /** A double-click asks for a new name, as a space row's does (#2658); not on the phone, where a tap opens the agent. */
  readonly doubleClickRenames: boolean;
  readonly depthCap: number;
  readonly disclosure: boolean;
  readonly parentName?: string;
  readonly folded: boolean;
  readonly foldDisabled: boolean;
  readonly foldCount: number;
  readonly foldBlocked: number;
  readonly foldUrgency: AgentStatus;
  readonly foldLead: number;
  readonly onToggleFold: (address: string) => void;
  /** A touch tablet's compact row (the design photo, #3319): the agent's chip, name and age; its actions on a long press. */
  readonly compact?: boolean;
}

/** The short name a compact row's chip shows: the agent's own ("omo", "cc", "cx"), else what runs ("sh"). */
const chipOf = (kind: string | undefined): string =>
  kind !== undefined && isAgentKind(kind) ? agentShort(kind) : kind === "shell" ? "sh" : "›_";

/** One agent's row with its actions; it draws again only when what it shows changed (#2086). */
export const AgentItem = memo(function AgentItem({
  agent,
  selected,
  compactBlocked,
  onOpen,
  rail,
  card,
  doubleClickRenames,
  depthCap,
  disclosure,
  parentName,
  folded,
  foldDisabled,
  foldCount,
  foldBlocked,
  foldUrgency,
  foldLead,
  onToggleFold,
  compact = false,
}: AgentItemProps) {
  const ask = useAskSession();
  const grab = useTerminalGrab();
  const shared = {
    agent,
    selected,
    onSelect: onOpen,
    depthCap,
    disclosure,
    ...(parentName === undefined ? {} : { parentName }),
    ...(doubleClickRenames ? { onDoubleClick: () => ask({ kind: "rename", address: agent.id }) } : {}),
    ...(grab === null
      ? {}
      : {
          onPointerDown: (event: PointerEvent<HTMLElement>) => grab.onPointerDown(event, agent.id, agent.name),
          onClickCapture: grab.onClickCapture,
        }),
  };
  // The card draws its fold inside, at its foot, so it keeps no fold column left of it.
  const row = card ? (
    <AgentCard {...shared} disclosure={false} footRoom={foldCount > 0} compactBlocked={compactBlocked} />
  ) : (
    <AgentRow
      {...shared}
      compactBlocked={compactBlocked}
      rail={rail}
      // A sub-agent with its own fold carries that control on its guide; an open parent runs its guide down to theirs.
      knot={(agent.depth ?? 0) > 0 && foldCount > 0}
      thread={!rail && foldCount > 0 && !folded}
      {...(compact && !rail ? { chip: chipOf(agent.kind) } : {})}
    />
  );
  // The rail has no room for the hover actions or tree controls, but its right-click opens the same menu (#699).
  if (rail) return <RowWithActions row={row} actions={null} menu={<AgentMenuItems agent={agent} />} />;
  const leading =
    foldCount > 0 ? (
      <AgentFold
        name={agent.name}
        folded={folded}
        disabled={foldDisabled}
        count={foldCount}
        blocked={foldBlocked}
        urgency={foldUrgency}
        onToggle={() => onToggleFold(agent.id)}
        {...(card ? { labeled: true } : { style: { marginLeft: foldLead } })}
      />
    ) : undefined;
  return (
    <RowWithActions
      row={row}
      {...(leading === undefined ? {} : { leading, leadingAt: card ? ("foot" as const) : ("start" as const) })}
      actions={compact ? null : <AgentActions agent={agent} />}
      menu={<AgentMenuItems agent={agent} />}
      coarseActions={!compact}
    />
  );
});
