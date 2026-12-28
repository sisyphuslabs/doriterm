// An agent, the window and the person for the tests of a page that is handed over (browser-handover.ts).
import { browserPaneApi, type Omowright } from "../../src/browser-pane.ts";
import { isRaw, rawOf, type Raw } from "../../src/json.ts";
import { fakeCore } from "./fake-window.ts";

export const PANE = "local/tb1/p1";
export const REASON = "Sign in to the registry";

/** The app: it answers a grant with its endpoint, and a hand-over with `cut` when it is there to show it. */
export const app = (port: () => number, shows = true) => {
  const keys: string[] = [];
  const answer = (holds: Raw): Raw | null => {
    const [pane, asks] =
      Object.entries(holds).find(([, each]) => typeof rawOf(each)["key"] === "string") ?? [];
    if (pane !== undefined && isRaw(asks) && asks["endpoint"] === undefined) {
      keys.push(String(asks["key"]));
      return { ...holds, [pane]: { ...asks, endpoint: { port: port(), app: "a1" } } };
    }
    const hold = rawOf(holds[PANE]);
    const handover = hold["handover"];
    if (!shows || !isRaw(handover) || handover["cut"] !== undefined) return null;
    if (handover["returned"] !== undefined) return null;
    return { ...holds, [PANE]: { ...hold, handover: { ...handover, cut: "a1" } } };
  };
  return { answer, key: () => keys.at(-1) };
};

export const row = (id: string, pane: string): Raw => ({
  id,
  type: "row",
  children: [
    { id: pane, type: "block", content: { mod: "doriterm.browser", props: { url: "http://x/" } } },
  ],
});

/** What Give back writes. */
export const giveBack = (core: ReturnType<typeof fakeCore>): void => {
  const handover = rawOf(rawOf(rawOf(core.ui()["holds"])[PANE])["handover"]);
  core.setHolds({
    [PANE]: { kind: "agent", terminal: handover["by"], handover: { ...handover, returned: 2 } },
  });
};

/** The window while t9 drives the page. */
const DRIVEN = { [PANE]: { kind: "agent", terminal: "t9" } };

export const setup = (shows = true) => {
  const window = app(() => 1, shows);
  const core = fakeCore(window.answer, DRIVEN);
  const as = (caller: string) => browserPaneApi({ rpc: core.rpc, caller, events: core.events });
  return { core, as };
};

export const never: Omowright = {
  connectDoriterm: () => Promise.reject(new Error("a handed-over page was connected to")),
};
