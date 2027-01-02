import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@code-yeongyu/senpi";
import type { Node } from "./index.ts";

export type NoticeTone = "muted" | "warn";

export interface SlashHost {
  readonly pi: ExtensionAPI;
  readonly session: () => ExtensionContext | null;
  /** Returns the notice's id, so a later outcome can replace its text. */
  readonly notice: (text: string, tone?: NoticeTone) => string;
  readonly addCard: (node: Node) => void;
  readonly setText: (id: string, text: string) => void;
  readonly setProps: (id: string, props: Record<string, unknown>) => void;
  readonly remove: (id: string) => void;
  readonly exists: (id: string) => boolean;
  readonly nextId: (prefix: string) => string;
  readonly setEditorText: (text: string) => void;
  /**
   * Runs `verb arg` through the extension's own command, whose handler receives an ExtensionCommandContext. A fork, a
   * new session, a session switch and a tree navigation exist only there, not on the context `session_start` hands
   * over. The verb must be one a module declares in `actions`.
   */
  readonly runCommand: (verb: string, arg?: string) => void;
}

/** `arg` is text a browser sent: validate it against the session before acting on it. */
export type CommandAction = (ctx: ExtensionCommandContext, arg: string) => Promise<void> | void;

export interface SlashModule {
  /** Composer text, trimmed and matched exactly, that a native surface answers instead of omo's own TUI selector. */
  readonly redirects?: ReadonlyMap<string, () => void>;
  /** Returns true when the event was for a node this module drew. */
  readonly event?: (event: Record<string, unknown>) => boolean;
  readonly actions?: ReadonlyMap<string, CommandAction>;
}

export const fmtTokens = (count: number): string =>
  count >= 1_000_000
    ? `${(count / 1_000_000).toFixed(1)}M`
    : count >= 10_000
      ? `${Math.round(count / 1000)}K`
      : count >= 1000
        ? `${(count / 1000).toFixed(1)}K`
        : String(Math.round(count));

/** Ids come from the browser; a lookup by one starts from this check. */
export const isId = (value: unknown): value is string => typeof value === "string" && value !== "";
