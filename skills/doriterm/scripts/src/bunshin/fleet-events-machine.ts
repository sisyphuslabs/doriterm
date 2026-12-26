import type { EndpointTransport } from "./endpoint-transport.ts";
import { HubTransportError } from "./errors.ts";
import { isNoBun } from "./executor.ts";
import type { Schedule } from "../schedule.ts";
import type { FleetEventDraft } from "./fleet-events-sink.ts";
import { untilAborted } from "./remote.ts";
import { WIRE_VERSION, type EndpointReply, type LoggedTopic } from "./wire.ts";

/** A long poll asks the machine to hold this long; hc's exec cap leaves room for it. */
export const EVENTS_POLL_MS = 25_000;
const PAGE = 256;
const FIRST_RETRY_MS = 1_000;
const LAST_RETRY_MS = 30_000;

export type MachineFeedOptions = {
  readonly machineId: string;
  readonly transport: EndpointTransport;
  readonly schedule: Schedule;
  /** The first failure of a run of failures; the feed retries with a growing delay. */
  readonly report: (error: unknown) => void;
  /** The last member left, or the machine has no executor: this feed reads no more. */
  readonly onEnd: () => void;
  readonly pollMs?: number;
};

export type FeedMember = {
  readonly topics: ReadonlySet<LoggedTopic>;
  readonly push: (event: FleetEventDraft) => void;
  /** Each seq this member has been given up to, so it can join a later feed there. */
  readonly onCursor: (seq: number) => void;
  readonly onNoExecutor: () => void;
};

type Read = Extract<EndpointReply, { readonly kind: "events.read" }>;
/** Undefined until the machine says where its log's head is. */
type Place = { cursor: number | undefined; gap: boolean };

/**
 * One machine's job and message events, read from its executor's log with one long poll whatever
 * the number of members. It reads from the member furthest behind, and each member is given only
 * what lies past its own place. A gap the log reports marks the next event of a member it cut off.
 */
export const machineFeed = (options: MachineFeedOptions) => {
  const { machineId, transport, schedule } = options;
  const members = new Map<FeedMember, Place>();
  let open = true;
  let reading: { readonly afterSeq: number | undefined; readonly stop: () => void } | undefined;
  let cancel = (): void => undefined;

  /** One page, or undefined when the read was stopped. */
  const read = async (afterSeq: number | undefined): Promise<Read | undefined> => {
    const controller = new AbortController();
    const { signal } = controller;
    reading = { afterSeq, stop: () => controller.abort() };
    try {
      const reply = await untilAborted(
        signal,
        transport(
          {
            kind: "events.read",
            wire: WIRE_VERSION,
            ...(afterSeq === undefined ? {} : { afterSeq }),
            limit: PAGE,
            waitMs: afterSeq === undefined ? 0 : (options.pollMs ?? EVENTS_POLL_MS),
          },
          signal,
        ),
      );
      if (!reply.ok) throw new HubTransportError(reply.error.code, reply.error.message);
      if (reply.kind !== "events.read") {
        throw new HubTransportError("result_failed", "the machine answered with another reply");
      }
      return reply;
    } catch (error) {
      if (signal.aborted) return undefined;
      throw error;
    } finally {
      reading = undefined;
    }
  };

  const from = (): number | undefined => {
    const cursors = [...members.values()].map((place) => place.cursor);
    const known = cursors.filter((cursor) => cursor !== undefined);
    return known.length < cursors.length ? undefined : Math.min(...known);
  };

  const move = (member: FeedMember, place: Place, cursor: number): void => {
    place.cursor = cursor;
    member.onCursor(cursor);
  };

  const deliver = (page: Read): void => {
    const before = (page.events[0]?.seq ?? page.head + 1) - 1;
    for (const [member, place] of members) {
      if (place.cursor === undefined) move(member, place, page.head);
      // A place past the head is one in a log that has since begun again.
      else if (place.cursor > page.head || (page.gap && place.cursor < before)) {
        place.gap = true;
        move(member, place, before);
      }
    }
    for (const event of page.events) {
      for (const [member, place] of members) {
        if (place.cursor === undefined || event.seq <= place.cursor) continue;
        move(member, place, event.seq);
        if (!member.topics.has(event.topic)) continue;
        const { gap } = place;
        place.gap = false;
        member.push({
          topic: event.topic,
          at: event.at,
          machineId,
          payload: event.payload,
          ...(gap ? { gap: true } : {}),
        });
      }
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
        const page = await read(from());
        if (page === undefined) continue;
        deliver(page);
        delay = FIRST_RETRY_MS;
      } catch (error) {
        if (!open) return;
        if (isNoBun(error)) {
          open = false;
          options.onEnd();
          for (const member of members.keys()) member.onNoExecutor();
          return;
        }
        if (delay === FIRST_RETRY_MS) options.report(error);
        if (!open) return;
        await pause(delay);
        delay = Math.min(delay * 2, LAST_RETRY_MS);
      }
    }
  };

  return {
    /** Adds a member after `cursor`, or where the feed now stands; answers how it leaves. */
    join: (member: FeedMember, cursor: number | undefined): (() => void) => {
      const place: Place = { cursor: cursor ?? reading?.afterSeq, gap: false };
      members.set(member, place);
      if (cursor === undefined && place.cursor !== undefined) member.onCursor(place.cursor);
      const at = reading?.afterSeq;
      if (at !== undefined && place.cursor !== undefined && place.cursor < at) reading?.stop();
      if (members.size === 1) void run();
      return () => {
        if (!members.delete(member) || members.size > 0) return;
        open = false;
        options.onEnd();
        reading?.stop();
        cancel();
      };
    },
  };
};
