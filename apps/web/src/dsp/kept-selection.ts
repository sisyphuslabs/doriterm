/** A place in a row's text that both of its forms have: the letters before it, and the spaces up to the nearest ones. */
interface Place {
  readonly row: string;
  readonly letters: number;
  readonly before: number;
  readonly after: number;
  /** It stands at the edge of a block and not in its text, as after a triple click: a copy ends with a line break then. */
  readonly edge: "start" | "end" | null;
}

const BLOCKS = "p, li, pre, td, th, h1, h2, h3, h4, h5, h6, [data-selectable]";

const lettersIn = (text: string): number => text.replace(/\s/g, "").length;

const textsOf = (row: Element): TreeWalker =>
  document.createTreeWalker(row, NodeFilter.SHOW_TEXT, (node) =>
    node.parentElement?.closest("[data-selectable]") === null ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  );

const blockOf = (text: Node): Element | null => text.parentElement?.closest(BLOCKS) ?? null;

const rowOf = (within: Element, key: string): Element | null =>
  within.querySelector(`[data-row-key="${CSS.escape(key)}"]`);

function placeOf(node: Node | null, offset: number, within: Element): Place | null {
  const from = node instanceof Element ? node : node?.parentElement;
  const row = from?.closest<HTMLElement>("[data-row-key]");
  if (node === null || row === null || row === undefined || !within.contains(row)) return null;
  const upTo = document.createRange();
  upTo.setStart(row, 0);
  upTo.setEnd(node, offset);
  let letters = 0;
  const walk = textsOf(row);
  for (let text = walk.nextNode(); text !== null; text = walk.nextNode()) {
    const value = text.nodeValue ?? "";
    if (text === node) {
      const [head, tail] = [value.slice(0, offset), value.slice(offset)];
      return {
        row: row.dataset["rowKey"] ?? "",
        letters: letters + lettersIn(head),
        before: head.length - head.trimEnd().length,
        after: tail.length - tail.trimStart().length,
        edge: null,
      };
    }
    if (upTo.comparePoint(text, 0) > 0) break;
    letters += lettersIn(value);
  }
  return { row: row.dataset["rowKey"] ?? "", letters, before: 0, after: 0, edge: offset === 0 ? "start" : "end" };
}

/** The place in the row as it is now; `end`: right after its last letter, not right before the next one. */
function pointAt(place: Place, end: boolean, within: Element): readonly [Node, number] | null {
  const row = rowOf(within, place.row);
  if (row === null) return null;
  let seen = 0;
  const walk = textsOf(row);
  for (let text = walk.nextNode(); text !== null; text = walk.nextNode()) {
    const value = text.nodeValue ?? "";
    for (let at = 0; at < value.length; at += 1) {
      if (/\s/.test(value[at] ?? "")) continue;
      if (seen === place.letters && place.edge === "start") return [blockOf(text) ?? text, 0];
      if (!end && seen === place.letters && place.edge === null) return [text, Math.max(0, at - place.after)];
      seen += 1;
      if (seen !== place.letters || (!end && place.edge === null) || place.edge === "start") continue;
      const block = place.edge === "end" ? blockOf(text) : null;
      return block === null ? [text, Math.min(value.length, at + 1 + place.before)] : [block, block.childNodes.length];
    }
  }
  return null;
}

/**
 * Remembers what is selected, a match of the browser's find included, and gives back how to put it on the same letters
 * once these rows have changed their form. It leaves the selection alone when neither end stands in one of them.
 */
export function keptSelection(within: Element, changing: (row: string) => boolean): () => void {
  const selection = window.getSelection();
  if (selection === null || selection.isCollapsed) return () => undefined;
  const anchor = placeOf(selection.anchorNode, selection.anchorOffset, within);
  const focus = placeOf(selection.focusNode, selection.focusOffset, within);
  if (anchor === null || focus === null || !(changing(anchor.row) || changing(focus.row))) return () => undefined;
  const range = selection.getRangeAt(0);
  const forward = range.startContainer === selection.anchorNode && range.startOffset === selection.anchorOffset;
  return () => {
    const [from, to] = [pointAt(anchor, !forward, within), pointAt(focus, forward, within)];
    if (from !== null && to !== null) selection.setBaseAndExtent(from[0], from[1], to[0], to[1]);
  };
}
