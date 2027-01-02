import {
  AcceptRefused,
  encodeFrame,
  FrameKind,
  HcRpcError,
  HEADER_BYTES,
  RPC_CHANNEL,
  messageOf,
} from "@doriface/protocol";
import { basename } from "node:path";
import { afterHello } from "./after-hello.ts";
import type { CoreLook } from "./core-look.ts";
import { FrameCutter } from "./late-input/frame-cutter.ts";
import type { DataHandler, Link } from "./link.ts";
import { FILE_SCRIPTS } from "./mcp/file-tools.ts";
import { isWithin, leadsTo, type Place } from "./mcp/private-paths.ts";
import { drawPause } from "./mcp/key-by-key.ts";
import { type Accepted, isUnclear, typedBy, type Typing, typingOf, UNCLEAR, withoutNotes } from "./member-typing.ts";
import { PERSON_ONLY, PERSON_RULE } from "./person-only.ts";
import { field, isFramedHello, isFramedReply, joined, type Mode, type Rpc, rpcOf, scanLines } from "./rpc-lines.ts";

/** What this host keeps to itself: its own active state folder first, then its core's. */
export interface OwnState {
  readonly dirs: readonly string[];
  readonly place: Place;
}

/** What a line from another machine is held to. */
export interface MemberRules {
  /** What this host keeps to itself; without it (another machine's core) nothing is. */
  readonly own?: OwnState | undefined;
  /** Whether what stands in a terminal of this core is for a person to answer; one that cannot be looked at throws. */
  readonly asksPerson: (terminal: string) => Promise<boolean>;
  /** Judges keys or text that come with the mark of an accept, by this core alone; throws when they do not go in. */
  readonly accepts: CoreLook["accepts"];
  /** Presses the keys of a `terminal.keys` call's params on this core; throws when it does not. */
  readonly press: (params: object) => Promise<void>;
  /** Waits for a program to draw what a key did; a test passes its own. */
  readonly pause?: (() => Promise<void>) | undefined;
}

/** A value of another machine as a log line holds it: on one line, cut to a length. */
const MAX_LOGGED = 80;
const logged = (value: unknown): string => JSON.stringify(String(value).slice(0, MAX_LOGGED));

const FILE_CALLS: ReadonlySet<unknown> = new Set(["file.read", "file.write", "file.edit"]);
const EMPTY = new Uint8Array(0);
const encoder = new TextEncoder();
const PRIVATE = { code: -32000, message: "that path is the host's private state", data: { kind: "refused" } };
/** `pressed` is how many keys of the call went in before. */
const errorOf = (kind: string, message: string, pressed: number, hint?: string) => ({
  code: -32000,
  message,
  data: hint === undefined ? { kind, pressed } : { kind, pressed, hint },
});

const frame = (value: object): Uint8Array =>
  encodeFrame(RPC_CHANNEL, FrameKind.Data, encoder.encode(JSON.stringify(value)));

/** The words of a file tool's script call (`sh -c <script> sh <path> ...`), or undefined for any other command. */
function scriptWords(argv: unknown): readonly string[] | undefined {
  if (!Array.isArray(argv) || !argv.every((word) => typeof word === "string")) return undefined;
  const [shell, flag, script = "", name] = argv;
  return shell === "sh" && flag === "-c" && name === "sh" && FILE_SCRIPTS.has(script) ? argv : undefined;
}

/**
 * What becomes of a call another machine makes here: `refused` for a file command whose path is in this host's own state,
 * by its real path; the call to pass on in its place, for a search that starts above it; undefined to pass it as it came.
 * A call that names a machine is judged as well: a core answers one that names itself.
 */
export function judgeCall(call: Rpc, { dirs, place }: OwnState): "refused" | Rpc | undefined {
  const { method, params } = call;
  const words = method === "machine.exec" ? scriptWords(field(params, "argv")) : undefined;
  const path = words === undefined ? (FILE_CALLS.has(method) ? field(params, "path") : undefined) : words[4];
  if (typeof path !== "string") return undefined;
  const cwd = field(params, "cwd");
  const at = { ...place, cwd: typeof cwd === "string" ? cwd : place.home };
  if (isWithin(path, dirs, at)) return "refused";
  if (words === undefined || words[2] !== FILE_SCRIPTS.grep) return undefined;
  const from = leadsTo(path, at);
  const below = dirs.filter((dir) => from === undefined || isWithin(dir, [from], at)).map((dir) => basename(dir));
  const [first] = below;
  if (first === undefined) return undefined;
  // The two names a search leaves out are for this machine's folders, which the caller cannot know.
  const argv = [...words.slice(0, 7), first, below[1] ?? first];
  return { ...call, params: { ...Object(params), argv } };
}

/**
 * Wraps another machine's link to a core: a file command for this host's own state, and keys or text for a terminal that
 * waits for a person, are answered here, and so is a frame of calls this host cannot read; the core never sees them. A
 * person's app types into the terminal it has open instead. Several keys of one call go in one by one, each after a look;
 * those that accept an option by its label go in whole, once this host itself found that they may.
 * Everything else passes as it came, in the order it came.
 */
export function memberLink(core: Link, rules: MemberRules, log: (line: string) => void): Link {
  const { own, asksPerson, accepts, press, pause = drawPause } = rules;
  let up: Mode = "lines";
  let down: Mode = "lines";
  let upLines: Uint8Array = EMPTY;
  let downLines: Uint8Array = EMPTY;
  let deliver: DataHandler | undefined;
  const answers: Uint8Array[] = [];
  /** The frames that would type, each held until its terminal was looked at; what goes out is the call as it was read. */
  const looks = new Map<Uint8Array, Typing>();
  /** The rest of a call with several keys, and the calls that type and came after it. */
  let typing: Promise<void> | undefined;
  let closed = false;
  const isClosed = (): boolean => closed;
  /** Calls that join the line to the core once a frame on it is whole. */
  const late: Uint8Array[] = [];
  const goUp = (call: Uint8Array): Promise<void> => {
    late.push(call);
    return send(EMPTY);
  };
  /** Settles once all given to `send` so far went out: what follows a held call never overtakes it. */
  let behind: Promise<void> | undefined;
  const refuse = ({ call }: Typing, error: object): void => {
    answers.push(frame({ jsonrpc: "2.0", id: call.id ?? null, error }));
    speak();
  };
  const isAcceptRefused = async (typed: Typing, accept: Accepted): Promise<boolean> => {
    try {
      await accepts(typed.terminal, accept.mark, accept.typed);
      return false;
    } catch (error) {
      const code = error instanceof AcceptRefused ? error.code : undefined;
      // A refusal's words can quote the terminal's screen, which has no place in the log.
      log(`refused an accept from another machine for ${logged(typed.terminal)}: ${code ?? logged(error)}`);
      refuse(typed, errorOf(code ?? "unread", messageOf(error), 0));
      return true;
    }
  };
  /** Whether nothing may be typed for this call now; its caller is told, with what went in before. */
  const isRefused = async (typed: Typing, done = 0): Promise<boolean> => {
    const { terminal, keys, accept } = typed;
    if (accept !== undefined) return isAcceptRefused(typed, accept);
    const refused = await asksPerson(terminal).catch((error: unknown) => {
      log(`could not look at ${logged(terminal)} for a call from another machine: ${logged(error)}`);
      return true;
    });
    if (!refused) return false;
    log(`refused keys from another machine: ${logged(terminal)} waits for a person`);
    const before = `${done} of ${keys.length} keys went in; the rest was not pressed. ${PERSON_RULE}`;
    refuse(typed, errorOf(PERSON_ONLY.kind, done === 0 ? PERSON_ONLY.message : before, done));
    return true;
  };
  /**
   * Presses the keys but the last, each after a look, on this host's own line; the last goes as the call itself, so that
   * its caller gets the core's answer. A line that closed gets no more keys.
   */
  const pressEach = async (typed: Typing): Promise<void> => {
    const { call, keys } = typed;
    for (const [at, key] of keys.entries()) {
      // oxlint-disable-next-line no-await-in-loop -- each key goes in after the one before it was drawn
      if (at > 0) await pause();
      // oxlint-disable-next-line no-await-in-loop -- as above
      if (isClosed() || (await isRefused(typed, at)) || isClosed()) return;
      const params = { ...Object(call.params), keys: [key] };
      if (at === keys.length - 1) return goUp(frame({ ...call, params }));
      try {
        // oxlint-disable-next-line no-await-in-loop -- as above
        await press(params);
      } catch (error) {
        const said = messageOf(error);
        const [kind, hint] = error instanceof HcRpcError ? [error.kind, error.hint] : ["unavailable"];
        return refuse(typed, errorOf(kind, `${said}; ${at} of ${keys.length} keys went in before this one`, at, hint));
      }
    }
  };
  /**
   * Passes one part on, unless it would type into what waits for a person. A call with several keys takes a while: only
   * the calls that type wait for it, the rest of the line goes on.
   */
  const passOn = async (part: Uint8Array): Promise<void> => {
    const typed = looks.get(part);
    looks.delete(part);
    const several = typed !== undefined && typed.keys.length > 1;
    if (typed === undefined || (typing === undefined && !several)) {
      if (typed === undefined) await core.send(part);
      else if (!(await isRefused(typed))) await core.send(frame(typed.call));
      return;
    }
    const turn = async (before: Promise<void> | undefined): Promise<void> => {
      await before;
      try {
        if (several) await pressEach(typed);
        else if (!isClosed() && !(await isRefused(typed))) await goUp(frame(typed.call));
      } catch (error) {
        log(`keys from another machine did not go in: ${logged(error)}`);
      }
    };
    const mine = turn(typing).finally(() => {
      if (typing === mine) typing = undefined;
    });
    typing = mine;
  };
  const toCore = new FrameCutter(
    ({ channel, kind }) => (channel === RPC_CHANNEL && kind === FrameKind.Data ? "whole" : "pass"),
    (_, bytes) => {
      const call = rpcOf(bytes.subarray(HEADER_BYTES));
      if (call === undefined || isUnclear(call)) {
        log("refused a call from another machine that this host cannot read");
        answers.push(frame({ jsonrpc: "2.0", id: call?.id ?? null, error: UNCLEAR }));
        return EMPTY;
      }
      const judged = own === undefined ? undefined : judgeCall(call, own);
      const typed = typingOf(call);
      if (typed !== undefined) looks.set(bytes, typed);
      const quiet = withoutNotes(call);
      if (quiet !== undefined) return frame(quiet);
      if (judged === undefined) return bytes;
      if (judged !== "refused") return frame(judged);
      log("refused a file command from another machine: the path is in this host's state");
      answers.push(frame({ jsonrpc: "2.0", id: call.id ?? null, error: PRIVATE }));
      return EMPTY;
    },
  );
  const fromCore = new FrameCutter(
    () => "pass",
    (_, bytes) => bytes,
    () => answers.splice(0),
  );
  /** Gives the answers out between two frames of the core; else they go before its next one. */
  const speak = (): void => {
    if (down === "frames" && fromCore.betweenFrames) for (const bytes of answers.splice(0)) void deliver?.(bytes);
  };

  const received = (bytes: Uint8Array): Uint8Array => {
    if (down === "off") return bytes;
    if (down === "frames") return fromCore.push(bytes).reduce(joined, EMPTY);
    const before = downLines.byteLength;
    const scan = scanLines(joined(downLines, bytes), isFramedReply, "skip");
    down = scan.mode;
    downLines = scan.rest;
    if (scan.framedAt === undefined) return bytes;
    const plain = scan.framedAt - before;
    return fromCore.push(bytes.subarray(plain)).reduce(joined, bytes.subarray(0, plain));
  };

  const send = async (bytes: Uint8Array): Promise<void> => {
    let parts: readonly Uint8Array[] = [bytes];
    if (up === "frames") {
      parts = toCore.push(bytes);
      if (toCore.betweenFrames) parts = parts.concat(late.splice(0));
    } else if (up === "lines") {
      const before = upLines.byteLength;
      const lines = joined(upLines, bytes);
      const scan = scanLines(lines, isFramedHello);
      up = scan.mode;
      upLines = scan.rest;
      const end = scan.framedAt ?? lines.lastIndexOf(LF) + 1;
      // A core asks for frames before it makes a call: a line that cannot be read, or such a call on it, is no core's.
      if (up === "off") return core.close();
      const isJudged = (call: Rpc): boolean =>
        isUnclear(call) ||
        typedBy(call) !== undefined ||
        withoutNotes(call) !== undefined ||
        (own !== undefined && judgeCall(call, own) !== undefined);
      if (plainCalls(lines.subarray(0, end)).some(isJudged)) return core.close();
      if (scan.framedAt !== undefined)
        parts = [bytes.subarray(0, end - before), ...toCore.push(bytes.subarray(end - before))];
    }
    if (behind === undefined && looks.size === 0) {
      await Promise.all(parts.map((part) => core.send(part)));
      return speak();
    }
    const held = parts.map((part) => (looks.has(part) ? part : part.slice()));
    const before = behind;
    const step = (async () => {
      await before;
      // oxlint-disable-next-line no-await-in-loop -- each part goes out after the one before it
      for (const part of held) await passOn(part);
      speak();
    })();
    const settled = step.catch(() => undefined);
    behind = settled;
    await step.finally(() => {
      if (behind === settled) behind = undefined;
    });
  };

  const link: Link = {
    onClose: (handler) =>
      core.onClose(() => {
        closed = true;
        handler();
      }),
    close: () => {
      closed = true;
      core.close();
    },
    send,
    onData(handler) {
      deliver = handler;
      core.onData((bytes) => {
        const out = received(bytes);
        const taken = out.byteLength === 0 ? undefined : handler(out);
        speak();
        return taken;
      });
    },
  };
  return afterHello(link, log);
}

const LF = 0x0a;

/** The calls on whole plain lines. */
const plainCalls = (bytes: Uint8Array): readonly Rpc[] =>
  new TextDecoder()
    .decode(bytes)
    .split("\n")
    .flatMap((line) => rpcOf(encoder.encode(line)) ?? []);
