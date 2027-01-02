import { browserPngDecoder, type TerminalDecoder } from "./png-decoder.ts";
import {
  ESC,
  APC_INTRODUCER,
  ST_FINAL,
  SEMICOLON,
  CAN,
  SUB,
  INTRODUCER,
  MAX_PNG_BYTES,
  MAX_PAYLOAD_BYTES,
  MAX_CONTROL_BYTES,
  latin1,
  ascii,
  NOTHING,
  payloadEnd,
  concat,
  fromBase64,
  inflateCapped,
  type Keys,
  parseKeys,
  carriesPng,
  isContinuation,
  command,
} from "./kitty-commands.ts";
import { type Decoded, type DirectRgba, KittyOutput, type Slot } from "./kitty-output.ts";

/** A PNG transmission being received: its first command's keys, and its payload so far, in parts. */
interface Transmission {
  readonly keys: Keys;
  readonly control: string;
  readonly parts: Uint8Array[];
  size: number;
  readonly slot: Slot;
}

/**
 * Where the transcoder is in a graphics command: reading its keys; holding the payload of a PNG; passing a command it
 * leaves alone straight on; or dropping the rest of one it gave up on.
 */
type Mode = "text" | "control" | "payload" | "pass" | "drop";

/**
 * Turns Kitty graphics commands carrying a PNG, which the WebAssembly Ghostty engine refuses ("unsupported format"),
 * into the same commands carrying raw RGBA, which it draws. See #280.
 *
 * Terminal output is untrusted, so everything held is bounded: other commands stream straight through once their keys
 * are read; a PNG's payload is held only up to MAX_PAYLOAD_BYTES and inflates only up to MAX_PNG_BYTES; and anything
 * other than its next chunk (text included) ends a PNG still arriving in chunks, which is then dropped. Output waits
 * only behind a complete PNG while it decodes, so the image keeps its place.
 */
export class KittyPngTranscoder {
  readonly #out: KittyOutput;
  readonly #decode: TerminalDecoder;
  #mode: Mode = "text";
  /** The start of a graphics command's introducer, split from its end at a write's end. */
  #prefix: Uint8Array = NOTHING;
  /** The command's bytes up to its keys' end, for passing it on unchanged. */
  #head: Uint8Array[] = [];
  #control = "";
  /** The keys of the command whose payload is being held or dropped. */
  #keys: Keys = new Map();
  /** The write ended on an ESC inside a command: the next byte says whether it ended the command. */
  #escape = false;
  /** A PNG still arriving in chunks. */
  #png: Transmission | null = null;
  /** The chunks still to come of a PNG that was dropped are dropped too. */
  #dropping = false;
  #epoch = 0;

  constructor(
    write: (bytes: Uint8Array) => void,
    decode: TerminalDecoder = browserPngDecoder,
    direct: DirectRgba = () => null,
  ) {
    this.#out = new KittyOutput(write, direct);
    this.#decode = decode;
  }

  /** Forgets everything held: the stream it came from is gone (an attach replay redraws the screen). */
  reset(): void {
    this.#epoch += 1;
    this.#out.reset();
    this.#mode = "text";
    this.#prefix = NOTHING;
    this.#head = [];
    this.#control = "";
    this.#escape = false;
    this.#png = null;
    this.#dropping = false;
  }

  push(input: Uint8Array | string): void {
    let data = typeof input === "string" ? ascii.encode(input) : input;
    if (data.byteLength === 0) return;
    let at = 0;
    if (this.#escape) {
      this.#escape = false;
      if (data[0] === ST_FINAL) {
        this.#ended(true);
        at = 1;
      } else {
        this.#ended(false);
        this.#prefix = Uint8Array.of(ESC);
      }
    }
    if (this.#prefix.byteLength > 0) {
      data = concat([this.#prefix, data.subarray(at)]);
      at = 0;
      this.#prefix = NOTHING;
    }
    while (at < data.byteLength) at = this.#mode === "text" ? this.#text(data, at) : this.#inCommand(data, at);
  }

  #text(data: Uint8Array, from: number): number {
    for (let at = data.indexOf(ESC, from); at >= 0; at = data.indexOf(ESC, at + 1)) {
      // Colored output holds an escape every few words, almost none of them an APC.
      if (at + 1 < data.byteLength && data[at + 1] !== APC_INTRODUCER) continue;
      const rest = data.subarray(at, at + 3);
      if (!rest.every((byte, index) => byte === INTRODUCER[index])) continue;
      this.#emitText(data.subarray(from, at));
      if (rest.byteLength < 3) {
        this.#prefix = rest.slice();
        return data.byteLength;
      }
      this.#mode = "control";
      this.#head = [INTRODUCER];
      this.#control = "";
      return at + 3;
    }
    this.#emitText(data.subarray(from));
    return data.byteLength;
  }

  /** Reads a command up to its end or the write's: its keys, then its payload, as its mode says. */
  #inCommand(data: Uint8Array, from: number): number {
    let at = from;
    if (this.#mode === "control") {
      while (at < data.byteLength) {
        const byte = data[at];
        if (byte === ESC || byte === CAN || byte === SUB || byte === SEMICOLON) break;
        at += 1;
      }
    } else {
      at = payloadEnd(data, from);
    }
    this.#take(data.subarray(from, at));
    if (at >= data.byteLength) return at;
    const byte = data[at];
    if (byte === SEMICOLON) {
      if (this.#mode === "control") {
        this.#head.push(data.subarray(at, at + 1).slice());
        this.#keysRead(true);
      } else this.#take(data.subarray(at, at + 1));
      return at + 1;
    }
    if (byte !== ESC) {
      this.#ended(false);
      return at;
    }
    if (at + 1 >= data.byteLength) {
      this.#escape = true;
      return data.byteLength;
    }
    if (data[at + 1] === ST_FINAL) {
      this.#ended(true);
      return at + 2;
    }
    this.#ended(false);
    return at;
  }

  /** The bytes of the current command between its markers, by mode. */
  #take(bytes: Uint8Array): void {
    if (bytes.byteLength === 0) return;
    if (this.#mode === "control") {
      this.#head.push(bytes.slice());
      this.#control += latin1.decode(bytes);
      if (this.#control.length > MAX_CONTROL_BYTES) this.#keysRead(false);
    } else if (this.#mode === "pass") this.#out.emit(bytes);
    else if (this.#mode === "payload") this.#hold(bytes);
  }

  /** The command's keys are read (`whole`), or ran on too long to be: decides what becomes of the command. */
  #keysRead(whole: boolean): void {
    const keys = whole ? parseKeys(this.#control) : new Map<string, string>();
    this.#keys = keys;
    const held = this.#png;
    if (whole && (this.#dropping || held !== null) && isContinuation(keys)) {
      this.#mode = held === null ? "drop" : "payload";
      this.#head = [];
      return;
    }
    this.#interrupt();
    this.#dropping = false;
    if (whole && carriesPng(keys)) {
      this.#png = { keys, control: this.#control, parts: [], size: 0, slot: this.#out.wait() };
      this.#mode = "payload";
      this.#head = [];
      return;
    }
    this.#mode = "pass";
    this.#out.emit(concat(this.#head));
    this.#head = [];
  }

  #hold(bytes: Uint8Array): void {
    const png = this.#png;
    if (png === null) return;
    png.size += bytes.byteLength;
    if (png.size > MAX_PAYLOAD_BYTES) {
      this.#drop(png);
      this.#mode = "drop";
      return;
    }
    png.parts.push(bytes.slice());
  }

  /** The command ended, with its ST (`terminated`) or cut off by an ESC, CAN or SUB that is not part of it. */
  #ended(terminated: boolean): void {
    const mode = this.#mode;
    this.#mode = "text";
    if (mode === "control") {
      // Keys with no payload: decided like any command, then ended.
      this.#keysRead(true);
      this.#ended(terminated);
      return;
    }
    if (mode === "pass") {
      if (terminated) this.#out.emit(ascii.encode("\u001b\\"));
      return;
    }
    const more = this.#keys.get("m") === "1";
    if (mode === "drop") {
      this.#dropping = terminated && more;
      return;
    }
    const png = this.#png;
    if (png === null) return;
    if (!terminated) this.#drop(png);
    else if (!more) {
      this.#png = null;
      void this.#settleDecoded(png);
    }
  }

  /** A PNG still arriving in chunks ends when anything but its next chunk arrives: it was never whole, and its late chunks are dropped. */
  #interrupt(): void {
    const png = this.#png;
    if (png === null) return;
    this.#drop(png);
    this.#dropping = true;
  }

  #drop(png: Transmission): void {
    if (this.#png === png) this.#png = null;
    this.#out.settle(png.slot, NOTHING);
  }

  async #settleDecoded(png: Transmission): Promise<void> {
    const epoch = this.#epoch;
    const bytes = await this.#transcode(png);
    if (epoch === this.#epoch) this.#out.settle(png.slot, bytes);
  }

  /**
   * The PNG decoded, to go on as RGBA; or, if it does not decode, the command unchanged, so the engine still answers
   * it. A compressed one that does not inflate within the cap is dropped instead, so the engine never inflates it
   * either.
   */
  async #transcode(png: Transmission): Promise<Uint8Array | Decoded> {
    const payload = latin1.decode(concat(png.parts));
    const compressed = png.keys.get("o") === "z";
    let data = fromBase64(payload);
    if (data !== null && compressed) data = await inflateCapped(data, MAX_PNG_BYTES);
    if (data === null) return compressed ? NOTHING : unchanged(png, payload);
    const image = data.byteLength > MAX_PNG_BYTES ? null : await this.#decode(data);
    if (image !== null) return { keys: png.keys, image };
    return compressed ? NOTHING : unchanged(png, payload);
  }

  /** Output that is not a graphics command ends a PNG still arriving in chunks, then goes out in order. */
  #emitText(bytes: Uint8Array): void {
    if (bytes.byteLength === 0) return;
    this.#interrupt();
    this.#out.emit(bytes);
  }
}

/** The PNG's command as it came, in one piece: its first keys without `m`, and its whole payload. */
function unchanged(png: Transmission, payload: string): Uint8Array {
  const control = png.control
    .split(",")
    .filter((pair) => !pair.startsWith("m="))
    .join(",");
  return ascii.encode(command(control, payload));
}
