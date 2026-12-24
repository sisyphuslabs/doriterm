import { coreError } from "../../src/errors.ts";
import { rawOf, text, type Raw } from "../../src/json.ts";
import type { Rpc } from "../../src/rpc.ts";
import { asStored, terminalRow } from "./hc-shapes.ts";

/** hc's documents by name, written only at the version read; `race` lands one write before the next set. */
export const docsCore = (layout: Raw, terminals: readonly string[] = []) => {
  const docs = new Map<string, { version: number; value: unknown }>([
    ["herdr-app", { version: 1, value: layout }],
  ]);
  let race: ((value: Raw) => Raw) | undefined;
  const rpc: Rpc = async (method, params = {}) => {
    const name = text(params, "name") ?? "";
    const doc = docs.get(name) ?? { version: 0, value: null };
    if (method === "doc.get") return doc;
    if (method === "terminal.list")
      return { terminals: terminals.map((address) => terminalRow(address, { name: address })) };
    if (method !== "doc.set") throw coreError("unknown_method", method);
    if (race !== undefined) {
      docs.set(name, { version: doc.version + 1, value: race(rawOf(doc.value)) });
      race = undefined;
      throw coreError("conflict", "the document changed");
    }
    if (params["version"] !== doc.version) throw coreError("conflict", "stale version");
    docs.set(name, { version: doc.version + 1, value: asStored(params["value"]) });
    return { version: doc.version + 1 };
  };
  return {
    rpc,
    ui: () => rawOf(docs.get("doriterm.ui")?.value),
    raceWith: (edit: (value: Raw) => Raw) => {
      race = edit;
    },
  };
};
