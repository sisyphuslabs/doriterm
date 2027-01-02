import type { DspNode } from "../document.ts";
import { nonEmpty, num, object, str } from "../props.ts";

export type MessageVariant = "auto" | "bubble" | "flat";

export type MessageSide = "start" | "end";

export function messageVariant(value: unknown): MessageVariant {
  return value === "bubble" || value === "flat" ? value : "auto";
}

export function messageSide(value: unknown): MessageSide {
  return value === "end" ? "end" : "start";
}

export interface MessageReaction {
  readonly text: string;
  readonly count: number;
  readonly on: boolean;
}

export interface MessageAction {
  readonly act: string;
  readonly icon: string;
  readonly title: string;
}

export function parseReactions(value: unknown): readonly MessageReaction[] {
  if (!Array.isArray(value)) return [];
  const reactions: MessageReaction[] = [];
  for (const raw of value) {
    const record = object(raw);
    if (record === undefined) continue;
    const text = nonEmpty(record["text"]);
    if (text === undefined) continue;
    const rawCount = num(record["count"]);
    reactions.push({
      text,
      count: rawCount === undefined ? 0 : Math.max(0, Math.trunc(rawCount)),
      on: record["on"] === true,
    });
  }
  return reactions;
}

export function reactionCount(reaction: MessageReaction, on: boolean): number {
  if (on === reaction.on) return reaction.count;
  return Math.max(0, reaction.count + (on ? 1 : -1));
}

export function actionIcon(act: string): string {
  switch (act.split("=")[0] ?? act) {
    case "copy":
      return "copy";
    case "retry":
    case "regenerate":
    case "refresh":
      return "refresh";
    case "edit":
      return "edit";
    case "share":
      return "share";
    case "rewind":
      return "rewind";
    default:
      return "more";
  }
}

export function actionParts(act: string): { readonly act: string; readonly value: string | undefined } {
  const at = act.indexOf("=");
  return at < 0 ? { act, value: undefined } : { act: act.slice(0, at), value: act.slice(at + 1) };
}

export function parseActions(value: unknown): readonly MessageAction[] {
  if (!Array.isArray(value)) return [];
  const actions: MessageAction[] = [];
  for (const raw of value) {
    const record = object(raw);
    if (record === undefined) continue;
    const act = nonEmpty(record["act"]);
    if (act === undefined) continue;
    const icon = nonEmpty(record["icon"]);
    const title = nonEmpty(record["title"]);
    actions.push({
      act,
      icon: icon ?? actionIcon(act),
      title: title ?? `${act.slice(0, 1).toUpperCase()}${act.slice(1)}`,
    });
  }
  return actions;
}

export function nodeCopyText(node: DspNode): string {
  return str(node.p["text"]) ?? node.c.map(nodeCopyText).join("\n");
}

export function messageCopyText(children: readonly DspNode[]): string {
  return children.map(nodeCopyText).join("\n");
}
