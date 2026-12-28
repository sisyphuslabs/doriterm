// The `doriterm.ui` document beside `herdr-app` (doriterm packages/protocol/src/panels/ui-doc.ts):
// per-space inspector state and pane holds. hc stores it as opaque JSON; writes are
// compare-and-set at the version read, and every field this SDK does not touch goes back as read.
import { untilWritten } from "./doc-write.ts";
import { DoritermError, REPORT_HC } from "./errors.ts";
import { count, rawOf, type Raw } from "./json.ts";
import { onOf, type Rpc } from "./rpc.ts";

export const UI_DOC = "doriterm.ui";
const LOCAL_KEY = "local";

export type UiDoc = { readonly version: number; readonly value: Raw };

export const readUiDoc = async (rpc: Rpc, machine: string): Promise<UiDoc> => {
  const reply = rawOf(await rpc("doc.get", { name: UI_DOC, ...onOf(machine) }));
  const version = count(reply, "version");
  if (version === undefined) {
    throw new DoritermError("bad_reply", `doc.get ${UI_DOC} returned no version`, REPORT_HC);
  }
  return { version, value: rawOf(reply["value"]) };
};

/**
 * Writes `edit` of the document as read; on a conflict reads it again and makes the edit anew.
 * `edit` returns null when nothing changes, and then nothing is written. Resolves whether it wrote.
 */
export const editUiDoc = async (
  rpc: Rpc,
  machine: string,
  edit: (value: Raw) => Raw | null | Promise<Raw | null>,
): Promise<boolean> =>
  untilWritten(async () => {
    const doc = await readUiDoc(rpc, machine);
    const next = await edit(doc.value);
    if (next === null) return false;
    await rpc("doc.set", { name: UI_DOC, version: doc.version, value: next, ...onOf(machine) });
    return true;
  });

/**
 * Where the hold on pane `"<machine>/<tab>/<pane>"` lives: in that machine's document, keyed
 * `local/<tab>/<pane>`, the address the Doriterm app reads it by on the machine that owns the tab.
 */
export const holdAt = (pane: string): { readonly machine: string; readonly key: string } => {
  const [machine = "", tab = "", id = "", ...rest] = pane.split("/");
  if (machine === "" || tab === "" || id === "" || rest.length > 0) {
    throw new DoritermError(
      "bad_address",
      `${pane} is not a pane address`,
      'write it as "<machine>/<tab>/<pane>"',
      "usage",
    );
  }
  return { machine, key: `${LOCAL_KEY}/${tab}/${id}` };
};

/** The pane address a hold key of `machine`'s document names, as callers write it. */
export const paneOfHold = (machine: string, key: string): string =>
  key.startsWith(`${LOCAL_KEY}/`) ? `${machine}/${key.slice(LOCAL_KEY.length + 1)}` : key;
