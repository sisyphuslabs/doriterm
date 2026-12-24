const ESC = 0x1b;
const SEMICOLON = 0x3b;
const BACKSLASH = 0x5c;
/** `ESC _ dsp;`: how every DSP message begins on the pane's output, as an APC string. */
const INTRODUCER = Uint8Array.of(ESC, 0x5f, 0x64, 0x73, 0x70, SEMICOLON);
/** The longest unfinished APC string the reader keeps waiting on; past it the string is let go, as Tern's terminal does. */
const MAX_STRING_BYTES = 262_144;
/** The most a chunked message may join to before it is dropped. */
const MAX_JOINED_BYTES = 16 * 1024 * 1024;
const PARAMETER = /^[A-Za-z0-9_-]+=[\x21-\x3a\x3c-\x7e]*$/;
const EMPTY = new Uint8Array(0);

/** One DSP message: `ESC _ dsp ; <verb> [; key=value]* ; <body> ESC \`, chunks joined. */
export interface DspMessage {
  readonly verb: string;
  readonly params: Readonly<Record<string, string>>;
  readonly body: string;
  /** Where in the bytes just read the message ended: a flow surface is anchored where its `o` was written. */
  readonly end: number;
}

interface Chunked {
  readonly id: string;
  readonly verb: string;
  readonly params: Readonly<Record<string, string>>;
  readonly bodies: Uint8Array[];
  size: number;
}

function concat(first: Uint8Array, second: Uint8Array): Uint8Array {
  const joined = new Uint8Array(first.byteLength + second.byteLength);
  joined.set(first, 0);
  joined.set(second, first.byteLength);
  return joined;
}

function indexOfIntroducer(data: Uint8Array, from: number): number {
  for (let at = from; at + INTRODUCER.length <= data.length; at += 1) {
    if (data[at] !== ESC) continue;
    if (INTRODUCER.every((byte, offset) => data[at + offset] === byte)) return at;
  }
  return -1;
}

function indexOfTerminator(data: Uint8Array, from: number): number {
  for (let at = from; at + 1 < data.length; at += 1) {
    if (data[at] === ESC && data[at + 1] === BACKSLASH) return at;
  }
  return -1;
}

/** The bytes at the end of `data` that may be the start of an introducer still arriving. */
function introducerPrefixAtEnd(data: Uint8Array, from: number): Uint8Array {
  for (let size = Math.min(INTRODUCER.length - 1, data.length - from); size > 0; size -= 1) {
    const start = data.length - size;
    if (INTRODUCER.slice(0, size).every((byte, offset) => data[start + offset] === byte)) return data.slice(start);
  }
  return EMPTY;
}

const ascii = new TextDecoder("latin1");
const utf8 = new TextDecoder();

/** Splits `verb`, parameters and body at the `;`s: a segment is a parameter only when another `;` follows it. */
function parseString(text: Uint8Array): { verb: string; params: Record<string, string>; body: Uint8Array } {
  const params: Record<string, string> = {};
  const next = (from: number): number => text.indexOf(SEMICOLON, from);
  const verbEnd = next(0);
  if (verbEnd < 0) return { verb: ascii.decode(text), params, body: EMPTY };
  const verb = ascii.decode(text.subarray(0, verbEnd));
  let at = verbEnd + 1;
  for (;;) {
    const end = next(at);
    if (end < 0) break;
    const segment = ascii.decode(text.subarray(at, end));
    if (!PARAMETER.test(segment)) break;
    const equals = segment.indexOf("=");
    params[segment.slice(0, equals)] = segment.slice(equals + 1);
    at = end + 1;
  }
  return { verb, params, body: text.subarray(at) };
}

/**
 * Finds the DSP messages in a pane's output, whole however the bytes were cut into chunks. Everything else in the
 * output, Kitty graphics included, is skipped: the reader only observes, the terminal still receives every byte.
 */
export class DspReader {
  #held: Uint8Array = EMPTY;
  #chunked: Chunked | null = null;

  read(bytes: Uint8Array): DspMessage[] {
    const heldBefore = this.#held.byteLength;
    const data = heldBefore === 0 ? bytes : concat(this.#held, bytes);
    this.#held = EMPTY;
    const messages: DspMessage[] = [];
    let at = 0;
    while (at < data.length) {
      const start = indexOfIntroducer(data, at);
      if (start < 0) {
        this.#held = introducerPrefixAtEnd(data, at);
        break;
      }
      const end = indexOfTerminator(data, start + INTRODUCER.length);
      if (end < 0) {
        if (data.length - start > MAX_STRING_BYTES) {
          at = start + INTRODUCER.length;
          continue;
        }
        this.#held = data.slice(start);
        break;
      }
      const message = this.#join(parseString(data.subarray(start + INTRODUCER.length, end)));
      if (message !== null) messages.push({ ...message, end: end + 2 - heldBefore });
      at = end + 2;
    }
    return messages;
  }

  reset(): void {
    this.#held = EMPTY;
    this.#chunked = null;
  }

  #join({
    verb,
    params,
    body,
  }: {
    verb: string;
    params: Record<string, string>;
    body: Uint8Array;
  }): Omit<DspMessage, "end"> | null {
    const id = params["c"];
    const pending = this.#chunked;
    // Any message but the next chunk of a sequence drops that sequence; the message itself is still handled.
    if (pending !== null && (id !== pending.id || verb !== pending.verb)) this.#chunked = null;
    if (id === undefined) return { verb, params, body: utf8.decode(body) };
    const sequence = this.#chunked ?? { id, verb, params, bodies: [], size: 0 };
    const nextSize = sequence.size + body.byteLength;
    if (nextSize > MAX_JOINED_BYTES) {
      this.#chunked = null;
      return null;
    }
    sequence.bodies.push(body.slice());
    sequence.size = nextSize;
    if (params["m"] === "1") {
      this.#chunked = sequence;
      return null;
    }
    this.#chunked = null;
    const joined = new Uint8Array(sequence.size);
    let offset = 0;
    for (const part of sequence.bodies) {
      joined.set(part, offset);
      offset += part.byteLength;
    }
    return { verb, params: sequence.params, body: utf8.decode(joined) };
  }
}

/** The bytes of one terminal-to-program message: `ESC _ dsp;<verb>;<json> ESC \`. */
export function encodeMessage(verb: "r" | "e", body: unknown): Uint8Array {
  return new TextEncoder().encode(`\x1b_dsp;${verb};${JSON.stringify(body)}\x1b\\`);
}
