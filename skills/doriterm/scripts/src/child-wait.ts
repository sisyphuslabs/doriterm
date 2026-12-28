// dt.agents.wait(): waits on children and tells what happened to each since the caller's cursor.
// It subscribes before it reads, so nothing falls between the two, and it answers from what the core
// still shows, never from the core's "seen" mark, so a wait that was cut off can be run again.
import { atRest, checkCursor, entryOf, happenedSince, newsOf, type Child } from "./child-facts.ts";
import type { ChildCursor, ChildNews, ChildrenWait } from "./child-news.ts";
import { checkChoice, checkOptions } from "./dialect/refusals.ts";
import { DoritermError, fail, hasCode } from "./errors.ts";
import type { DisposableEventStream, EventFilter } from "./events.ts";
import { list, rawOf, text, type Raw } from "./json.ts";
import { hcAddress, type Rpc } from "./rpc.ts";
import { realSchedule, type Schedule } from "./schedule.ts";

export type ChildWaitOptions = {
  /** `any`: until something happened to one of them. `all`: until none has work under way. */
  readonly for: "any" | "all";
  /** The terminals to wait on, by address; by default every child of the calling terminal. */
  readonly of?: string | readonly string[];
  /** The cursor of the last answer that was handled; without it, all that ever happened is news. */
  readonly since?: ChildCursor;
  /** Then it checks in with reason `timeout`; 180 by default. */
  readonly timeoutSeconds?: number;
  /** Aborting it gives the wait up. */
  readonly signal?: AbortSignal;
};

export type ChildWaitDeps = {
  readonly rpc: Rpc;
  readonly caller: string | undefined;
  readonly events: (filter?: EventFilter) => DisposableEventStream;
  /** Tests pass one that fires when they say so. */
  readonly schedule?: Schedule;
};

const DEFAULT_SECONDS = 180;
// The core keeps a wait whose caller hung up until that wait's own time is over, and gives it the next
// message instead of the one that still stands. Short turns keep a cut-off wait from doing that long.
const LISTEN_SECONDS = 2;
const ADDRESS = /^(?:[^/]+\/)*t[1-9][0-9a-z]*$/;
/** Events that change nothing a wait looks at; an agent at work sends many. */
const QUIET = new Set(["title", "foreground", "label"]);

type Asked = {
  readonly of: readonly string[] | undefined;
  readonly since: ChildCursor;
  readonly seconds: number;
};

const asked = (options: ChildWaitOptions, caller: string | undefined): Asked => {
  checkOptions(fail, "agents.wait", options, ["for", "of", "since", "timeoutSeconds", "signal"]);
  checkChoice(fail, "agents.wait", "for", options.for, ["any", "all"]);
  const of = options.of === undefined ? undefined : [options.of].flat().map(hcAddress);
  if (of === undefined && caller === undefined) {
    throw new DoritermError(
      "usage",
      "agents.wait: this is not a terminal of the core, so it has no children",
      "name the terminals: of: [address, ...], as dt.agents.tree() lists them",
    );
  }
  const odd = of?.find((address) => !ADDRESS.test(address));
  if (odd !== undefined || of?.length === 0) {
    throw new DoritermError(
      "usage",
      odd === undefined ? "agents.wait: of is empty" : `agents.wait: '${odd}' is not an address`,
      "pass addresses such as t7 or machine/t7; dt.agents.tree() lists them, and without of it waits on every child",
    );
  }
  const seconds = options.timeoutSeconds ?? DEFAULT_SECONDS;
  if (!Number.isFinite(seconds) || seconds < 0) {
    throw new DoritermError(
      "usage",
      `agents.wait: timeoutSeconds is ${String(seconds)}`,
      "pass a number of seconds, 0 to look once; wait again with the cursor to go on",
    );
  }
  checkOptions(fail, "agents.wait since", options.since, Object.keys(options.since ?? {}));
  checkCursor(options.since ?? {});
  return { of, since: options.since ?? {}, seconds };
};

/** What arrives while a wait stands; `next()` ends at the first thing since the last look. */
const arrivals = () => {
  let pending = Promise.withResolvers<void>();
  const state: { timedOut: boolean; message: boolean; failed: Error | undefined } = {
    timedOut: false,
    message: false,
    failed: undefined,
  };
  return {
    state,
    look: (): void => {
      pending = Promise.withResolvers();
    },
    wake: (what: Partial<typeof state> = {}): void => {
      Object.assign(state, what);
      pending.resolve();
    },
    next: (): Promise<void> => pending.promise,
  };
};

type Read = ReadonlyMap<string, Child>;

/** The children as the core shows them now: listed ones, and those `since` or `of` names. */
const readChildren = async (
  { rpc, caller }: ChildWaitDeps,
  { of, since }: Asked,
  endings: ReadonlyMap<string, Raw>,
): Promise<Read> => {
  const rows = list(rawOf(await rpc("terminal.list", { all: true })), "terminals").map(rawOf);
  const listed = new Map(rows.map((raw) => [text(raw, "address") ?? "", raw]));
  const mine = caller === undefined ? undefined : hcAddress(caller);
  const children = rows.filter((raw) => text(raw, "parent") === mine);
  const known = of ?? [
    ...children.map((raw) => text(raw, "address") ?? ""),
    ...[...Object.keys(since), ...endings.keys()].filter((address) => !listed.has(address)),
  ];
  const read = async (address: string): Promise<Child> => {
    const raw = listed.get(address);
    if (raw !== undefined) return { kind: "terminal", raw };
    const ending = endings.get(address);
    if (ending !== undefined || since[address] === "gone") return { kind: "removed", ending };
    // A machine that is away drops out of the list too: only the core's own word tells them apart.
    try {
      return { kind: "terminal", raw: rawOf(await rpc("terminal.get", { terminal: address })) };
    } catch (error) {
      if (hasCode(error, "not_found")) return { kind: "removed", ending: undefined };
      if (address.includes("/") && error instanceof DoritermError) return { kind: "unreadable" };
      throw error;
    }
  };
  const unique = [...new Set(known)];
  return new Map(
    await Promise.all(
      unique.map(async (address): Promise<[string, Child]> => [address, await read(address)]),
    ),
  );
};

const answer = (read: Read, since: ChildCursor, reason: ChildrenWait["reason"]): ChildrenWait => {
  const rows: ChildNews[] = [];
  const waiting: ChildNews[] = [];
  const cursor: Record<string, string> = { ...since };
  for (const [address, child] of read) {
    const happened = happenedSince(address, child, since[address]);
    if (happened !== undefined) rows.push(newsOf(address, child, happened));
    else if (child.kind === "unreadable") waiting.push(newsOf(address, child, "unreadable"));
    else if (!atRest(child)) waiting.push(newsOf(address, child, "working"));
    const entry = entryOf(child, since[address]);
    if (entry !== undefined) cursor[address] = entry;
  }
  const early = reason === "timeout" || reason === "message";
  return {
    ended: reason !== "timeout",
    reason,
    children: early ? [...rows, ...waiting] : rows,
    cursor,
  };
};

/** Why the wait is over with what was read; undefined while it is not. */
const overWith = (
  mode: "any" | "all",
  read: Read,
  since: ChildCursor,
): "news" | "finished" | "no_children" | undefined => {
  if (read.size === 0) return "no_children";
  const children = [...read];
  if (mode === "all") return children.every(([, child]) => atRest(child)) ? "finished" : undefined;
  if (children.some(([address, child]) => happenedSince(address, child, since[address])))
    return "news";
  const over = children.every(
    ([, child]) =>
      child.kind === "removed" || (child.kind === "terminal" && child.raw["state"] !== "live"),
  );
  return over ? "no_children" : undefined;
};

const lost = (): DoritermError =>
  new DoritermError("hc_stream_lost", "the event stream ended", "subscribe again");

const again = (error: DoritermError): DoritermError =>
  new DoritermError(
    error.code,
    `agents.wait: ${error.message}`,
    "run the wait again with the same since: it misses nothing",
    error.kind,
  );

export const childWait =
  (deps: ChildWaitDeps) =>
  async (options: ChildWaitOptions): Promise<ChildrenWait> => {
    const want = asked(options, deps.caller);
    const { signal } = options;
    signal?.throwIfAborted();
    const inbox = arrivals();
    const endings = new Map<string, Raw>();
    const over = new AbortController();
    const abort = (): void => {
      over.abort(signal?.reason);
      inbox.wake({ failed: new Error("the wait was given up") });
    };
    signal?.addEventListener("abort", abort, { once: true });
    const failed = (error: unknown): void =>
      inbox.wake({ failed: error instanceof Error ? error : new Error(String(error)) });
    const mine = deps.caller === undefined ? undefined : hcAddress(deps.caller);
    const childrenOf = want.of === undefined ? mine : undefined;
    const stream = deps.events(childrenOf === undefined ? {} : { childrenOf });
    const follow = async (): Promise<void> => {
      for await (const { kind, value } of stream) {
        const address = text(value, "terminal") ?? "";
        const type = text(value, "type") ?? "";
        if (kind === "event") {
          if (QUIET.has(type) || want.of?.includes(address) === false) continue;
          // A terminal removed as it ends leaves its exit code only here.
          if (type === "finished") endings.set(address, rawOf(value["data"]));
        }
        inbox.wake();
      }
      if (!over.signal.aborted) failed(lost());
    };
    // A message typed to the caller ends any wait the core holds for it. Waiting for words it never
    // prints on its own terminal hears of that without marking any child's news as seen.
    const listen = async (): Promise<void> => {
      if (mine === undefined) return;
      const own = { terminal: mine, caller: mine, output: crypto.randomUUID() };
      try {
        let heard = "timeout";
        while (heard === "timeout" && !over.signal.aborted) {
          const params = { ...own, timeout: LISTEN_SECONDS };
          heard = text(rawOf(await deps.rpc("terminal.wait", params, over.signal)), "reason") ?? "";
        }
        if (heard === "message") inbox.wake({ message: true });
      } catch (error) {
        // The caller may be a terminal of another core: then nobody types to it here.
        if (!hasCode(error, "not_found")) throw error;
      }
    };
    const cancel = (deps.schedule ?? realSchedule)(want.seconds * 1000, () =>
      inbox.wake({ timedOut: true }),
    );
    try {
      const first = await stream.next();
      if (first.done === true) throw lost();
      follow().catch(failed);
      listen().catch(failed);
      for (;;) {
        inbox.look();
        const { timedOut, message } = inbox.state;
        const read = await readChildren(deps, want, endings);
        const reason =
          overWith(options.for, read, want.since) ??
          (message ? "message" : timedOut ? "timeout" : undefined);
        if (reason !== undefined) return answer(read, want.since, reason);
        if (inbox.state.failed !== undefined) throw inbox.state.failed;
        await inbox.next();
      }
    } catch (error) {
      signal?.throwIfAborted();
      throw error instanceof DoritermError ? again(error) : error;
    } finally {
      cancel();
      over.abort();
      signal?.removeEventListener("abort", abort);
      await stream[Symbol.asyncDispose]();
    }
  };
