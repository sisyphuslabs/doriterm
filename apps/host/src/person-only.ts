import { type HcMethod, HcRpcError, liveScreen, personAsked, type Terminal } from "@doriface/protocol";
import { field } from "./rpc-lines.ts";

export const PERSON_RULE =
  "a permission question, a plan or a sign-in is answered by a person, in the app or its terminal; do not retry it with " +
  "exec, run, a script or hc";

/** What a call that would type into a question for a person is answered with, as the skill's SDK says it too. */
export const PERSON_ONLY = {
  kind: "person_only",
  message: `nothing was sent: ${PERSON_RULE}`,
} as const;

type CoreCall = (method: HcMethod, params: object) => Promise<unknown>;

/** Reads the terminal and its screen from the core; a core that does not answer throws, and nothing is typed. */
export async function asksPerson(call: CoreCall, address: string): Promise<boolean> {
  const { terminal, screen } = await liveScreen(
    {
      terminal: async (at) => (await call("terminal.get", { terminal: at })) as Terminal,
      screen: async (at, lines = 0) => {
        const text = field(await call("terminal.read", { terminal: at, lines }), "text");
        if (typeof text !== "string") throw new Error("the core gave no screen");
        return text;
      },
    },
    address,
  );
  return personAsked(terminal, screen);
}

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
  const machine = child.address.slice(0, child.address.indexOf("/") + 1);
  // The parent of a terminal on another machine is there or here.
  const places = new Set([child.parent, child.parent.includes("/") ? child.parent : machine + child.parent]);
  const asked = await Promise.all(
    [...places].map(async (place) => {
      const parent = await shown(call, place);
      return parent?.state === "live" && parent.status?.state !== "blocked" && (await asksPerson(call, place));
    }),
  );
  return asked.includes(true);
}
