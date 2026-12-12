import { count, isRaw, list, type Raw } from "../json.ts";
import type { EndpointReply, LoggedEvent } from "./wire.ts";

const loggedOf = (value: unknown): LoggedEvent | undefined => {
  if (!isRaw(value)) return undefined;
  const seq = count(value, "seq");
  const at = count(value, "at");
  const topic = value["topic"];
  if (seq === undefined || !Number.isSafeInteger(seq) || at === undefined) return undefined;
  if (topic !== "job" && topic !== "message") return undefined;
  if (!Object.hasOwn(value, "payload")) return undefined;
  return { seq, topic, at, payload: value["payload"] };
};

/** An `events.read` reply, or undefined when any field is not what the wire says. */
export const eventsReadReplyOf = (value: Raw): EndpointReply | undefined => {
  const head = count(value, "head");
  const gap = value["gap"];
  if (head === undefined || typeof gap !== "boolean" || !Array.isArray(value["events"])) {
    return undefined;
  }
  const events = list(value, "events").map(loggedOf);
  const parsed = events.filter((event): event is LoggedEvent => event !== undefined);
  if (parsed.length !== events.length) return undefined;
  return { ok: true, kind: "events.read", head, gap, events: parsed };
};
