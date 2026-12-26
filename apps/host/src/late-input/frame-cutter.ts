import { HEADER_BYTES } from "@doriface/protocol";
import { joined } from "../rpc-lines.ts";

export interface FrameHead {
  readonly channel: number;
  readonly kind: number;
  readonly length: number;
}

/** `whole`: the frame is read to its end first. Bytes: they go out in the frame's place, none to drop it. */
export type Verdict = "pass" | "whole" | Uint8Array;

const EMPTY = new Uint8Array(0);

const headAt = (view: DataView, at: number): FrameHead => ({
  channel: view.getUint32(at, true),
  kind: view.getUint8(at + 4),
  length: view.getUint32(at + 5, true),
});

/** Goes through a stream of frames as it comes, and passes on, drops or replaces each frame by its header. */
export class FrameCutter {
  readonly #judge: (head: FrameHead) => Verdict;
  readonly #whole: (head: FrameHead, frame: Uint8Array) => Uint8Array;
  readonly #between: () => readonly Uint8Array[];
  #running: FrameHead | undefined;
  #header: Uint8Array = EMPTY;
  #left = 0;
  #fate: "pass" | "drop" | FrameHead = "pass";
  #collected: Uint8Array = EMPTY;

  /** `whole` gives what goes out for a frame judged so, `between` the frames to put in before the next one begins. */
  constructor(
    judge: (head: FrameHead) => Verdict,
    whole: (head: FrameHead, frame: Uint8Array) => Uint8Array,
    between: () => readonly Uint8Array[] = () => [],
  ) {
    this.#judge = judge;
    this.#whole = whole;
    this.#between = between;
  }

  /** The frame whose rest is still to come. */
  get running(): FrameHead | undefined {
    return this.#left > 0 ? this.#running : undefined;
  }

  /** Whether what went out so far ends with a whole frame, so that another can go next. */
  get betweenFrames(): boolean {
    return this.#left === 0 || this.#fate !== "pass";
  }

  push(bytes: Uint8Array): readonly Uint8Array[] {
    const out: Uint8Array[] = [];
    // One for all headers in these bytes: a core sends thousands of small frames a second.
    const here = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let at = 0;
    /** Where the bytes that pass unchanged, and are not in `out` yet, begin. */
    let from = 0;
    const cutTo = (next: number): void => {
      if (at > from) out.push(bytes.subarray(from, at));
      from = next;
    };
    while (at < bytes.byteLength) {
      if (this.#left > 0) {
        const end = Math.min(at + this.#left, bytes.byteLength);
        if (this.#fate !== "pass") cutTo(end);
        if (typeof this.#fate === "object") this.#collect(bytes.subarray(at, end), end - at, out);
        else this.#left -= end - at;
        at = end;
        continue;
      }
      if (this.#header.byteLength === 0) {
        const between = this.#between();
        if (between.length > 0) {
          cutTo(at);
          out.push(...between);
        }
      }
      const inPlace = this.#header.byteLength === 0 && bytes.byteLength - at >= HEADER_BYTES;
      const end = Math.min(at + HEADER_BYTES - this.#header.byteLength, bytes.byteLength);
      let header: Uint8Array = EMPTY;
      if (!inPlace) {
        header = joined(this.#header, bytes.subarray(at, end));
        cutTo(end);
        if (header.byteLength < HEADER_BYTES) {
          this.#header = header.slice();
          return out;
        }
        this.#header = EMPTY;
      }
      const head = inPlace ? headAt(here, at) : headAt(new DataView(header.buffer, header.byteOffset, HEADER_BYTES), 0);
      this.#running = head;
      const verdict = this.#judge(head);
      this.#left = head.length;
      if (verdict === "pass") {
        this.#fate = "pass";
        if (!inPlace) out.push(header);
        at = end;
        continue;
      }
      if (inPlace) cutTo(end);
      at = end;
      if (verdict === "whole") {
        this.#fate = head;
        this.#collected = new Uint8Array(HEADER_BYTES + head.length);
        this.#collected.set(inPlace ? bytes.subarray(at - HEADER_BYTES, at) : header);
        if (head.length === 0) this.#collect(EMPTY, 0, out);
      } else {
        this.#fate = "drop";
        if (verdict.byteLength > 0) out.push(verdict);
      }
    }
    cutTo(at);
    return out;
  }

  #collect(part: Uint8Array, size: number, out: Uint8Array[]): void {
    if (typeof this.#fate !== "object") return;
    this.#collected.set(part, this.#collected.byteLength - this.#left);
    this.#left -= size;
    if (this.#left > 0) return;
    const instead = this.#whole(this.#fate, this.#collected);
    if (instead.byteLength > 0) out.push(instead);
    this.#collected = EMPTY;
  }
}
