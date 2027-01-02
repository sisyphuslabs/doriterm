import {
  type ApprovalCore,
  type HcMethod,
  HcRpcError,
  type Terminal,
  terminalAsksPerson,
  machineOf,
  qualify,
} from "@doriface/protocol";
import { field } from "./rpc-lines.ts";

export const PERSON_RULE =
  "a permission question, a plan or a sign-in is answered by a person, in the app or its terminal; where an agent opened " +
  'the terminal, an agent may choose an option by its exact label (["accept", "<terminal>", "<label>"] over MCP, ' +
  'term.accept("<label>") in the skill\'s SDK), but no sign-in, password, account or purchase; do not retry it with ' +
  "exec, run, a script or hc";

/** What a call that would type into a question for a person is answered with, as the skill's SDK says it too. */
export const PERSON_ONLY = {
  kind: "person_only",
  message: `nothing was sent: ${PERSON_RULE}`,
} as const;

export type CoreCall = (method: HcMethod, params: object) => Promise<unknown>;

/** A look at a terminal and its screen; a core that does not answer throws, and nothing is typed. */
export const lookOver = (call: CoreCall): Pick<ApprovalCore, "terminal" | "screen"> => ({
  terminal: async (at) => (await call("terminal.get", { terminal: at })) as Terminal,
  screen: async (at, lines = 0) => {
    const text = field(await call("terminal.read", { terminal: at, lines }), "text");
    if (typeof text !== "string") throw new Error("the core gave no screen");
    return text;
  },
});

export const asksPerson = (call: CoreCall, address: string): Promise<boolean> =>
  terminalAsksPerson(lookOver(call), address);

/** What the core shows of a terminal; one that is gone is undefined. */
async function shown(call: CoreCall, terminal: string): Promise<Terminal | undefined> {
  try {
    return (await call("terminal.get", { terminal })) as Terminal;
  } catch (error) {
    if (error instanceof HcRpcError && error.kind === "not_found") return undefined;
    throw error;
  }
}

/**
 * Whether a person is asked in the parent that gets the notes about this terminal. One whose program says it is blocked
 * gets none meanwhile.
 */
export async function parentAsksPerson(call: CoreCall, address: string): Promise<boolean> {
  const child = await shown(call, address);
  if (child === undefined || typeof child.parent !== "string" || child.notify === false) return false;
  // The parent of a terminal on another machine is there or here.
  const places = new Set([
    child.parent,
    child.parent.includes("/") ? child.parent : qualify(child.parent, machineOf(child.address)),
  ]);
  const asked = await Promise.all(
    [...places].map(async (place) => {
      const parent = await shown(call, place);
      return parent?.state === "live" && parent.status?.state !== "blocked" && (await asksPerson(call, place));
    }),
  );
  return asked.includes(true);
}
