import type { ReactNode } from "react";
import type { AgentTreeGuide } from "./agent-tree-geometry.ts";
import type { AvatarColor } from "./space-details.ts";
import type { AgentStatus } from "./status.tsx";

export interface Agent {
  readonly id: string;
  readonly name: string;
  readonly status: AgentStatus;
  /** The tab name or the agent's title, after a middle dot. */
  readonly detail?: string;
  /** The space the agent's terminal is in: the phone card's last line, beside the machine. */
  readonly space?: string;
  /** The colour of that space's avatar, as the spaces list draws it: the phone card leads with that tile. */
  readonly spaceColor?: AvatarColor;
  /** Shown for agents on another machine. */
  readonly machine?: string;
  /** Pre-formatted age: "<1m", "4m", "2h". */
  readonly age?: string;
  readonly icon?: ReactNode;
  /** The key of the mark drawn for what the agent runs. */
  readonly kind?: string;
  readonly pinned?: boolean;
  /** It leads the other agents: marked beside its name wherever it is listed. */
  readonly lead?: boolean;
  /** How far the agent's own todo list has got, when it draws one: `done` of `total`. */
  readonly todo?: { readonly done: number; readonly total: number };
  /** How deep the row sits under the agent that started it; absent or 0 for a top-level row. */
  readonly depth?: number;
  /** One cell per level above the row, as the list it is drawn in shapes them. */
  readonly guides?: readonly AgentTreeGuide[];
  /** The rows of the agent's subtree in the list it is drawn in: what a folded row counts. */
  readonly descendants?: number;
  /** The most urgent of the agent and its live sub-agents, a sub-agent's done read as idle. */
  readonly urgency?: AgentStatus;
  /** The agent that started it ended or went away: it runs on with no owner until someone closes it. */
  readonly ownerless?: boolean;
}
