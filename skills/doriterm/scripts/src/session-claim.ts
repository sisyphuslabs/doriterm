import { DoritermError, hasCode } from "./errors.ts";
import { hcAddress, type Rpc } from "./rpc.ts";
import { getTerminal, parseTerminal, type Labels } from "./terminals.ts";

// `dori.restore/<id>` on a stopped terminal: a caller is starting its program again, then the id of
// the terminal that runs it. The app does not read it.
const CLAIM = "dori.restore/";
const STARTING = "starting";

export type Stopped = { readonly address: string; readonly labels: Labels };

const isLive = async (rpc: Rpc, address: string): Promise<boolean> => {
  try {
    return (await getTerminal(rpc, address)).state === "live";
  } catch (error) {
    if (hasCode(error, "not_found")) return false;
    throw error;
  }
};

/** Throws when the program runs again, or another caller is starting it; claims in `not` do not count. */
const refuseRestored = async (
  rpc: Rpc,
  { address, labels }: Stopped,
  not: readonly string[],
): Promise<void> => {
  for (const [label, value] of Object.entries(labels)) {
    if (!label.startsWith(CLAIM) || not.includes(label)) continue;
    if (value === STARTING)
      throw new DoritermError(
        "already_restored",
        `another caller is starting ${address} again, or never told how that went`,
        "read dt.terminals.list() in a moment: it may run already. If it does not, " +
          `dt.sessions.restore(["${address}"], { again: true }) starts it`,
      );
    const runs = `${address.slice(0, address.lastIndexOf("/") + 1)}${value}`;
    if (await isLive(rpc, runs))
      throw new DoritermError(
        "already_restored",
        `${address} already runs again as ${runs}`,
        `use ${runs}; dt.workspace.show puts it in a tab`,
      );
  }
};

const mayHaveRun = (error: unknown): boolean =>
  !(error instanceof DoritermError) || ["outcome_unknown", "timeout"].includes(error.kind);

/**
 * Runs `start`, which starts a stopped terminal's program and resolves its new address, once for all
 * callers. The stopped terminal is claimed first: hc applies label writes one at a time and answers
 * with every label, so of callers at once only the first sees its claim alone. `again` gives up the
 * claims that never told how their start went. A dry run only looks, and resolves null.
 */
export const startOnce = async (
  rpc: Rpc,
  stopped: Stopped,
  given: { readonly dryRun: boolean; readonly again: boolean },
  start: () => Promise<string>,
): Promise<string | null> => {
  const untold = Object.keys(stopped.labels).filter(
    (label) => given.again && label.startsWith(CLAIM) && stopped.labels[label] === STARTING,
  );
  await refuseRestored(rpc, stopped, untold);
  if (given.dryRun) return null;
  const own = `${CLAIM}${crypto.randomUUID()}`;
  const mark = (labels: Labels) =>
    rpc("terminal.label", { terminal: hcAddress(stopped.address), labels });
  // A mark beside the work: what became of the program says more than its failure. Written twice it
  // is the same mark, so one that failed is made once more.
  const tell = (told: Labels): Promise<unknown> =>
    mark(told)
      .catch(() => mark(told))
      .catch(() => undefined);
  const { labels } = parseTerminal(await mark({ [own]: STARTING }));
  // One that has come to name its terminal since the list was read counts again.
  const left = untold.filter((label) => labels[label] === STARTING);
  await refuseRestored(rpc, { ...stopped, labels }, [own, ...left]).catch(
    async (error: unknown) => {
      await tell({ [own]: "" });
      throw error;
    },
  );
  // Before the start: a caller given up that comes through after all writes its claim again.
  if (left.length > 0) await tell(Object.fromEntries(left.map((label) => [label, ""])));
  try {
    const address = await start();
    await tell({ [own]: address.slice(address.lastIndexOf("/") + 1) });
    return address;
  } catch (error) {
    // It may have started all the same: then the claim stays, and the program runs once.
    if (!mayHaveRun(error)) await tell({ [own]: "" });
    throw error;
  }
};
