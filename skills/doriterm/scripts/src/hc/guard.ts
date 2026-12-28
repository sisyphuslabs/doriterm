import { snapshot } from "../commit.ts";
import { APP_DOC, viewOf } from "../doc.ts";
import { DoritermError } from "../errors.ts";
import { isRaw, parseJson, rawOf, sameJson, text, type Raw } from "../json.ts";
import { LOCAL, type Rpc } from "../rpc.ts";
import { notOurs } from "../targets.ts";
import { getTerminal, isProtected, listTerminals } from "../terminals.ts";

// The raw client keeps the rule the terminal handle and dt.workspace keep: the person's own
// terminals, and ones hc no longer knows, are never typed into, interrupted, relabelled, killed or
// removed, their tabs are never moved, renamed or hidden, and the core that hosts one is never
// stopped or restarted.
const CHANGES_A_TERMINAL = new Set([
  "terminal.send",
  "terminal.keys",
  "terminal.interrupt",
  "terminal.label",
  "terminal.kill",
  "terminal.rm",
  "terminal.keep",
  "terminal.put",
  // The chunked put names its terminal once, here; its pieces name only the transfer.
  "terminal.put_begin",
  "terminal.attach",
]);

// Stop ends the programs of every terminal the core hosts; a restart of their core is the
// person's call.
const REACHES_EVERY_TERMINAL = new Set(["server.stop", "server.restart"]);

const refuse = (what: string, method: string): never => {
  throw new DoritermError(
    "protected",
    `${what}; refusing ${method}`,
    "the person's terminals and their tabs are theirs: leave them as they are",
  );
};

const checkTerminal = async (rpc: Rpc, method: string, params: Raw): Promise<void> => {
  const address = text(params, "terminal");
  // Without a terminal hc refuses the call itself; an observing attach only reads.
  if (address === undefined || (method === "terminal.attach" && params["observe"] === true)) return;
  const terminal = await getTerminal(rpc, address);
  if (isProtected(terminal)) refuse(`${address} is the person's own terminal`, method);
};

// The core hosts its own terminals only; another machine's live on that machine's core.
const checkCore = async (rpc: Rpc, method: string): Promise<void> => {
  const hosted = await listTerminals(rpc, { all: true });
  const theirs = hosted.find((each) => each.machine === LOCAL && isProtected(each));
  if (theirs !== undefined) {
    refuse(`this core hosts ${theirs.address}, the person's own terminal`, method);
  }
};

// A write of the layout document must leave every tab that shows such a terminal exactly as it
// is, in the same space.
const checkLayout = async (rpc: Rpc, params: Raw): Promise<void> => {
  if (text(params, "name") !== APP_DOC) return;
  const { snap } = await snapshot(rpc, text(params, "on") ?? LOCAL);
  const next = isRaw(params["value"]) ? viewOf(rawOf(params["value"])) : [];
  for (const space of snap.spaces) {
    const kept = next.find((each) => each.id === space.id && each.name === space.name);
    for (const tab of space.tabs) {
      const why = notOurs(snap, tab.terminals);
      if (why === undefined) continue;
      const after = kept?.tabs.find((each) => each.id === tab.id);
      if (after === undefined || !sameJson(after.raw, tab.raw)) {
        refuse(`tab '${tab.name || tab.id}' in '${space.name || space.id}': ${why}`, "doc.set");
      }
    }
  }
};

/** The rpc behind `dt.hc`: every call that would change the person's terminals is refused. */
export const protectPersonsTerminals =
  (rpc: Rpc): Rpc =>
  async (method, given = {}, signal) => {
    // The check waits on the core, and the caller still holds `given`: what is checked and what
    // is sent is one copy taken now, as the wire would carry it.
    const wire: string | undefined = JSON.stringify(given);
    const params = wire === undefined ? undefined : parseJson(wire);
    if (!isRaw(params)) {
      throw new DoritermError(
        "usage",
        `hc ${method}: params must be an object of named values`,
        "hc takes its params by name",
      );
    }
    if (CHANGES_A_TERMINAL.has(method)) await checkTerminal(rpc, method, params);
    else if (method === "doc.set") await checkLayout(rpc, params);
    else if (REACHES_EVERY_TERMINAL.has(method)) await checkCore(rpc, method);
    return rpc(method, params, signal);
  };
