// Who has a browser pane of the Doriterm desktop app: its entry under `holds` in the `doriterm.ui` document of the
// pane's machine. An agent that drives it, or asked to, is there as `kind: "agent"` (browser-pane.ts); a person an
// agent gave the page to as `kind: "human"` with a `handover` (browser-handover.ts).
import { APP_DOC, readDoc, viewOf } from "./doc.ts";
import { DoritermError } from "./errors.ts";
import type { DisposableEventStream } from "./events.ts";
import { rawOf, isRaw, text, type Raw } from "./json.ts";
import { BROWSER_MOD } from "./pane-kinds.ts";
import { asNode, blocksOf } from "./pane-tree.ts";
import { LOCAL, type Rpc } from "./rpc.ts";
import { realSchedule } from "./schedule.ts";
import { editUiDoc, holdAt, readUiDoc, UI_DOC } from "./ui-doc.ts";
import { idOf } from "./vendor/doriterm-layout/layout/node.ts";

export type PaneDeps = {
  readonly rpc: Rpc;
  readonly caller: string | undefined;
  /** The client's own subscriptions: `dt.close()` ends them. */
  readonly events: () => DisposableEventStream;
};

export type PaneParts = {
  readonly on: string;
  readonly tab: string;
  readonly pane: string;
  readonly key: string;
};

/** How this agent signs its holds: its terminal, or its process outside one. */
export const signerOf = (deps: Pick<PaneDeps, "caller">): string =>
  deps.caller ?? `pid-${process.pid}`;

/** `"<machine>/<tab>/<pane>"`, with the key its hold has in that machine's document (`holdAt`). */
export const partsOf = (address: string): PaneParts => {
  const { machine, key } = holdAt(address);
  const [, tab = "", pane = ""] = address.split("/");
  return { on: machine, tab, pane, key };
};

export const addressOf = ({ on, tab, pane }: PaneParts): string => `${on}/${tab}/${pane}`;

export const isBrowserPane = async (rpc: Rpc, parts: PaneParts): Promise<boolean> => {
  const tab = viewOf((await readDoc(rpc, parts.on)).value)
    .flatMap((space) => space.tabs)
    .find((each) => each.id === parts.tab);
  const root = asNode(tab?.raw["root"]);
  const block =
    root === undefined ? undefined : blocksOf(root).find((each) => idOf(each) === parts.pane);
  return text(rawOf(block?.["content"]), "mod") === BROWSER_MOD;
};

export const checkBrowserPane = async (rpc: Rpc, parts: PaneParts): Promise<void> => {
  if (await isBrowserPane(rpc, parts)) return;
  throw new DoritermError(
    "missing",
    `${addressOf(parts)} is not a browser pane in ${parts.on}'s ${APP_DOC} layout`,
    "open the page in a browser pane first, then pass its address",
  );
};

/** Edits this pane's hold; undefined from `edit` removes it, null writes nothing. Resolves whether it wrote. */
export const editHold = (
  rpc: Rpc,
  parts: PaneParts,
  edit: (hold: Raw | undefined) => Raw | undefined | null,
): Promise<boolean> =>
  editUiDoc(rpc, parts.on, (ui) => {
    const holds = rawOf(ui["holds"]);
    const before = holds[parts.key];
    const after = edit(isRaw(before) ? before : undefined);
    if (after === null) return null;
    const others = Object.fromEntries(Object.entries(holds).filter(([key]) => key !== parts.key));
    return { ...ui, holds: after === undefined ? others : { ...others, [parts.key]: after } };
  });

export const holdOf = async (rpc: Rpc, parts: PaneParts): Promise<Raw | undefined> => {
  const hold = rawOf((await readUiDoc(rpc, parts.on)).value["holds"])[parts.key];
  return isRaw(hold) ? hold : undefined;
};

/**
 * Asks `look` now and after each change of the pane's machine's layout or `doriterm.ui`, until it answers. Undefined
 * once `ms` are over. The subscription is open before the first look, so no change is missed in between.
 */
export const watchPane = async <T>(
  deps: PaneDeps,
  parts: PaneParts,
  look: { readonly ms: number; readonly at: () => Promise<T | undefined> },
): Promise<T | undefined> => {
  let late = false;
  const stream = deps.events();
  const cancel = realSchedule(look.ms, () => {
    late = true;
    void stream[Symbol.asyncDispose]();
  });
  const changed = async (): Promise<void> => {
    for (;;) {
      const { value, done } = await stream.next();
      if (done === true) {
        throw new DoritermError(
          "hc_stream_lost",
          "the core ended the event stream",
          "make the same call again: it reads the state anew",
        );
      }
      // After a gap the change may be in the document already.
      if (value.kind === "snapshot") return;
      const event = value.kind === "event" ? value.value : {};
      const name = rawOf(event["data"])["name"];
      const here = (event["machine"] ?? LOCAL) === parts.on;
      if (event["type"] === "doc" && here && (name === UI_DOC || name === APP_DOC)) return;
    }
  };
  try {
    await stream.next();
    for (;;) {
      const found = await look.at();
      if (found !== undefined) return found;
      await changed();
    }
  } catch (error) {
    if (!late) throw error;
    return undefined;
  } finally {
    cancel();
    await stream[Symbol.asyncDispose]();
  }
};
