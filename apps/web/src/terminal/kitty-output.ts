import type { TerminalPixels } from "./png-decoder.ts";
import { directHeader, type Keys, rgbaCommand } from "./kitty-commands.ts";

/**
 * Takes a decoded PNG's pixels straight to the engine: `header` is the whole RGBA command (ESC _ G, its keys, ESC \)
 * with no payload, and `pixels` the pixels it declares. Returns the bytes that, written next, carry both; or null, and
 * the command goes as base64 instead.
 */
export type DirectRgba = (header: Uint8Array, pixels: Uint8Array, format: "RGBA" | "BGRX") => Uint8Array | null;

/** A decoded PNG waiting its turn: it becomes its RGBA command only as it is written (#rgba). */
export interface Decoded {
  readonly keys: Keys;
  readonly image: TerminalPixels;
}

/** Output in order; `bytes` is null while the command in it is still decoding. */
export interface Slot {
  bytes: Uint8Array | Decoded | null;
}

/** What the transcoder writes, in order: output waits only behind a command that is still decoding. */
export class KittyOutput {
  readonly #write: (bytes: Uint8Array) => void;
  readonly #direct: DirectRgba;
  #queue: Slot[] = [];

  constructor(write: (bytes: Uint8Array) => void, direct: DirectRgba) {
    this.#write = write;
    this.#direct = direct;
  }

  reset(): void {
    this.#queue = [];
  }

  /** The place of a command still decoding. */
  wait(): Slot {
    const slot: Slot = { bytes: null };
    this.#queue.push(slot);
    return slot;
  }

  emit(bytes: Uint8Array): void {
    if (bytes.byteLength === 0) return;
    if (this.#queue.length === 0) this.#write(bytes);
    else this.#queue.push({ bytes: bytes.slice() });
  }

  settle(slot: Slot, bytes: Uint8Array | Decoded): void {
    slot.bytes = bytes;
    for (let head = this.#queue[0]?.bytes; head != null; head = this.#queue[0]?.bytes) {
      this.#queue.shift();
      const out = head instanceof Uint8Array ? head : this.#rgba(head);
      if (out.byteLength > 0) this.#write(out);
    }
  }

  /**
   * A decoded PNG's RGBA command, made as it is written: the engine takes the pixels straight where it can, and what it
   * hands back is written at once, to it; otherwise they go as base64.
   */
  #rgba({ keys, image }: Decoded): Uint8Array {
    const header = directHeader(keys, image);
    if (header === null) return rgbaCommand(keys, image);
    const bytes = "bgrx" in image ? this.#direct(header, image.bgrx, "BGRX") : this.#direct(header, image.rgba, "RGBA");
    return bytes ?? rgbaCommand(keys, image);
  }
}
