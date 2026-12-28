// The browser pages the person has, as the holds of a window's `doriterm.ui` say (browser-handover.ts writes them), and
// what an agent is refused meanwhile.
import { readDoc, viewOf } from "./doc.ts";
import { DoritermError } from "./errors.ts";
import { count, isRaw, rawOf, sameJson, text, type Raw } from "./json.ts";
import { BROWSER_MOD } from "./pane-kinds.ts";
import { asNode, blocksOf } from "./pane-tree.ts";
import type { Rpc } from "./rpc.ts";
import { paneOfHold, readUiDoc } from "./ui-doc.ts";
import { idOf } from "./vendor/doriterm-layout/layout/node.ts";

type Handover = {
  readonly id: string;
  readonly by: string;
  readonly reason: string;
  readonly cut: boolean;
  readonly returned: boolean;
};

export const handoverOf = (hold: Raw | undefined): Handover | undefined => {
  const raw = hold?.["handover"];
  if (!isRaw(raw)) return undefined;
  const [id, by] = [text(raw, "id"), text(raw, "by")];
  if (id === undefined || by === undefined) return undefined;
  return {
    id,
    by,
    reason: text(raw, "reason") ?? "",
    cut: raw["cut"] !== undefined,
    returned: count(raw, "returned") !== undefined,
  };
};

const withPerson = (address: string, { reason }: Handover): DoritermError =>
  new DoritermError(
    "with_person",
    `${address} is with the person: ${reason}`,
    "nothing was done; dt.browser.waitForReturn(pane) says when they gave it back, then make the call again",
    "wrong_state",
  );

/** Refuses while the person has the page: no agent acts on it, reads it or takes it. */
export const refuseWithPerson = (address: string, hold: Raw | undefined): void => {
  const handover = handoverOf(hold);
  if (handover !== undefined && !handover.returned) throw withPerson(address, handover);
};

type Handed = { readonly key: string; readonly handover: Handover };

/**
 * The pages of `on`'s window that the person has. The hold of a pane that is gone does not count: whether the person gave
 * that page back only the app knows, and it answers whoever asks for a pane.
 */
export const handedPages = async (rpc: Rpc, on: string): Promise<readonly Handed[]> => {
  const held = await handedHolds(rpc, on);
  if (held.length === 0) return [];
  const panes = browserBlocks(rawOf((await readDoc(rpc, on)).value));
  return held.filter(({ key }) => panes.has(key));
};

const handedHolds = async (rpc: Rpc, on: string): Promise<readonly Handed[]> =>
  Object.entries(rawOf((await readUiDoc(rpc, on)).value["holds"])).flatMap(([key, hold]) => {
    const handover = handoverOf(isRaw(hold) ? hold : undefined);
    return handover === undefined || handover.returned ? [] : [{ key, handover }];
  });

/**
 * Why no pane of `on`'s window is open to an agent now: every browser pane shares one session, so while the person
 * signs in on one page the app closes them all. Undefined when nothing stands in the way.
 */
export const closedToAgents = async (rpc: Rpc, on: string): Promise<DoritermError | undefined> => {
  const [first] = await handedPages(rpc, on);
  return first === undefined ? undefined : withPerson(paneOfHold(on, first.key), first.handover);
};

const browserBlocks = (doc: Raw): ReadonlyMap<string, Raw> =>
  new Map(
    viewOf(doc)
      .flatMap((space) => space.tabs)
      .flatMap((tab) => {
        const root = asNode(tab.raw["root"]);
        const blocks = root === undefined ? [] : blocksOf(root);
        return blocks.map((block): [string, Raw] => [`local/${tab.id}/${idOf(block)}`, block]);
      })
      .filter(([, block]) => text(rawOf(block["content"]), "mod") === BROWSER_MOD),
  );

/**
 * Refuses a window change that closes, moves or alters a page the person has. No words given with the call allow it:
 * they come from the agent, and closing the page is the person's to do in the window.
 */
export const checkHandedPanes = async (
  rpc: Rpc,
  on: string,
  docs: { readonly before: Raw; readonly after: Raw },
): Promise<void> => {
  const after = browserBlocks(docs.after);
  const changed = [...browserBlocks(docs.before)].filter(
    ([key, block]) => !sameJson(after.get(key) ?? null, block),
  );
  if (changed.length === 0) return;
  for (const { key, handover } of await handedHolds(rpc, on)) {
    if (changed.some(([each]) => each === key)) throw withPerson(paneOfHold(on, key), handover);
  }
};
