// A port of bunshin's packages/machine-sdk/src/handlers-terminal-buffer.ts: the first HEAD_CAPACITY
// bytes ever written plus the newest TAIL_CAPACITY bytes in a fixed ring, and a total cursor.

export const HEAD_CAPACITY = 4_096;
export const TAIL_CAPACITY = 57_344;

export type RetainedView = {
  readonly head: Uint8Array;
  readonly tail: Uint8Array;
  readonly totalBytes: number;
  readonly omittedBytes: number;
  /** Absolute offset of the first byte of `tail` whenever bytes were omitted. */
  readonly tailOffset: number;
};

export class TerminalBufferCursorError extends Error {
  readonly kind: "cursor_past_end" | "replay_gap";

  constructor(kind: "cursor_past_end" | "replay_gap", message: string) {
    super(message);
    this.name = "TerminalBufferCursorError";
    this.kind = kind;
  }
}

export class TerminalHeadTailBuffer {
  private readonly head = new Uint8Array(HEAD_CAPACITY);
  private headLength = 0;
  private readonly tail = new Uint8Array(TAIL_CAPACITY);
  private tailStart = 0;
  private tailLength = 0;
  private total = 0;

  append(bytes: Uint8Array): void {
    if (bytes.byteLength === 0) return;
    const taken = bytes.subarray(0, HEAD_CAPACITY - this.headLength);
    this.head.set(taken, this.headLength);
    this.headLength += taken.byteLength;
    this.pushTail(bytes);
    this.total += bytes.byteLength;
  }

  view(): RetainedView {
    const tailOffset = this.total - this.tailLength;
    const tail = this.retainedTail(Math.max(0, this.headLength - tailOffset));
    return {
      head: this.head.slice(0, this.headLength),
      tail,
      totalBytes: this.total,
      omittedBytes: this.total - this.headLength - tail.byteLength,
      tailOffset,
    };
  }

  private pushTail(bytes: Uint8Array): void {
    if (bytes.byteLength >= TAIL_CAPACITY) {
      this.tail.set(bytes.subarray(bytes.byteLength - TAIL_CAPACITY));
      this.tailStart = 0;
      this.tailLength = TAIL_CAPACITY;
      return;
    }
    const end = (this.tailStart + this.tailLength) % TAIL_CAPACITY;
    const firstRun = Math.min(bytes.byteLength, TAIL_CAPACITY - end);
    this.tail.set(bytes.subarray(0, firstRun), end);
    this.tail.set(bytes.subarray(firstRun), 0);
    const length = this.tailLength + bytes.byteLength;
    if (length > TAIL_CAPACITY) {
      this.tailStart = (this.tailStart + length - TAIL_CAPACITY) % TAIL_CAPACITY;
      this.tailLength = TAIL_CAPACITY;
    } else {
      this.tailLength = length;
    }
  }

  private retainedTail(skip: number): Uint8Array {
    const length = this.tailLength - skip;
    const bytes = new Uint8Array(Math.max(0, length));
    if (length <= 0) return bytes;
    const start = (this.tailStart + skip) % TAIL_CAPACITY;
    const firstRun = Math.min(length, TAIL_CAPACITY - start);
    bytes.set(this.tail.subarray(start, start + firstRun));
    bytes.set(this.tail.subarray(0, length - firstRun), firstRun);
    return bytes;
  }
}

export const viewOf = (head: Uint8Array, tail: Uint8Array, totalBytes: number): RetainedView => ({
  head,
  tail,
  totalBytes,
  omittedBytes: totalBytes - head.byteLength - tail.byteLength,
  tailOffset: totalBytes - tail.byteLength,
});

export const textAfter = (view: RetainedView, cursor?: number): string => {
  if (cursor === undefined) return decode(join(view.head, view.tail));
  if (cursor > view.totalBytes) {
    throw new TerminalBufferCursorError(
      "cursor_past_end",
      `lastSeq ${cursor} is past totalBytes ${view.totalBytes}`,
    );
  }
  if (cursor === view.totalBytes) return "";
  if (view.omittedBytes > 0 && cursor < view.tailOffset) {
    throw new TerminalBufferCursorError(
      "replay_gap",
      `lastSeq ${cursor} is no longer retained; replay is available from ${view.tailOffset}`,
    );
  }
  if (view.omittedBytes === 0) return decode(join(view.head, view.tail).subarray(cursor));
  return decode(view.tail.subarray(cursor - view.tailOffset));
};

const join = (head: Uint8Array, tail: Uint8Array): Uint8Array => {
  const joined = new Uint8Array(head.byteLength + tail.byteLength);
  joined.set(head);
  joined.set(tail, head.byteLength);
  return joined;
};

// TextDecoder is lossy by default: a byte that is not UTF-8 becomes U+FFFD, as Rust's from_utf8_lossy.
const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
