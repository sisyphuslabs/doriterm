import { type HcConnection, PUT_CHUNKS_FEATURE } from "@doriface/client";
import { HcRpcError, machineOf } from "@doriface/protocol";
import { base64Of } from "./paste-files.ts";

/** The first piece: small enough to cross a slow line in a fraction of a second. A file up to this size goes whole. */
export const FIRST_PIECE_BYTES = 64 << 10;
/** The largest piece: as base64 in its call it still fits the relay's 512 KiB window, so it takes one round trip. */
export const MAX_PIECE_BYTES = 368 << 10;
export const MIN_PIECE_BYTES = 4 << 10;
/** How long one piece may hold the line: a key typed meanwhile waits at most about this (#5063). */
const PIECE_MS = 350;

/**
 * How long one call may go unanswered before its file is given up, so the files behind it do not wait for ever: the
 * minute a dropped session has to come back, half a minute more, and its bytes on the slowest line a piece is made for.
 */
const answerWithin = (bytes: number): { readonly timeoutMs: number } => ({
  timeoutMs: 90_000 + (bytes / MIN_PIECE_BYTES) * PIECE_MS,
});

/**
 * The next piece's size, by the rule herdr-core has between cores (`put::next_piece`): what the last one showed the
 * line carries in {@link PIECE_MS}, at most twice the last. `roundTripMs` is the quickest answer so far, so the rest of
 * `tookMs` was sending.
 */
export function nextPiece(size: number, tookMs: number, roundTripMs: number): number {
  const sendingMs = Math.max(1, tookMs - roundTripMs);
  const carried = Math.floor((size * PIECE_MS) / sendingMs);
  return Math.max(MIN_PIECE_BYTES, Math.min(MAX_PIECE_BYTES, size * 2, carried));
}

export type PieceCalls = Pick<HcConnection, "call" | "callByName" | "closed" | "features">;

export interface PutFile {
  readonly terminal: string;
  readonly name: string;
  readonly bytes: Uint8Array;
}

/** Each connection's latest piece: the next one, of whichever file, goes once it is answered. */
const lanes = new WeakMap<PieceCalls, Promise<void>>();
const over = (): void => undefined;

function inTurn<T>(connection: PieceCalls, send: () => Promise<T>): Promise<T> {
  const sent = (lanes.get(connection) ?? Promise.resolve()).then(send);
  lanes.set(connection, sent.then(over, over));
  return sent;
}

const newTransfer = (): string => {
  const random = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(random, (byte) => byte.toString(16).padStart(2, "0")).join("");
};

/**
 * Puts one file beside its terminal and resolves to where it landed. A core that takes pieces gets them one at a time,
 * so typing never waits behind a whole file, and what is on the way always fits what a session keeps for a reconnect.
 * The file appears there only with the last call, which `lastCall` announces: a send that fails before it sent nothing.
 *
 * A call that is not answered in time fails its file, and the next file goes on.
 *
 * It goes whole, in one call, to a core without pieces, to a terminal on another machine (the core takes pieces only
 * for its own) and when the core has no room for one more transfer.
 */
export async function putFile(
  connection: PieceCalls,
  file: PutFile,
  lastCall: () => void,
  options: { signal?: AbortSignal; progress?: (fraction: number) => void } = {},
): Promise<string> {
  const { terminal, name, bytes } = file;
  const whole = async (limit = {}): Promise<string> => {
    options.signal?.throwIfAborted();
    // Older and remote cores need one string. Yield between blocks, aligned to three
    // bytes so only the final block has base64 padding.
    const block = 96 << 10;
    let data = "";
    for (let offset = 0; offset < bytes.length; offset += block) {
      if (offset > 0) {
        // oxlint-disable-next-line no-await-in-loop -- let input and cancellation run between blocks
        await new Promise<void>((resume) => setTimeout(resume, 0));
        options.signal?.throwIfAborted();
      }
      data += base64Of(bytes.subarray(offset, offset + block));
    }
    lastCall();
    return (await connection.call("terminal.put", { terminal, name, data }, limit)).path;
  };
  const wholeInTurn = () => inTurn(connection, () => whole(answerWithin(bytes.byteLength)));
  if (!connection.features.has(PUT_CHUNKS_FEATURE) || machineOf(terminal) !== undefined) return whole();
  if (bytes.byteLength <= FIRST_PIECE_BYTES) return wholeInTurn();

  options.signal?.throwIfAborted();
  const transfer = newTransfer();
  let begun = false;
  let aborted = false;
  const abort = () => {
    // The core drops partial files itself on connection loss.
    if (aborted || connection.closed) return;
    aborted = true;
    connection.callByName("terminal.put_abort", { transfer }).catch(() => undefined);
  };
  const begunAt = performance.now();
  try {
    await connection.callByName(
      "terminal.put_begin",
      { terminal, name, bytes: bytes.byteLength, transfer },
      answerWithin(0),
    );
    begun = true;
    options.signal?.throwIfAborted();
    options.signal?.addEventListener("abort", abort, { once: true });
    let roundTripMs = performance.now() - begunAt;
    let size = FIRST_PIECE_BYTES;
    for (let offset = 0; offset < bytes.byteLength;) {
      const piece = bytes.subarray(offset, offset + size);
      const params = { transfer, offset, data: base64Of(piece) };
      // oxlint-disable-next-line no-await-in-loop -- the core refuses a piece that overtakes the one before it
      const tookMs = await inTurn(connection, async () => {
        options.signal?.throwIfAborted();
        const sentAt = performance.now();
        await connection.callByName("terminal.put_chunk", params, answerWithin(piece.byteLength));
        return performance.now() - sentAt;
      });
      options.signal?.throwIfAborted();
      roundTripMs = Math.min(roundTripMs, tookMs);
      size = nextPiece(size, tookMs, roundTripMs);
      offset += piece.byteLength;
      options.progress?.(offset / bytes.byteLength);
    }
    options.signal?.throwIfAborted();
    lastCall();
    return (await connection.callByName("terminal.put_finish", { transfer }, answerWithin(0))).path;
  } catch (error) {
    if (!begun && error instanceof HcRpcError && error.kind === "unavailable") return wholeInTurn();
    abort();
    throw error;
  } finally {
    options.signal?.removeEventListener("abort", abort);
  }
}
