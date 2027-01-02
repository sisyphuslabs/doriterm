import type { DspNode } from "../document.ts";
import { str } from "../props.ts";

type TurnSection =
  { readonly kind: "message"; readonly node: DspNode } | { readonly kind: "aside"; readonly nodes: readonly DspNode[] };

/**
 * A turn's own messages (the user's prompt, each of the assistant's replies, an ask-user question card) always
 * render in place; a run of tool calls between them groups into one aside, folded once the turn is no longer live.
 * Thoughts never reach here as their own turn child: they sit inside a reply's own children, not beside it.
 */
export function groupTurnChildren(children: readonly DspNode[]): readonly TurnSection[] {
  const sections: TurnSection[] = [];
  let aside: DspNode[] = [];
  const flushAside = (): void => {
    if (aside.length > 0) sections.push({ kind: "aside", nodes: aside });
    aside = [];
  };
  for (const child of children) {
    if (child.k === "tool") aside.push(child);
    else {
      flushAside();
      sections.push({ kind: "message", node: child });
    }
  }
  flushAside();
  return sections;
}

function isThought(node: DspNode | undefined): boolean {
  return node?.k === "col" && node.p["chatPart"] === "thought";
}

/** A reply's children that draw something: a message that only thought or called tools still carries an empty `md`. */
export function replyParts(reply: DspNode): readonly DspNode[] {
  return reply.c.filter((child) => child.k !== "md" || (str(child.p["text"]) ?? "").trim() !== "");
}

function isReply(node: DspNode): boolean {
  return node.k === "col" && node.p["chatPart"] === "reply";
}

type SpacedSection = { readonly section: TurnSection; readonly tight: boolean };

/**
 * A turn's sections that draw something. `tight` marks one whose first row is a tool-call or thought line directly
 * below another such line: those read as consecutive lines of text, while everything else keeps the paragraph gap.
 */
export function spaceTurnSections(sections: readonly TurnSection[]): readonly SpacedSection[] {
  const spaced: SpacedSection[] = [];
  let afterStep = false;
  for (const section of sections) {
    const reply = section.kind === "message" && isReply(section.node) ? replyParts(section.node) : undefined;
    if (reply?.length === 0) continue;
    const aside = section.kind === "aside";
    spaced.push({ section, tight: afterStep && (aside || isThought(reply?.[0])) });
    afterStep = aside || isThought(reply?.at(-1));
  }
  return spaced;
}
