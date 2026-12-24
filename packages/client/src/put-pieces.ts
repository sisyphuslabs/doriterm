import type { PutResult } from "@doriface/protocol";

/**
 * A core that takes a put in pieces lists this in its hello. Its calls are not in the vendored hc schema, whose hc is
 * older, so they are typed here; its schema/README.md documents them for every framed client.
 */
export const PUT_CHUNKS_FEATURE = "put_chunks";

export interface PutPieceMethods {
  readonly "terminal.put_begin": { readonly transfer: string };
  readonly "terminal.put_chunk": { readonly bytes: number };
  readonly "terminal.put_finish": PutResult;
  readonly "terminal.put_abort": object;
}

export type PutPieceMethod = keyof PutPieceMethods;

/** Each waits by design: a piece rides out a reconnect with the session it was sent on. */
export const PUT_PIECE_METHODS: readonly PutPieceMethod[] = [
  "terminal.put_begin",
  "terminal.put_chunk",
  "terminal.put_finish",
  "terminal.put_abort",
];
