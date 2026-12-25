import { encodeFrame, FrameKind, HEADER_BYTES, RPC_CHANNEL } from "@doriface/protocol";
import { basename } from "node:path";
import { FrameCutter } from "./late-input/frame-cutter.ts";
import type { DataHandler, Link } from "./link.ts";
import { FILE_SCRIPTS } from "./mcp/file-tools.ts";
import { isWithin, leadsTo, type Place } from "./mcp/private-paths.ts";
import { field, isFramedHello, isFramedReply, joined, type Mode, type Rpc, rpcOf, scanLines } from "./rpc-lines.ts";

/** What this host keeps to itself: its own active state folder first, then its core's. */
export interface OwnState {
  readonly dirs: readonly string[];
  readonly place: Place;
}

const FILE_CALLS: ReadonlySet<unknown> = new Set(["file.read", "file.write", "file.edit"]);
const EMPTY = new Uint8Array(0);
const encoder = new TextEncoder();
const refusal = { code: -32000, message: "that path is the host's private state", data: { kind: "refused" } };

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
 * Wraps a machine member's link to this host's core: a file command for this host's own state is answered here, and the
 * core never sees it. The calling host cannot tell where this one keeps its state. Everything else passes as it came.
 */
export function withoutOwnState(core: Link, own: OwnState, log: (line: string) => void): Link {
  let up: Mode = "lines";
  let down: Mode = "lines";
  let upLines: Uint8Array = EMPTY;
  let downLines: Uint8Array = EMPTY;
  let deliver: DataHandler | undefined;
  const answers: Uint8Array[] = [];
  const toCore = new FrameCutter(
    ({ channel, kind }) => (channel === RPC_CHANNEL && kind === FrameKind.Data ? "whole" : "pass"),
    (_, bytes) => {
      const call = rpcOf(bytes.subarray(HEADER_BYTES));
      const judged = call === undefined ? undefined : judgeCall(call, own);
      if (judged === undefined) return bytes;
      if (judged !== "refused") return frame(judged);
      log("refused a file command from another machine: the path is in this host's state");
      answers.push(frame({ jsonrpc: "2.0", id: call?.id ?? null, error: refusal }));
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
    const scan = scanLines(joined(downLines, bytes), isFramedReply);
    down = scan.mode;
    downLines = scan.rest;
    if (scan.framedAt === undefined) return bytes;
    const plain = scan.framedAt - before;
    return fromCore.push(bytes.subarray(plain)).reduce(joined, bytes.subarray(0, plain));
  };

  return {
    onClose: (handler) => core.onClose(handler),
    close: () => core.close(),
    async send(bytes) {
      let parts: readonly Uint8Array[] = [bytes];
      if (up === "frames") parts = toCore.push(bytes);
      else if (up === "lines") {
        const before = upLines.byteLength;
        const lines = joined(upLines, bytes);
        const scan = scanLines(lines, isFramedHello);
        up = scan.mode;
        upLines = scan.rest;
        const end = scan.framedAt ?? lines.lastIndexOf(LF) + 1;
        // A core asks for frames before it makes a call: a file command on a plain line is no core's.
        if (plainCalls(lines.subarray(0, end)).some((call) => judgeCall(call, own) !== undefined)) return core.close();
        if (scan.framedAt !== undefined)
          parts = [bytes.subarray(0, end - before), ...toCore.push(bytes.subarray(end - before))];
      }
      await Promise.all(parts.map((part) => core.send(part)));
      speak();
    },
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
}

const LF = 0x0a;

/** The calls on whole plain lines. */
const plainCalls = (bytes: Uint8Array): readonly Rpc[] =>
  new TextDecoder()
    .decode(bytes)
    .split("\n")
    .flatMap((line) => rpcOf(encoder.encode(line)) ?? []);
