import {
  encodeFrame,
  FrameKind,
  HEADER_BYTES,
  HOST_CLOCK_DOC,
  type HostClock,
  INPUT_LATE_MS,
  INPUT_MARK_KIND,
  INPUT_PIECE_BYTES,
  type InputMark,
  LATE_INPUT_REASON,
  type LateInput,
  markedCore,
  readInputMark,
  RPC_CHANNEL,
} from "@doriface/protocol";
import { uptime } from "node:os";
import type { DataHandler, Link } from "../link.ts";
import { field, isFramedHello, isFramedReply, joined, type Mode, type Rpc, rpcOf, scanLines } from "../rpc-lines.ts";
import { FrameCutter, type FrameHead, type Verdict } from "./frame-cutter.ts";
import { Stalls } from "./stalls.ts";

/** Input from further ahead than this cannot be from this clock as it runs now: its age is unknown. */
const AHEAD_MS = 2_000;
/** A read of the clock is shorter, and so is any mark. */
const SMALL_FRAME_BYTES = 512;

const NOTHING: readonly Uint8Array[] = [];
const LF = 0x0a;
const EMPTY = new Uint8Array(0);
const encoder = new TextEncoder();
const json = (channel: number, kind: number, value: unknown): Uint8Array =>
  encodeFrame(channel, kind, encoder.encode(JSON.stringify(value)));

/** One terminal's input on this connection. */
interface Input {
  readonly arrivals: Stalls;
  /** Read, and waiting for the DATA frame it belongs to. */
  mark: InputMark | undefined;
}

/** A read that names a machine goes to that machine, whose own host answers it. */
const isClockRead = (call: Rpc | undefined): boolean =>
  call?.method === "doc.get" && field(call.params, "name") === HOST_CLOCK_DOC && !field(call.params, "on");

/**
 * The time input is judged by, in ms since this computer started. It goes on while the computer sleeps, over a restart
 * of the host, and through every change of the wall clock. It moves in steps of up to a second.
 */
const sinceBoot = (): number => uptime() * 1000;

/**
 * Wraps the link to a core so that what a person typed too long ago is not typed into it any more (#5286): a line that
 * goes silent and comes back delivers it, and only this side can tell. A page that can puts a mark before its input
 * (input-mark.ts), with the time read from this host's clock, and this link:
 *
 * - answers the read of the clock,
 * - takes out the marks for its own core, and passes those for a machine behind it,
 * - ends a terminal's stream on both sides at the first input that is late, and drops all that follows on it.
 *
 * Every other byte passes as it came, input without a mark included.
 */
export function withoutLateInput(core: Link, log: (line: string) => void, clock = sinceBoot): Link {
  let up: Mode = "lines";
  let down: Mode = "lines";
  let upLines: Uint8Array = EMPTY;
  let downLines: Uint8Array = EMPTY;
  /** What a mark for this core names, from the core's answer to the hello. */
  let coreId: string | undefined;
  let deliver: DataHandler | undefined;
  /** What this link says itself, for the next gap between the core's frames. Built then: a clock must be read late. */
  const own: (() => Uint8Array)[] = [];
  const line = new Stalls(INPUT_LATE_MS);
  const inputs = new Map<number, Input>();
  /** The channels whose input was refused. A core gives a number out once, so none of them comes back. */
  const refused = new Set<number>();

  const inputOf = (channel: number): Input => {
    const input = inputs.get(channel) ?? { arrivals: new Stalls(INPUT_LATE_MS), mark: undefined };
    inputs.set(channel, input);
    return input;
  };

  const isLate = (mark: InputMark, { arrivals }: Input, at: number): boolean => {
    if (mark.at - at > AHEAD_MS) return true;
    const stalled = (mark.behindUpload ? line : arrivals).since(mark.at);
    if (mark.paste) return mark.breaks && stalled;
    return mark.behindPaste || mark.behindUpload ? stalled : at - mark.at > INPUT_LATE_MS;
  };

  /** Asked before every frame of the core, and nearly always there is nothing. */
  const words = (): readonly Uint8Array[] => (own.length === 0 ? NOTHING : own.splice(0).map((frame) => frame()));

  /** Sends what this link has to say, if the core's bytes so far end with a whole frame; else it goes before the next. */
  const speak = (): void => {
    if (down === "frames" && fromCore.betweenFrames) for (const bytes of words()) void deliver?.(bytes);
  };

  const say = (frame: () => Uint8Array): void => {
    own.push(frame);
    speak();
  };

  const refuse = (channel: number, mark: InputMark): Uint8Array => {
    log(`terminal input refused: ${Math.round((clock() - mark.at) / 1000)} s old`);
    const reason: LateInput = { reason: LATE_INPUT_REASON, from: mark.n };
    say(() => json(channel, FrameKind.Close, reason));
    refused.add(channel);
    inputs.delete(channel);
    return encodeFrame(channel, FrameKind.Close);
  };

  /** A marked piece, whole: what goes to the core for it. Nothing once its stream was closed while it came in. */
  const typed = (channel: number, piece: Uint8Array): Uint8Array => {
    const input = inputs.get(channel);
    const mark = input?.mark;
    if (input === undefined || mark === undefined) return EMPTY;
    input.mark = undefined;
    return isLate(mark, input, clock()) ? refuse(channel, mark) : piece;
  };

  const judge = ({ channel, kind, length }: FrameHead): Verdict => {
    const small = length <= SMALL_FRAME_BYTES ? "whole" : "pass";
    if (channel === RPC_CHANNEL) return kind === FrameKind.Data ? small : "pass";
    if (refused.has(channel)) return EMPTY;
    if (kind === INPUT_MARK_KIND) return small;
    if (kind === FrameKind.Close) inputs.delete(channel);
    if (kind !== FrameKind.Data && kind !== FrameKind.AutomaticInput) return "pass";
    const input = inputOf(channel);
    const at = clock();
    input.arrivals.arrived(at);
    if (input.mark === undefined || kind !== FrameKind.Data) return "pass";
    // Judged once it is whole: the line can fall silent inside it. A key is whole as it arrives.
    if (length <= INPUT_PIECE_BYTES) return "whole";
    const { mark } = input;
    input.mark = undefined;
    return isLate(mark, input, at) ? refuse(channel, mark) : "pass";
  };

  const read = ({ channel, kind }: FrameHead, frame: Uint8Array): Uint8Array => {
    const payload = frame.subarray(HEADER_BYTES);
    if (channel === RPC_CHANNEL) {
      const call = rpcOf(payload);
      // Without the core's hello this link cannot answer: the core says that it has no such document.
      if (!isClockRead(call) || down === "off") return frame;
      say(() => json(RPC_CHANNEL, FrameKind.Data, clockAnswer(call?.id)));
      return EMPTY;
    }
    if (kind === FrameKind.Data) return typed(channel, frame);
    const mark = readInputMark(payload);
    if (mark === undefined || mark.core !== coreId) return frame;
    inputOf(channel).mark = mark;
    return EMPTY;
  };

  const clockAnswer = (id: unknown): object => {
    const value: HostClock = { v: 1, core: coreId ?? "", now: clock() };
    return { jsonrpc: "2.0", id, result: { name: HOST_CLOCK_DOC, value, version: 1 } };
  };

  const toCore = new FrameCutter(judge, read);
  const fromCore = new FrameCutter(
    ({ channel, kind }) => {
      if (refused.has(channel)) return EMPTY;
      if (kind === FrameKind.Close) inputs.delete(channel);
      return "pass";
    },
    (_, frame) => frame,
    words,
  );

  const send = async (bytes: Uint8Array): Promise<void> => {
    if (up === "off") return core.send(bytes);
    const at = clock();
    line.arrived(at);
    if (up === "lines") {
      const before = upLines.byteLength;
      const scan = scanLines(joined(upLines, bytes), isFramedHello);
      up = scan.mode;
      upLines = scan.rest;
      if (scan.framedAt === undefined) return core.send(bytes);
      const plain = scan.framedAt - before;
      await Promise.all(
        [bytes.subarray(0, plain), ...toCore.push(bytes.subarray(plain))].map((part) => core.send(part)),
      );
      return;
    }
    // The rest of a long frame is input as well: a slow line that never stops has not stood still.
    const { running } = toCore;
    if (running !== undefined) inputs.get(running.channel)?.arrivals.arrived(at);
    await Promise.all(toCore.push(bytes).map((part) => core.send(part)));
  };

  /** What goes on to the client for these bytes of the core; the id of the core is in its answer to the framed hello. */
  const received = (bytes: Uint8Array): Uint8Array => {
    if (down === "off") return bytes;
    if (down === "frames") return fromCore.push(bytes).reduce(joined, EMPTY);
    const before = downLines.byteLength;
    const lines = joined(downLines, bytes);
    const scan = scanLines(lines, isFramedReply);
    down = scan.mode;
    downLines = scan.rest;
    if (scan.framedAt === undefined) return bytes;
    const hello = lines.subarray(0, scan.framedAt - 1);
    const id = field(field(rpcOf(hello.subarray(hello.lastIndexOf(LF) + 1))?.result, "core"), "id");
    coreId = typeof id === "string" ? markedCore(id) : undefined;
    const plain = scan.framedAt - before;
    return fromCore.push(bytes.subarray(plain)).reduce(joined, bytes.subarray(0, plain));
  };

  return {
    send,
    onClose: (handler) => core.onClose(handler),
    close: () => core.close(),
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
