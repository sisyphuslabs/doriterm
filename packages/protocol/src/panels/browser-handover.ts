import { isJsonObject, type JsonObject } from "../json.ts";
import type { UiDoc } from "./ui-doc.ts";

/**
 * A browser pane an agent gave to the person (#5510), with what they should do there. Its hold is
 * `{ kind: "human", handover: { id, by, reason, at } }`, which carries no grant; `cut` names the app that closed every
 * agent's connection to the page before it asked the person, and `returned` is when they gave it back.
 */
export type PageHandover = { readonly id: string; readonly by: string; readonly reason: string };

/** An agent is named to the person by its terminal's address or its process, never by a name it chose for itself. */
const SIGNER = /^(?:t[1-9][0-9bcdfghjkmnpqrstvwxyz]*|pid-[1-9][0-9]*)$/;

const REASON_LENGTH = 200;
// The line the person acts on, as any program may have written it: one line, nothing hidden in it or turning it around.
const UNFIT = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu;

const line = (text: string): string => text.replaceAll(UNFIT, " ").trim().slice(0, REASON_LENGTH);

/** The hand-over a hold carries while the person has the page; null for none, one given back or one nobody signed. */
export function readHandover(value: JsonObject | null): PageHandover | null {
  if (value === null || value["returned"] !== undefined) return null;
  const { id, by, reason } = value;
  if (typeof id !== "string" || id === "" || typeof by !== "string" || typeof reason !== "string") return null;
  if (!SIGNER.test(by)) return null;
  return { id, by, reason: line(reason) };
}

/**
 * The hand-over in the hold at `address` while a person may be asked for it: null for none, for one `readHandover` cannot
 * read, and for a hold that is an agent's.
 */
export function handoverIn(doc: UiDoc, address: string): JsonObject | null {
  const holds = doc.raw["holds"];
  const hold = isJsonObject(holds) ? holds[address] : undefined;
  if (!isJsonObject(hold) || hold["kind"] !== "human") return null;
  const handover = hold["handover"];
  return isJsonObject(handover) && readHandover(handover) !== null ? handover : null;
}

function edited(
  doc: UiDoc,
  address: string,
  id: string,
  next: (handover: JsonObject) => JsonObject,
): JsonObject | null {
  const holds = doc.raw["holds"];
  const handover = handoverIn(doc, address);
  if (!isJsonObject(holds) || handover === null || handover["id"] !== id) return null;
  return { ...doc.raw, holds: { ...holds, [address]: next(handover) } };
}

/** The document saying that `app` closed the page to every agent; null when that hand-over is no longer there. */
export const withCut = (doc: UiDoc, address: string, id: string, app: string): JsonObject | null =>
  edited(doc, address, id, (handover) => ({ kind: "human", handover: { ...handover, cut: app } }));

/** The document with the page kept for the agent that gave it, which connects anew; null as for `withCut`. */
export const withReturn = (doc: UiDoc, address: string, id: string, at: number): JsonObject | null =>
  edited(doc, address, id, (handover) => ({
    kind: "agent",
    terminal: handover["by"] ?? "",
    at,
    handover: { ...handover, returned: at },
  }));
