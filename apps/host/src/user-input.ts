import { FrameKind, HEADER_BYTES } from "@doriface/protocol";

/**
 * Whether bytes a viewer sent toward the core show someone at the keyboard. Viewers return `Credit` for every chunk of
 * output they read and `AutomaticInput` for their terminal's own query answers, so a chunk made only of those frames
 * says nothing about a person; anything else (keys, resizes, focus, RPC requests, pre-framing JSON lines, a frame split
 * across chunks) counts as input.
 */
export function isUserInput(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;
  while (offset < bytes.byteLength) {
    if (bytes.byteLength - offset < HEADER_BYTES) return true;
    const kind = view.getUint8(offset + 4);
    if (kind !== FrameKind.Credit && kind !== FrameKind.AutomaticInput) return true;
    offset += HEADER_BYTES + view.getUint32(offset + 5, true);
  }
  return offset !== bytes.byteLength;
}
