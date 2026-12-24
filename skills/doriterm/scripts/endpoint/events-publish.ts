import { count, rawOf, text } from "../src/json.ts";
import type { LoggedTopic } from "../src/bunshin/wire.ts";
import type { Handlers } from "./handlers.ts";
import type { Store } from "./store.ts";

/** Where events go; what it does with one it cannot take is its own matter. */
export type Announced = {
  readonly append: (topic: LoggedTopic, payload: unknown) => unknown;
};

/**
 * bunshin publishes one job event when a durable request settles, `{ opId, machineId, outcome }`
 * with the journal's terminal state (hub-core mesh/durable-invoke-settlement.ts:32-37,
 * durable-invoke-lifecycle.ts:180: `completed` without an error, else `failed`, which a cut op is too:
 * its result carries `indeterminate`).
 */
export const jobPublisher =
  (store: Store, log: Announced, machineId: string) =>
  (rowId: string): void => {
    const row = store.op(rowId);
    if (row === undefined || row.state === "running") return;
    const outcome = row.state === "done" ? "completed" : "failed";
    log.append("job", { opId: row.opId, machineId, outcome });
  };

/**
 * mesh.message publishes one message event once the inbox accepted it, with the payload of
 * bunshin's hub-core mesh/message-events.ts:19-29. hc carries no requester session, so it is the
 * empty string bunshin uses when the provenance has none.
 */
export const withMessageEvents = (
  handlers: Handlers,
  log: Announced,
  machineId: string,
): Handlers => {
  const deliver = handlers.get("mesh.message");
  if (deliver === undefined) return handlers;
  return new Map([
    ...handlers,
    [
      "mesh.message",
      async (args: unknown): Promise<unknown> => {
        const result = await deliver(args);
        const seq = count(rawOf(result), "seq");
        const topic = text(rawOf(args), "topic");
        if (seq !== undefined && Number.isSafeInteger(seq) && topic !== undefined) {
          log.append("message", { machineId, topic, seq, requesterSession: "" });
        }
        return result;
      },
    ],
  ]);
};
