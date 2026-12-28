/**
 * The probe's writes to the app's own hc core, as another client would make them (the web e2e suite's core-doc.ts,
 * without its saved e2e environment): terminals started beside the app's, and the herdr-app layout document the page
 * draws its tabs from, written by compare-and-set.
 */
import { execFileSync } from "node:child_process";

export interface Core {
  readonly hc: string;
  readonly session: string;
  readonly env: Record<string, string>;
}

export function coreCall(core: Core, method: string, params: unknown): unknown {
  const request = `${JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })}\n`;
  const reply = execFileSync(core.hc, ["connect", "--session", core.session], {
    env: core.env,
    input: request,
    timeout: 30_000,
  }).toString();
  for (const line of reply.split("\n")) {
    if (!line.trim().startsWith("{")) continue;
    const message = JSON.parse(line) as { id?: unknown; result?: unknown; error?: unknown };
    if (message.id !== 1) continue;
    if ("result" in message) return message.result;
    throw new Error(`${method} failed: ${JSON.stringify(message.error)}`);
  }
  throw new Error(`${method}: no reply`);
}

const LAYOUT = "herdr-app";

export function readLayout(core: Core): { value: unknown; version: number } {
  const reply = coreCall(core, "doc.get", { name: LAYOUT }) as { value?: unknown; version?: unknown };
  return { value: reply.value ?? null, version: typeof reply.version === "number" ? reply.version : 0 };
}

export function writeLayout(core: Core, value: unknown): void {
  for (let attempt = 0; ; attempt += 1) {
    const { version } = readLayout(core);
    try {
      coreCall(core, "doc.set", { name: LAYOUT, value, version });
      return;
    } catch (error) {
      // The app writes this document too; a write between the read and the set is refused as a conflict.
      if (attempt >= 4 || !String(error).includes("conflict")) throw error;
    }
  }
}

/** Rows of a near-square grid holding `count` panes, as the render bench lays them out. */
export function gridRows(count: number): number[] {
  const columns = Math.ceil(Math.sqrt(count));
  const rows: number[] = [];
  for (let left = count; left > 0; left -= columns) rows.push(Math.min(columns, left));
  return rows;
}

export interface Tab {
  readonly id: string;
  readonly name: string;
  readonly terminals: readonly string[];
}

const block = (pane: string, terminal: string) => ({ content: { terminal }, id: pane, type: "block" });

function tabRoot(tab: Tab): unknown {
  let next = 0;
  const rows = gridRows(tab.terminals.length).map((width, row) => ({
    children: Array.from({ length: width }, () => {
      const at = next;
      next += 1;
      return block(`${tab.id}-p${at}`, tab.terminals[at] ?? "");
    }),
    id: `${tab.id}-r${row}`,
    type: "row",
  }));
  const only = rows.length === 1 ? rows[0]?.children : undefined;
  const children = only ?? [{ children: rows, id: `${tab.id}-rows`, type: "column" }];
  return { id: tab.id, name: tab.name, root: { children, id: tab.id, type: "row" } };
}

/** One space holding `tabs`, the first selected; its folder is where the app's new terminals would start. */
export function layoutOf(tabs: readonly Tab[], folder: string): unknown {
  return { spaces: [{ folder, id: "spc-probe", name: "", tabs: tabs.map(tabRoot) }] };
}

export function runTerminal(core: Core, argv: readonly string[], cwd: string): string {
  const run = coreCall(core, "terminal.run", { argv, cwd, env: {} }) as { address?: unknown };
  if (typeof run.address !== "string") throw new Error(`terminal.run named no address: ${JSON.stringify(run)}`);
  return run.address;
}

export function killTerminal(core: Core, address: string): void {
  try {
    coreCall(core, "terminal.kill", { terminal: address });
  } catch (error) {
    if (!String(error).includes("not_found")) throw error;
  }
}

export function liveTerminals(core: Core): string[] {
  const listed = coreCall(core, "terminal.list", {}) as { terminals?: { address?: unknown; state?: unknown }[] };
  return (listed.terminals ?? [])
    .filter((terminal) => terminal.state !== "finished")
    .map((terminal) => String(terminal.address));
}

/** What the core itself holds for each live terminal (its record and the tail of its screen): a failed launch's evidence. */
export function coreScreens(core: Core): unknown {
  try {
    return liveTerminals(core).map((terminal) => ({
      terminal: coreCall(core, "terminal.get", { terminal }),
      screen: (coreCall(core, "terminal.read", { terminal, lines: 0 }) as { text?: unknown }).text,
    }));
  } catch (error) {
    return String(error);
  }
}

/** The core's process and its terminal holders' (which run the shells), as `server.status` names them. */
export function corePids(core: Core): number[] {
  const status = coreCall(core, "server.status", {}) as { pid?: unknown; holders?: { pid?: unknown }[] };
  const pids = [status.pid, ...(status.holders ?? []).map((holder) => holder.pid)];
  return [...new Set(pids.filter((pid): pid is number => typeof pid === "number"))];
}

/** Ends the core's terminals and the core: it outlives the app, and a terminal's holder would outlive the core. */
export function stopCore(core: Core): void {
  for (const terminal of liveTerminals(core)) killTerminal(core, terminal);
  coreCall(core, "server.stop", {});
}
