// What a send checks about its terminal before it types (#61): that the terminal still holds the
// occupant the sender recorded, and whether it already took this send's key. An address proves a
// location, not an occupant; a resend after a lost reply must not type the same task twice.
import { checkOptions } from "./dialect/refusals.ts";
import { DoritermError, fail } from "./errors.ts";
import { isProtected, type Labels, type Terminal } from "./terminals.ts";

/**
 * Who must hold the terminal. hc knows no agent session id; the program's `pid`, read from the
 * launch (`term.get().pid`), is what tells a relaunched or replaced occupant from the one recorded.
 */
export type Occupant = {
  readonly name?: string;
  readonly labels?: Labels;
  readonly pid?: number;
};

/** A keyed send leaves `dori.sent.<key>` on its terminal; a later send with that key types nothing. */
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

export const checkKeyable = (terminal: Terminal): void => {
  if (isProtected(terminal)) {
    throw new DoritermError(
      "usage",
      `${terminal.address} is the person's own terminal; a send key would relabel it`,
      "send to it under their grant without a key, and read it back before any resend",
    );
  }
};
