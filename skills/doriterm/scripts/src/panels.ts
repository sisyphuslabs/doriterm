// Who drives a panel: `holds` in the `doriterm.ui` document, by pane address
// (`<machine>/<tab>/<pane>`), `{ kind: "agent", terminal }` or `{ kind: "human" }`. An agent holds
// a pane while it drives it (dt.browser refuses another agent's stream then); a person takes it
// back by releasing it.
import { readDoc, viewOf } from "./doc.ts";
import { refuseWithPerson } from "./handed-pages.ts";
import { checkOptions } from "./dialect/refusals.ts";
import { DoritermError, fail } from "./errors.ts";
import { asNode, blocksOf } from "./pane-tree.ts";
import { idOf } from "./vendor/doriterm-layout/layout/node.ts";
import { rawOf, text, type Raw } from "./json.ts";
import { LOCAL, type Rpc } from "./rpc.ts";
import { editUiDoc, holdAt, paneOfHold, readUiDoc } from "./ui-doc.ts";

export type Holder =
  | { readonly kind: "agent"; readonly terminal: string }
  | { readonly kind: "human"; readonly device?: string };
export type Hold = { readonly pane: string } & Holder;

const machineOf = (pane: string): string => holdAt(pane).machine;

const holderOf = (value: unknown): Holder | null => {
  const raw = rawOf(value);
  const terminal = text(raw, "terminal");
  if (raw["kind"] === "agent" && terminal !== undefined) return { kind: "agent", terminal };
  if (raw["kind"] !== "human") return null;
  const device = text(raw, "device");
  return device === undefined ? { kind: "human" } : { kind: "human", device };
};

const withHolds = (ui: Raw, holds: Raw): Raw => ({ ...ui, holds });

/** A request that every device showing this window move to `pane` (doriterm.ui `focus`). */
export type FocusRequest = { readonly pane: string; readonly at: number; readonly by?: Holder };

const paneExists = async (rpc: Rpc, pane: string): Promise<void> => {
  const [machine = "", tab = "", id = ""] = pane.split("/");
  const tabs = viewOf((await readDoc(rpc, machine)).value).flatMap((space) => space.tabs);
  const found = tabs.find((each) => each.id === tab);
  if (
    found === undefined ||
    !blocksOf(asNode(found.raw["root"]) ?? {}).some((block) => idOf(block) === id)
  ) {
    throw new DoritermError(
      "missing",
      `no pane ${pane}`,
      "dt.viewer.list() or dt.workspace.spaces() name the panes",
    );
  }
};

/** `dt.panels`: hold a pane while an agent drives it, release it, and list who holds what. */
export const panelsApi = (
  rpc: Rpc,
  caller: string | undefined,
  clock: () => number = Date.now,
) => ({
  /**
   * `dt.workspace.focus`: every device showing this window moves to `pane`, except one whose person
   * typed or clicked a moment ago, which offers "Go" instead. Returns the request as written.
   */
  focus: async (pane: string): Promise<FocusRequest> => {
    const machine = machineOf(pane);
    await paneExists(rpc, pane);
    const request: FocusRequest = {
      pane,
      at: clock(),
      ...(caller === undefined ? {} : { by: { kind: "agent", terminal: caller } }),
    };
    await editUiDoc(rpc, machine, (ui) => ({ ...ui, focus: request }));
    return request;
  },
  holds: async (at: { readonly on?: string } = {}): Promise<readonly Hold[]> => {
    checkOptions(fail, "panels.holds", at, ["on"]);
    const on = at.on ?? LOCAL;
    const ui = await readUiDoc(rpc, on);
    return Object.entries(rawOf(ui.value["holds"])).flatMap(([key, value]) => {
      const holder = holderOf(value);
      return holder === null ? [] : [{ pane: paneOfHold(on, key), ...holder }];
    });
  },
  /** This agent (its terminal, HC_TERMINAL_ID) holds `pane`; refused while another agent holds it. */
  hold: async (pane: string): Promise<{ readonly written: boolean }> => {
    if (caller === undefined) {
      throw new DoritermError(
        "usage",
        "no terminal to hold the pane as",
        "run inside an hc terminal",
      );
    }
    const { machine, key } = holdAt(pane);
    const written = await editUiDoc(rpc, machine, (ui) => {
      const holds = rawOf(ui["holds"]);
      refuseWithPerson(pane, rawOf(holds[key]));
      const now = holderOf(holds[key]);
      if (now?.kind === "agent" && now.terminal === caller) return null;
      if (now?.kind === "agent") {
        throw new DoritermError(
          "held",
          `${pane} is driven by ${now.terminal}`,
          "wait for its release, or ask that agent",
          "wrong_state",
        );
      }
      return withHolds(ui, { ...holds, [key]: { kind: "agent", terminal: caller } });
    });
    return { written };
  },
  /** Nobody holds `pane` any more: the person takes it back, or an agent lets it go. */
  release: async (pane: string): Promise<{ readonly written: boolean }> => {
    const { machine, key } = holdAt(pane);
    const written = await editUiDoc(rpc, machine, (ui) => {
      const holds = rawOf(ui["holds"]);
      if (holds[key] === undefined) return null;
      refuseWithPerson(pane, rawOf(holds[key]));
      return withHolds(
        ui,
        Object.fromEntries(Object.entries(holds).filter(([name]) => name !== key)),
      );
    });
    return { written };
  },
});
