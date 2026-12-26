import { terminalBlock } from "@doriface/protocol/layout";
import type { LayoutTab } from "./layout-model.ts";

/** A document tab whose layout and visible panes refer to the same terminals. */
export function terminalTab(key: string, addresses: readonly string[], transient = false): LayoutTab {
  const panes = addresses.map((address, index) => ({ id: `p${index}`, address, mod: null, props: null }));
  return {
    key,
    id: key,
    space: "s",
    spaceKey: "s",
    machine: null,
    name: "",
    root: { id: "root", type: "row", children: panes.map(({ id, address }) => terminalBlock(id, address)) },
    pinned: false,
    panes,
    readOnly: null,
    transient,
  };
}
