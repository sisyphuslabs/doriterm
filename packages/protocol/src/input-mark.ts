/**
 * The mark a page puts right before a DATA frame of a person's input, and the clock it reads the time from (contract
 * v1.15). The host of the computer the terminal runs on takes the mark out and does not type input that is too old. A
 * core knows neither: it ignores the mark, and passes it on to the machine a terminal is on.
 */
import { encodeFrame } from "./frame.ts";

/** The kind of a mark's frame. It is Doriterm's own, far from the numbers herdr-core gives out (`FrameKind`). */
export const INPUT_MARK_KIND = 200;
/** How long after its key was pressed input may still be typed. */
export const INPUT_LATE_MS = 10_000;
/** The most a client puts into one DATA frame of input; a host judges a marked one of up to this once it is whole. */
export const INPUT_PIECE_BYTES = 16 * 1024;
/** The document whose read (`doc.get`) a host answers itself, with {@link HostClock}. No core holds it. */
export const HOST_CLOCK_DOC = "doriface-clock";
/** The `reason` of the CLOSE that ends a terminal's stream whose input came too late. */
export const LATE_INPUT_REASON = "late_input";
/** The reasons of a CLOSE by which a host says that it did not type the input from `from` on. The program runs on. */
export const INPUT_REFUSALS: ReadonlySet<string> = new Set([LATE_INPUT_REASON, "behind_signal"]);

export interface HostClock {
  readonly v: 1;
  /** The id of the core this host stands in front of: what a mark's {@link InputMark.core} names. */
  readonly core: string;
  /** The host's time in ms. It only goes forward, also while the computer sleeps. */
  readonly now: number;
}

/** The payload of a CLOSE for {@link LATE_INPUT_REASON}: `from` is the first input that was not typed. */
export interface LateInput {
  readonly reason: typeof LATE_INPUT_REASON;
  readonly from: number;
}

export interface InputMark {
  /** The core the terminal runs on, by its id. The marks for another core pass a host unread. */
  readonly core: string;
  /** This input's number in its terminal's stream: 0, 1, 2, for keys and pastes together. */
  readonly n: number;
  /** When the key was pressed or the paste was made, in that host's time. */
  readonly at: number;
  readonly paste: boolean;
  /** A paste with a line break: its lines can run as commands. */
  readonly breaks: boolean;
  /** Typed while a paste into the same terminal was still on its way. */
  readonly behindPaste: boolean;
  /** Typed while a file was still on its way, on a line that ends at this host. */
  readonly behindUpload: boolean;
}

/** The first 8 bytes of the core's id, the number, the time and the flags. */
export const INPUT_MARK_BYTES = 8 + 4 + 8 + 1;
const FLAGS = ["paste", "breaks", "behindPaste", "behindUpload"] as const;
const CORE_ID = /^[0-9a-f]{16}/;

/** The part of a core's id a mark carries; undefined for an id no core has. */
export const markedCore = (id: string): string | undefined => CORE_ID.exec(id)?.[0];

export function encodeInputMark(channel: number, mark: InputMark): Uint8Array {
  const core = markedCore(mark.core);
  if (core === undefined) throw new RangeError(`${mark.core} is not a core's id`);
  const payload = new Uint8Array(INPUT_MARK_BYTES);
  const view = new DataView(payload.buffer);
  view.setBigUint64(0, BigInt(`0x${core}`), true);
  view.setUint32(8, mark.n, true);
  view.setFloat64(12, mark.at, true);
  view.setUint8(
    20,
    FLAGS.reduce((bits, flag, at) => (mark[flag] ? bits | (1 << at) : bits), 0),
  );
  return encodeFrame(channel, INPUT_MARK_KIND, payload);
}

/** The mark in a frame's payload, its core as {@link markedCore} names it; undefined for one this version cannot read. */
export function readInputMark(payload: Uint8Array): InputMark | undefined {
  if (payload.byteLength < INPUT_MARK_BYTES) return undefined;
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const at = view.getFloat64(12, true);
  if (!Number.isFinite(at)) return undefined;
  const has = (flag: (typeof FLAGS)[number]): boolean => (view.getUint8(20) & (1 << FLAGS.indexOf(flag))) !== 0;
  return {
    core: view.getBigUint64(0, true).toString(16).padStart(16, "0"),
    n: view.getUint32(8, true),
    at,
    paste: has("paste"),
    breaks: has("breaks"),
    behindPaste: has("behindPaste"),
    behindUpload: has("behindUpload"),
  };
}
