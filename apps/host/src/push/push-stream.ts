import { CloseCode } from "@doriface/crypto";
import {
  encodePushLine,
  MAX_PUSH_LINE,
  type PushClientLine,
  type PushHostLine,
  parsePushClientLine,
  messageOf,
} from "@doriface/protocol";
import type { PushService } from "./push-service.ts";

/** What the push stream needs of a session: the E2EE session's plaintext, or the loopback `/v1/push` socket. */
export interface PushLink {
  send(bytes: Uint8Array): unknown;
  onData(handler: (bytes: Uint8Array) => unknown): unknown;
  onClose(handler: () => void): unknown;
  close(code?: number, reason?: string): void;
}

const ok: PushHostLine = { t: "ok" };
const error = (reason: string): PushHostLine => ({ t: "error", reason });

async function reply(
  line: PushClientLine | { readonly t: "unknown" },
  owner: string,
  service: PushService,
  focus: (terminal: string | null) => void,
): Promise<PushHostLine> {
  switch (line.t) {
    case "hello":
      return { t: "ready", vapidKey: service.vapidKey, subscriptions: service.held(owner) };
    case "subscribe":
      return (await service.subscribe(owner, line.subscription, line.prefs))
        ? ok
        : error("this push service is not one the host posts to");
    case "prefs":
      return service.setPrefs(owner, line.endpoint, line.prefs) ? ok : error("no such subscription");
    case "unsubscribe":
      service.unsubscribe(owner, line.endpoint);
      return ok;
    case "test":
      return (await service.test(owner, line.endpoint)) ? ok : error("no such subscription");
    case "focus":
      focus(line.terminal);
      return ok;
    case "notice": {
      const entry = service.resolve(line.id);
      const prompt = service.prompt(entry);
      return {
        t: "notice",
        terminal: entry?.terminal ?? null,
        kind: entry?.kind ?? null,
        ...(prompt === undefined ? {} : { prompt }),
        ...(entry?.context === undefined ? {} : { context: entry.context }),
      };
    }
    case "answer":
      return service.answer(line.id, line.answer, owner);
    case "choose":
      return service.choose(line.id, line.option, owner);
    case "unknown":
      return error("unknown line");
  }
}

/**
 * Serves one device's push stream (contract v1.7): one reply line per client line, in order. A line that is too long
 * or not an object with a string `t` closes the session 4400; while the stream is open the device counts as present.
 */
export function servePushStream(link: PushLink, owner: string, service: PushService): void {
  const presence = service.presence(owner);
  servePushLines(
    link,
    (line) => reply(line, owner, service, presence.focus),
    () => presence.leave(),
  );
}

/**
 * A push stream that answers every line with `reason`: a host that sends no notifications (`--local-only`) says why,
 * so Settings shows it, and holds no subscription, posts nothing and follows no core.
 */
export function servePushRefusal(link: PushLink, reason: string): void {
  servePushLines(link, () => Promise.resolve(error(reason)));
}

function servePushLines(
  link: PushLink,
  answerLine: (line: PushClientLine | { readonly t: "unknown" }) => Promise<PushHostLine>,
  onClosed?: () => void,
): void {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const encoder = new TextEncoder();
  let pending: Uint8Array | undefined;
  let length = 0;
  let replies = Promise.resolve();
  let closed = false;
  const markClosed = (): void => {
    closed = true;
    pending = undefined;
    length = 0;
  };
  const closeLink = (code?: number, reason?: string): void => {
    if (closed) return;
    markClosed();
    try {
      if (code === undefined) link.close();
      else link.close(code, reason);
    } catch {
      // The link may already be tearing down after a failed send.
    }
  };
  const refuse = (reason: string): void => closeLink(CloseCode.CryptoFailure, reason);
  link.onClose(() => {
    markClosed();
    onClosed?.();
  });
  /** A failing reply (a state file that cannot be written) is answered as an error; later lines still get theirs. */
  const answer = async (line: PushClientLine | { readonly t: "unknown" }): Promise<PushHostLine> => {
    try {
      return await answerLine(line);
    } catch (failure) {
      return error(messageOf(failure));
    }
  };
  const write = async (line: PushHostLine): Promise<void> => {
    if (closed) return;
    try {
      await link.send(encoder.encode(encodePushLine(line)));
    } catch {
      closeLink();
    }
  };
  const take = (text: string): void => {
    let line: PushClientLine | { readonly t: "unknown" };
    try {
      line = parsePushClientLine(text);
    } catch (failure) {
      refuse(`a push line: ${messageOf(failure)}`);
      return;
    }
    replies = replies.then(async () => {
      if (closed) return undefined;
      await write(await answer(line));
      return undefined;
    });
  };
  link.onData((bytes) => {
    for (let start = 0; start < bytes.length;) {
      if (closed) return;
      const lf = bytes.indexOf(0x0a, start);
      const part = bytes.subarray(start, lf === -1 ? bytes.length : lf);
      if (length + part.length >= MAX_PUSH_LINE) {
        refuse("a push line is too long");
        return;
      }
      if (lf === -1 || length > 0) {
        pending ??= new Uint8Array(MAX_PUSH_LINE - 1);
        pending.set(part, length);
        length += part.length;
      }
      if (lf === -1) break;
      const lineBytes = length > 0 ? (pending?.subarray(0, length) ?? part) : part;
      length = 0;
      start = lf + 1;
      let text: string;
      try {
        text = decoder.decode(lineBytes);
      } catch {
        refuse("a push line is not UTF-8");
        return;
      }
      take(text);
    }
    return closed ? undefined : replies;
  });
}
