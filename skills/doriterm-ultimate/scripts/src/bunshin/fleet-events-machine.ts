import type { EndpointTransport } from "./endpoint-transport.ts";
import { HubTransportError } from "./errors.ts";
import { isNoBun } from "./executor.ts";
import type { Schedule } from "./fanout.ts";
import type { FleetEventDraft } from "./fleet-events-sink.ts";
import { WIRE_VERSION, type EndpointReply, type LoggedTopic } from "./wire.ts";

/** A long poll asks the machine to hold this long; hc's exec cap leaves room for it. */
export const EVENTS_POLL_MS = 25_000;
const PAGE = 256;
const FIRST_RETRY_MS = 1_000;
const LAST_RETRY_MS = 30_000;

export type MachineFeedOptions = {
  readonly machineId: string;
  readonly transport: EndpointTransport;
  readonly topics: ReadonlySet<LoggedTopic>;
  readonly schedule: Schedule;
  /** Where the feed starts: after this seq, or at the machine's head when undefined. */
  readonly cursor: number | undefined;
  readonly push: (event: FleetEventDraft) => void;
  /** Each seq the feed has read up to, so a later feed on the machine resumes there. */
  readonly onCursor: (seq: number) => void;
  /** The machine has no executor: the feed ends, and the reason is handed here. */
  readonly onNoExecutor: (error: unknown) => void;
  /** The first failure of a run of failures; the feed retries with a growing delay. */
  readonly report: (error: unknown) => void;
  readonly pollMs?: number;
};

type Read = Extract<EndpointReply, { readonly kind: "events.read" }>;

/**
 * One machine's job and message events, read from its executor's log with a long poll. A gap the
 * log reports (the cursor fell out of what it keeps) marks the next event handed on.
 */
export const machineFeed = (options: MachineFeedOptions) => {
  const { machineId, transport, schedule } = options;
  let open = true;
  let cursor = options.cursor;
  let gap = false;
  let cancel = (): void => undefined;
  const controller = new AbortController();

  const read = async (afterSeq: number | undefined): Promise<Read> => {
    const reply = await transport(
      {
        kind: "events.read",
        wire: WIRE_VERSION,
        ...(afterSeq === undefined ? {} : { afterSeq }),
        limit: PAGE,
        waitMs: afterSeq === undefined ? 0 : (options.pollMs ?? EVENTS_POLL_MS),
      },
      controller.signal,
    );
    if (!reply.ok) throw new HubTransportError(reply.error.code, reply.error.message);
    if (reply.kind !== "events.read") {
      throw new HubTransportError("result_failed", "the machine answered with another reply");
    }
    return reply;
  };

  const take = (page: Read): void => {
    gap ||= page.gap;
    for (const event of page.events) {
      if (!open) return;
      cursor = event.seq;
      options.onCursor(cursor);
      if (!options.topics.has(event.topic)) continue;
      options.push({
        topic: event.topic,
        at: event.at,
        machineId,
        payload: event.payload,
        ...(gap ? { gap: true } : {}),
      });
      gap = false;
    }
    if (open && page.events.length === 0 && page.gap) {
      cursor = page.head;
      options.onCursor(cursor);
    }
  };

  const pause = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      const unschedule = schedule(ms, resolve);
      const disarm = () => {
        try {
          unschedule();
        } finally {
          resolve();
        }
      };
      if (open) cancel = disarm;
      else disarm();
    });

  const run = async (): Promise<void> => {
    let delay = FIRST_RETRY_MS;
    while (open) {
      try {
        if (cursor === undefined) {
          cursor = (await read(undefined)).head;
          if (!open) return;
          options.onCursor(cursor);
        } else {
          const page = await read(cursor);
          if (open) take(page);
        }
        delay = FIRST_RETRY_MS;
      } catch (error) {
        if (!open) return;
        if (isNoBun(error)) {
          open = false;
          options.onNoExecutor(error);
          return;
        }
        if (delay === FIRST_RETRY_MS) options.report(error);
        if (!open) return;
        await pause(delay);
        delay = Math.min(delay * 2, LAST_RETRY_MS);
      }
    }
  };

  void run();
  return {
    /** Ends the feed; a read already sent finishes on the machine and is dropped here. */
    stop: (): void => {
      open = false;
      controller.abort();
      cancel();
    },
  };
};
