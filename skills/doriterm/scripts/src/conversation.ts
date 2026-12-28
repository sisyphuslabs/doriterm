// Which conversation the agent in a terminal is in now (#5510). A terminal, its name, labels and
// pid stay the same over /new, /clear and /resume, so a sender that chose it by what was said there
// reads the conversation too, and has term.send check it (`expect.conversation`).
import { agentKind, type AgentKind } from "./agent-kind.ts";
import {
  CODEX_TITLE,
  EVIDENCE_SCRIPT,
  isNamedAgent,
  judged,
  shownThread,
  type NamedAgent,
  type Verdict,
} from "./conversation-evidence.ts";
import { DoritermError } from "./errors.ts";
import { count, flag, fromBase64, rawOf, text, type Raw } from "./json.ts";
import { hcAddress, onOf, type Rpc } from "./rpc.ts";
import { parseTerminal } from "./terminals.ts";

export type Conversation =
  | { readonly state: "known"; readonly agent: AgentKind; readonly id: string }
  /** Nobody can tell which conversation this is; `reason` says why. Never read it as unchanged. */
  | { readonly state: "unknown"; readonly agent: AgentKind | undefined; readonly reason: string };

const READ_SECONDS = 15;

const evidence = async (rpc: Rpc, agent: NamedAgent, raw: Raw): Promise<Verdict> => {
  const terminal = parseTerminal(raw);
  const shown = shownThread(terminal.title);
  if (agent === "codex" && shown === undefined) {
    return { reason: `codex names its thread only in its title, when started as ${CODEX_TITLE}` };
  }
  const group = count(rawOf(raw["foreground"]), "pid") ?? terminal.pid;
  const read = rawOf(
    await rpc("machine.exec", {
      line: EVIDENCE_SCRIPT,
      ...onOf(terminal.machine),
      env: { DT_AGENT: agent, DT_GROUP: String(group ?? ""), DT_SHOWN: shown ?? "" },
      timeout: READ_SECONDS,
    }),
  );
  const [printed, said] = [text(read, "stdout") ?? "", text(read, "stderr") ?? ""].map(fromBase64);
  return count(read, "code") === 0 && !flag(read, "truncated")
    ? judged(agent, printed ?? "")
    : { reason: `${terminal.machine} could not read ${agent}'s records: ${(said ?? "").trim()}` };
};

export const readConversation = async (rpc: Rpc, address: string): Promise<Conversation> => {
  const raw = rawOf(await rpc("terminal.get", { terminal: hcAddress(address) }));
  // The agent's own report only: claude takes it back while its agents view is open.
  const app = text(rawOf(raw["status"]), "app");
  const agent = agentKind({ app, foreground: undefined, argv: [] }) ?? undefined;
  const unknown = (reason: string): Conversation => ({ state: "unknown", agent, reason });
  if (text(raw, "state") !== "live") return unknown("its program has ended");
  if (agent === undefined) return unknown("no agent reports its status in this terminal");
  if (!isNamedAgent(agent)) return unknown(`no way is known to read ${agent}'s conversation`);
  const verdict = await evidence(rpc, agent, raw);
  return "id" in verdict ? { state: "known", agent, id: verdict.id } : unknown(verdict.reason);
};

/** Throws unless the terminal is in the conversation `expected` right now. */
export const checkConversation = async (
  rpc: Rpc,
  address: string,
  expected: string,
): Promise<void> => {
  const now = await readConversation(rpc, address);
  if (now.state === "unknown") {
    throw new DoritermError(
      "conversation_unknown",
      `${address}: its conversation cannot be known (${now.reason}); nothing was typed`,
      "read term.conversation() again, as a switch may be under way; if it stays unknown, term.read() the screen and decide without expect.conversation",
    );
  }
  if (now.id !== expected) {
    throw new DoritermError(
      "conversation_changed",
      `${address} is in conversation ${now.id}, expected ${expected}; nothing was typed`,
      "term.read() it; send with the id term.conversation() gives now only if the message still belongs there",
    );
  }
};
