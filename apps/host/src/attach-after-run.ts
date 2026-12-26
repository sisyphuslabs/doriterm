import { encodeFrame, FrameDecoder, FrameKind, HEADER_BYTES, MAX_PAYLOAD_BYTES, RPC_CHANNEL } from "@doriface/protocol";
import type { DataHandler, Link } from "./link.ts";
import type { RunTokens } from "./resume/run-tokens.ts";
import { runInHome } from "./run-home.ts";
import { field, isFramedHello, isFramedReply, joined, type Mode, rpcOf, scanLines } from "./rpc-lines.ts";

/** The address a run's terminal answers to once started: its name, behind the machine it runs `on`. */
function addressOfRun(params: unknown): string | undefined {
  const name = field(params, "name");
  if (typeof name !== "string" || name === "") return undefined;
  const on = field(params, "on");
  return typeof on === "string" && on !== "" ? `${on}/${name}` : name;
}

/** The parts joined once, into `total` bytes: a frame of n bytes in k records costs O(n), not O(n * k) (#481). */
function joinedAll(parts: readonly Uint8Array[], total: number): Uint8Array {
  if (parts.length === 1 && parts[0] !== undefined) return parts[0];
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}

/**
 * Wraps the link to a core so a client can send `terminal.attach` right behind the `terminal.run` that starts its
 * terminal, by the `name` that run gives it, and have the new terminal's first screen one round trip after asking for
 * it instead of two (#1351). hc runs one connection's calls side by side, so an attach that reached it with the run
 * would look the name up before the terminal exists. Here such an attach waits, unchanged, until the core has answered
 * that run, and then goes to the core. A `terminal.rm` sent right behind the `terminal.kill` of the same terminal waits
 * for that kill the same way, since hc refuses to remove a live terminal: End then costs one round trip instead of two
 * (#1271). Nothing else waits, and no byte is dropped. The one change: with `tokens`, a
 * `terminal.run` request carries its terminal's OSC 7577 token (`RunTokens.rewrite`), and the run's answer is handed to
 * `tokens`. A connection whose plain lines are not the framed hello this expects is passed straight through.
 */
export function attachAfterRun(core: Link, tokens?: RunTokens, home?: string): Link {
  let up: Mode = "lines";
  let down: Mode = "lines";
  let upLines: Uint8Array = new Uint8Array(0);
  let downRest: Uint8Array = new Uint8Array(0);
  /** Header bytes of a frame already passed on, before its length is known. */
  let head: Uint8Array = new Uint8Array(0);
  /** Bytes of the frame passed on last that are still to come; they pass as they come. */
  let skip = 0;
  /** A request frame being read whole before it is passed on (or held), its whole size, and the bytes it still needs. */
  let collecting: Uint8Array[] | undefined;
  let collectingBytes = 0;
  let need = 0;
  /** Released frames waiting for the frame the client is partway through to end, so none lands inside it. */
  let released: Uint8Array[] = [];
  const downFrames = new FrameDecoder();
  /** Unanswered runs and kills by request id (JSON text), each as what a held frame waits for: `run <address>`, `kill <address>`. */
  const pending = new Map<string, string>();
  /** Frames waiting for a run or a kill, by that same key, in the order they came. */
  const held = new Map<string, Uint8Array[]>();
  let closed = false;

  /** Whether the bytes sent to the core so far end on a frame boundary, so a whole frame can go next. */
  const atBoundary = (): boolean => collecting === undefined && skip === 0 && head.byteLength === 0;

  /**
   * The frames that waited for this run or kill go to the core: now, when what the client sent ends on a frame
   * boundary, or else once the frame it is partway through has gone by ({@link sendFrames}).
   */
  const release = (key: string): void => {
    if ([...pending.values()].includes(key)) return;
    const frames = held.get(key);
    held.delete(key);
    if (frames === undefined) return;
    if (!atBoundary()) {
      released.push(...frames);
      return;
    }
    for (const frame of frames) {
      core.send(frame).catch(() => core.close());
    }
  };

  const releaseAll = (): void => {
    pending.clear();
    for (const key of held.keys()) release(key);
  };

  /** Whether this request frame waits for an earlier one; records the runs that start a named terminal, and the kills. */
  const holds = (payload: Uint8Array, frame: Uint8Array): boolean => {
    const request = down === "off" ? undefined : rpcOf(payload);
    if (request === undefined || request.id === undefined || request.id === null) return false;
    if (request.method === "terminal.run") {
      const address = addressOfRun(request.params);
      if (address !== undefined) pending.set(JSON.stringify(request.id), `run ${address}`);
      return false;
    }
    const terminal = field(request.params, "terminal");
    if (typeof terminal !== "string") return false;
    if (request.method === "terminal.kill") {
      pending.set(JSON.stringify(request.id), `kill ${terminal}`);
      return false;
    }
    if (request.method !== "terminal.attach" && request.method !== "terminal.rm") return false;
    const key = `${request.method === "terminal.attach" ? "run" : "kill"} ${terminal}`;
    if (![...pending.values()].includes(key)) return false;
    held.set(key, [...(held.get(key) ?? []), frame]);
    return true;
  };

  /** The frame as it goes to the core: a run's frame with home as its cwd (#3040) and its token; else the frame itself. */
  const tokened = (frame: Uint8Array): Uint8Array => {
    if (down === "off") return frame;
    const original = frame.subarray(HEADER_BYTES);
    const homed = home === undefined ? undefined : runInHome(original, home);
    const payload = tokens?.rewrite(homed ?? original) ?? homed;
    return payload === undefined ? frame : encodeFrame(RPC_CHANNEL, FrameKind.Data, payload);
  };

  /** A whole request frame: passed on (with its token), unless it waits for an earlier one. */
  const requestFrame = (frame: Uint8Array, out: Uint8Array[]): void => {
    const sent = tokened(frame);
    if (!holds(sent.subarray(HEADER_BYTES), sent)) out.push(sent);
  };

  /**
   * Passes every byte on as it comes, in order, except a request frame (channel 0, data), which is read whole first so
   * one that waits for an earlier request can be kept back (and a run can carry its token). A frame whose header arrives
   * split is passed on without a look, so no byte ever waits here for a header to complete; such a run carries no token.
   * In the gateway every header comes whole: withoutLateInput has put it together.
   */
  const sendFrames = (bytes: Uint8Array, framedFrom = 0): Promise<void> => {
    const out: Uint8Array[] = [];
    let at = framedFrom;
    let runStart = 0;
    const passUpTo = (end: number): void => {
      if (end > runStart) out.push(bytes.subarray(runStart, end));
      runStart = end;
    };
    /** Released frames go out at the first frame boundary, right after the frame they would have split. */
    const flushReleased = (): void => {
      if (released.length === 0 || !atBoundary()) return;
      passUpTo(at);
      out.push(...released);
      released = [];
    };
    while (at < bytes.byteLength) {
      flushReleased();
      if (collecting !== undefined) {
        const take = Math.min(need, bytes.byteLength - at);
        collecting.push(bytes.slice(at, at + take));
        need -= take;
        at += take;
        runStart = at;
        if (need === 0) {
          const frame = joinedAll(collecting, collectingBytes);
          collecting = undefined;
          requestFrame(frame, out);
        }
      } else if (skip > 0) {
        const take = Math.min(skip, bytes.byteLength - at);
        skip -= take;
        at += take;
      } else if (head.byteLength === 0 && bytes.byteLength - at >= HEADER_BYTES) {
        const view = new DataView(bytes.buffer, bytes.byteOffset + at, HEADER_BYTES);
        const length = view.getUint32(5, true);
        if (length > MAX_PAYLOAD_BYTES) {
          // No frame hc would read: from here every byte passes on untouched, so hc fails the stream as it would
          // without this wrapper, and nothing is buffered waiting for the frame's end.
          up = "off";
          pending.clear();
          for (const frames of held.values()) released.push(...frames);
          held.clear();
          flushReleased();
          break;
        }
        if (view.getUint32(0, true) !== RPC_CHANNEL || view.getUint8(4) !== FrameKind.Data) {
          at += HEADER_BYTES;
          skip = length;
          continue;
        }
        const end = at + HEADER_BYTES + length;
        if (end > bytes.byteLength) {
          passUpTo(at);
          collecting = [];
          collectingBytes = HEADER_BYTES + length;
          need = collectingBytes;
        } else {
          const frame = bytes.subarray(at, end);
          const sent = tokened(frame);
          const waits = holds(sent.subarray(HEADER_BYTES), sent === frame ? frame.slice() : sent);
          if (waits || sent !== frame) {
            passUpTo(at);
            if (!waits) out.push(sent);
            runStart = end;
          }
          at = end;
        }
      } else {
        const take = Math.min(HEADER_BYTES - head.byteLength, bytes.byteLength - at);
        head = joined(head, bytes.slice(at, at + take));
        at += take;
        if (head.byteLength === HEADER_BYTES) {
          skip = new DataView(head.buffer, head.byteOffset, HEADER_BYTES).getUint32(5, true);
          head = new Uint8Array(0);
        }
      }
    }
    flushReleased();
    passUpTo(up === "off" ? bytes.byteLength : at);
    return Promise.all(out.map((chunk) => core.send(chunk))).then(() => undefined);
  };

  /** Plain lines pass on at once; once the framed hello has gone by, what follows it goes through `sendFrames`. */
  const send = (bytes: Uint8Array): Promise<void> => {
    if (up === "frames") return sendFrames(bytes);
    if (up === "off") return core.send(bytes);
    const before = upLines.byteLength;
    const scan = scanLines(joined(upLines, bytes), isFramedHello);
    up = scan.mode;
    upLines = scan.mode === "lines" ? scan.rest : new Uint8Array(0);
    if (scan.mode === "off") releaseAll();
    if (scan.framedAt === undefined) return core.send(bytes);
    return sendFrames(bytes, scan.framedAt - before);
  };

  /** Looks at what the core sends for the replies to the runs and kills being waited on; the bytes go on as they came. */
  const watch = (bytes: Uint8Array): void => {
    let framed = bytes;
    if (down === "lines") {
      const buffer = joined(downRest, bytes);
      const scan = scanLines(buffer, isFramedReply);
      down = scan.mode;
      downRest = scan.mode === "lines" ? scan.rest : new Uint8Array(0);
      if (scan.framedAt === undefined) {
        if (down === "off") releaseAll();
        return;
      }
      framed = buffer.subarray(scan.framedAt);
    }
    if (down !== "frames") return;
    let frames;
    try {
      frames = downFrames.push(framed);
    } catch {
      // Not frames hc would send: stop looking, and hold nothing back from here on.
      down = "off";
      releaseAll();
      return;
    }
    for (const frame of frames) {
      if (pending.size === 0 && tokens?.waiting !== true) continue;
      if (frame.channel !== RPC_CHANNEL || frame.kind !== FrameKind.Data) continue;
      tokens?.answered(frame.payload);
      const reply = rpcOf(frame.payload);
      if (reply === undefined || reply.method !== undefined || reply.id === undefined) continue;
      const id = JSON.stringify(reply.id);
      const key = pending.get(id);
      if (key === undefined) continue;
      pending.delete(id);
      release(key);
    }
  };

  return {
    send: (bytes) => (closed ? core.send(bytes) : send(bytes)),
    onClose: (handler) => core.onClose(handler),
    close: () => {
      closed = true;
      held.clear();
      released = [];
      pending.clear();
      core.close();
    },
    onData(handler: DataHandler) {
      core.onData((bytes) => {
        if (!closed) watch(bytes);
        return handler(bytes);
      });
    },
  };
}
