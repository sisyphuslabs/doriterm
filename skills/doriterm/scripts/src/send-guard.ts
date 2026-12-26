// What a send checks about its terminal before it types (#61): that the terminal still holds the
// occupant the sender recorded, and whose send has the key (claimKey). An address proves a
// location, not an occupant; a resend after a lost reply must not type the same task twice.
import { checkOptions } from "./dialect/refusals.ts";
import { DoritermError, fail, hasCode } from "./errors.ts";
import type { Rpc } from "./rpc.ts";
import { parseTerminal, type Labels, type Terminal } from "./terminals.ts";

/**
 * Who must hold the terminal. hc knows no agent session id; the program's `pid`, read from the
 * launch (`term.get().pid`), is what tells a relaunched or replaced occupant from the one recorded.
 */
export type Occupant = {
  readonly name?: string;
  readonly labels?: Labels;
  readonly pid?: number;
};

/**
 * A keyed send leaves its own claim, `dori.sent.<key>/<id>`, on the terminal; a later send with that
 * key types nothing. A bare `dori.sent.<key>` is the mark an older SDK left.
 */
export const SENT_PREFIX = "dori.sent.";

const KEY = /^[A-Za-z0-9._:-]{1,64}$/;

export const sentLabel = (key: string): string => {
  if (!KEY.test(key)) {
    throw new DoritermError(
      "usage",
      `'${key}' is not a send key`,
      "use 1 to 64 letters, digits, '.', '_', ':' or '-', such as <task>.<attempt>",
    );
  }
  return `${SENT_PREFIX}${key}`;
};

export const checkExpected = (expected: Occupant | undefined): void => {
  if (expected !== undefined)
    checkOptions(fail, "send expect", expected, ["name", "labels", "pid"]);
};

const shown = (value: string | number | undefined): string =>
  value === undefined ? "none" : String(value);

const differences = (terminal: Terminal, expected: Occupant): readonly string[] => [
  ...(expected.name === undefined || terminal.name === expected.name
    ? []
    : [`name ${shown(terminal.name)}, expected ${expected.name}`]),
  ...Object.entries(expected.labels ?? {}).flatMap(([key, value]) =>
    terminal.labels[key] === value
      ? []
      : [`label ${key}=${shown(terminal.labels[key])}, expected ${value}`],
  ),
  ...(expected.pid === undefined || terminal.pid === expected.pid
    ? []
    : [`pid ${shown(terminal.pid)}, expected ${expected.pid}`]),
];

export const checkOccupant = (terminal: Terminal, expected: Occupant | undefined): void => {
  const found = expected === undefined ? [] : differences(terminal, expected);
  if (found.length > 0) {
    throw new DoritermError(
      "occupant_mismatch",
      `${terminal.address} holds another occupant (${found.join("; ")}); nothing was typed`,
      "read it with term.get(), correct your ledger, and send to the terminal that holds the session you meant",
    );
  }
};

const isTaken = (labels: Labels, sent: string, own?: string): boolean =>
  Object.keys(labels).some(
    (label) => label !== own && (label === sent || label.startsWith(`${sent}/`)),
  );

export const releaseKey = async (rpc: Rpc, terminal: Terminal, claim: string): Promise<void> => {
  await rpc("terminal.label", { terminal: terminal.address, labels: { [claim]: "" } });
};

/**
 * Claims a key for one send, before it types; undefined when another send has it. hc applies label
 * writes one at a time and answers with every label, so of racing senders only the first sees its
 * claim alone. A loser withdraws, or a refused winner's key would stay taken.
 */
export const claimKey = async (
  rpc: Rpc,
  terminal: Terminal,
  sent: string,
): Promise<string | undefined> => {
  if (isTaken(terminal.labels, sent)) return undefined;
  const claim = `${sent}/${crypto.randomUUID()}`;
  const marked = parseTerminal(
    await rpc("terminal.label", { terminal: terminal.address, labels: { [claim]: "1" } }),
  );
  if (!isTaken(marked.labels, sent, claim)) return claim;
  await releaseKey(rpc, terminal, claim);
  return undefined;
};

/** hc's refusals of a send, all made before it types. Any other failure may have typed the text. */
export const typedNothing = (error: unknown): boolean =>
  ["blocked", "status_mismatch", "finished", "invalid_params", "still_starting"].some((code) =>
    hasCode(error, code),
  );
