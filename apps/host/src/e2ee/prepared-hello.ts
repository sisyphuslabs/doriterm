import { CloseCode, type SecureLink } from "@doriface/crypto";
import type { DataHandler, Link } from "../link.ts";
import { type Clock, monotonicClock } from "../mesh/clock.ts";
import type { KillableLink } from "../mesh/hc-machines.ts";
import { joined } from "../rpc-lines.ts";

const LF = 0x0a;
const NONE = new Uint8Array(0);
const decoder = new TextDecoder();

const same = (a: Uint8Array, b: Uint8Array): boolean =>
  a.byteLength === b.byteLength && a.every((byte, index) => byte === b[index]);

/** Whether hc's line answers the hello: a refusal is for the client that asked. */
function answersHello(line: Uint8Array): boolean {
  try {
    return typeof JSON.parse(decoder.decode(line))?.result === "object";
  } catch {
    return false;
  }
}

/**
 * hc's answer to the hello every client sends first, kept so that it can go out right behind Noise message 2, before the
 * client has proved that it holds the session's keys (#1271). A recorded message 1 reaches that point too, so no request
 * of a client may reach the core there: the host asks for itself. The answer is the same for every client of one core.
 *
 * It is read from a connection the host keeps to its core anyway, and goes with that connection: a core that restarted
 * or was updated names other features. It can still be out of date for a moment, so the session's own answer is compared
 * with it ({@link comparedHello}) before anything the client sends goes on.
 */
export class PreparedHello {
  #line: Uint8Array | undefined;
  readonly #sent = new WeakMap<SecureLink, Uint8Array>();

  /** Reads the answer from this connection, whose first request is that hello; it is good while this is open. */
  watch(link: KillableLink): KillableLink {
    let held: Uint8Array | undefined = NONE;
    let line: Uint8Array | undefined;
    link.onData((bytes) => {
      if (held === undefined) return;
      held = joined(held, bytes);
      const end = held.indexOf(LF);
      if (end === -1) return;
      line = held.slice(0, end + 1);
      held = undefined;
      if (answersHello(line)) this.#line = line;
    });
    link.onClose(() => {
      held = undefined;
      if (this.#line === line) this.#line = undefined;
    });
    return link;
  }

  /** Sends the answer to `session`, which has not confirmed its keys, if there is one; without it the hello waits. */
  answer(session: SecureLink): void {
    const line = this.#line;
    if (line === undefined) return;
    try {
      session.send(line);
    } catch {
      // The session is gone, and so is whoever waited for this.
      return;
    }
    this.#sent.set(session, line);
  }

  /** What {@link answer} sent to this session, once, as the session is admitted. */
  taken(session: SecureLink): Uint8Array | undefined {
    const line = this.#sent.get(session);
    this.#sent.delete(session);
    return line;
  }

  /** The core answered otherwise: `line` goes to nobody any more. */
  wrong(line: Uint8Array): void {
    if (this.#line === line) this.#line = undefined;
  }
}

/** How long the core has for the session's own hello, once the client has an answer already. */
export const COMPARE_MS = 10_000;
/** What a client may send meanwhile. */
export const COMPARE_HELD_BYTES = 64 * 1024;

const INTERNAL_ERROR = 1011;

/**
 * The admitted link of a client that was sent `line` for its hello already. The hello goes to the core, and what the
 * client sent behind it waits here until the core has answered. The same: it goes on, and the client does not see that
 * answer again. Another one, none in time, or too much to hold: `fail` ends the session, and nothing behind this link
 * has had anything else of it. So it belongs on the client's side of everything that reads a session (its log of calls,
 * its judge of late input), which must see the core's own answer.
 */
export function comparedHello(
  link: Link,
  line: Uint8Array,
  fail: (code: number, reason: string) => void,
  clock: Pick<Clock, "after"> = monotonicClock,
): Link {
  let state: "hello" | "waiting" | "good" | "over" = "hello";
  let answer: Uint8Array = NONE;
  let held: Uint8Array = NONE;
  let deliver: DataHandler | undefined;
  /** What was held is on its way: later bytes stay behind it. */
  let released: Promise<void> | undefined;
  let cancel: (() => void) | undefined;
  const settle = (next: "good" | "over"): void => {
    cancel?.();
    state = next;
  };
  const end = (code: number, reason: string): void => {
    settle("over");
    held = NONE;
    fail(code, reason);
  };
  const release = async (): Promise<void> => {
    await deliver?.(held);
    held = NONE;
    released = undefined;
  };
  link.onClose(() => {
    if (state !== "good") settle("over");
  });
  return {
    async send(bytes) {
      if (state === "good") return link.send(bytes);
      if (state === "over") return undefined;
      answer = joined(answer, bytes);
      const at = answer.indexOf(LF);
      if (at === -1) return undefined;
      if (!same(answer.subarray(0, at + 1), line)) return end(CloseCode.StaleHello, "the core changed");
      settle("good");
      if (held.byteLength > 0) released = release();
      const rest = answer.subarray(at + 1);
      return rest.byteLength > 0 ? link.send(rest) : undefined;
    },
    onData(handler) {
      deliver = handler;
      link.onData((bytes) => {
        if (state === "good") return released === undefined ? handler(bytes) : released.then(() => handler(bytes));
        if (state === "over") return undefined;
        let more = bytes;
        let hello: ReturnType<DataHandler> = undefined;
        if (state === "hello") {
          state = "waiting";
          cancel = clock.after(COMPARE_MS, () => end(INTERNAL_ERROR, "the core does not answer"));
          const at = bytes.indexOf(LF) + 1;
          more = bytes.subarray(at);
          hello = handler(bytes.subarray(0, at));
        }
        if (held.byteLength + more.byteLength > COMPARE_HELD_BYTES)
          end(INTERNAL_ERROR, "too much before the core answered");
        else held = joined(held, more);
        return hello;
      });
    },
    onClose: (handler) => link.onClose(handler),
    close: () => link.close(),
  };
}
