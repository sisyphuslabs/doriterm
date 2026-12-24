import { DspDocument, type DspNode } from "./document.ts";
import { encodeMessage, DspReader, type DspMessage } from "./reader.ts";

export type SurfaceMode = "inline" | "screen" | "flow";

export interface DspSurface {
  readonly id: string;
  readonly mode: SurfaceMode;
  readonly title: string;
  readonly role: string;
  readonly root: DspNode;
  readonly focus: string | null;
}

export interface DspBlob {
  readonly mime: string;
  readonly bytes: Uint8Array;
}

export interface DspFlow {
  readonly id: string;
  readonly rows: number;
  /** The content line the surface sits on: the scrollback's lines, then the grid's, counted from the top. */
  readonly anchor: number;
  readonly root: DspNode;
}

export interface DspView {
  readonly surface: DspSurface | null;
  readonly flows: readonly DspFlow[];
  readonly blobs: ReadonlyMap<string, DspBlob>;
}

export interface DspHost {
  /** Sends a message to the program, as the terminal's own answer rather than anything the person typed. */
  readonly reply: (bytes: Uint8Array) => void;
  readonly size: () => { readonly cols: number; readonly cellWidth: number; readonly cellHeight: number };
  readonly dark: () => boolean;
  /** The content line the cursor is on right now, or null while the grid cannot say. */
  readonly line: () => number | null;
}

interface OpenSurface {
  readonly id: string;
  readonly mode: SurfaceMode;
  readonly title: string;
  readonly role: string;
  readonly listening: boolean;
  readonly document: DspDocument;
  readonly rows: number;
  anchor: number | null;
  closed: boolean;
}

const MODES: ReadonlySet<string> = new Set<SurfaceMode>(["inline", "screen", "flow"]);
const SHELL_PROMPT = Uint8Array.of(0x1b, 0x5d, 0x31, 0x33, 0x33, 0x3b, 0x41);
const EMPTY = new Uint8Array(0);
const MAX_BLOB_BYTES = 16 * 1024 * 1024;
const MAX_BLOBS_BYTES = 128 * 1024 * 1024;
const NO_BLOBS: ReadonlyMap<string, DspBlob> = new Map();
const FLOW_ROWS = 6;
const MAX_FLOW_ROWS = 200;
const MAX_FLOWS = 64;
const NO_SURFACE: DspView = { surface: null, flows: [], blobs: NO_BLOBS };

const SHA256_K = Uint32Array.of(
  0x428a2f98,
  0x71374491,
  0xb5c0fbcf,
  0xe9b5dba5,
  0x3956c25b,
  0x59f111f1,
  0x923f82a4,
  0xab1c5ed5,
  0xd807aa98,
  0x12835b01,
  0x243185be,
  0x550c7dc3,
  0x72be5d74,
  0x80deb1fe,
  0x9bdc06a7,
  0xc19bf174,
  0xe49b69c1,
  0xefbe4786,
  0x0fc19dc6,
  0x240ca1cc,
  0x2de92c6f,
  0x4a7484aa,
  0x5cb0a9dc,
  0x76f988da,
  0x983e5152,
  0xa831c66d,
  0xb00327c8,
  0xbf597fc7,
  0xc6e00bf3,
  0xd5a79147,
  0x06ca6351,
  0x14292967,
  0x27b70a85,
  0x2e1b2138,
  0x4d2c6dfc,
  0x53380d13,
  0x650a7354,
  0x766a0abb,
  0x81c2c92e,
  0x92722c85,
  0xa2bfe8a1,
  0xa81a664b,
  0xc24b8b70,
  0xc76c51a3,
  0xd192e819,
  0xd6990624,
  0xf40e3585,
  0x106aa070,
  0x19a4c116,
  0x1e376c08,
  0x2748774c,
  0x34b0bcb5,
  0x391c0cb3,
  0x4ed8aa4a,
  0x5b9cca4f,
  0x682e6ff3,
  0x748f82ee,
  0x78a5636f,
  0x84c87814,
  0x8cc70208,
  0x90befffa,
  0xa4506ceb,
  0xbef9a3f7,
  0xc67178f2,
);

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

function sha256Fallback(bytes: Uint8Array): Uint8Array {
  const byteLength = bytes.byteLength;
  const paddedLength = Math.ceil((byteLength + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(bytes, 0);
  padded[byteLength] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLength - 8, Math.floor(byteLength / 0x20000000), false);
  view.setUint32(paddedLength - 4, (byteLength << 3) >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i += 1) {
      const w15 = w[i - 15] ?? 0;
      const w2 = w[i - 2] ?? 0;
      const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
      const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
      w[i] = ((w[i - 16] ?? 0) + s0 + (w[i - 7] ?? 0) + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + (SHA256_K[i] ?? 0) + (w[i] ?? 0)) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

function hexOf(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function decodeBase64(text: string): Uint8Array | null {
  try {
    const binary = atob(text);
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle !== undefined) {
    const digest = await subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
    return hexOf(new Uint8Array(digest));
  }
  return hexOf(sha256Fallback(bytes));
}

function concatBytes(first: Uint8Array, second: Uint8Array): Uint8Array {
  const joined = new Uint8Array(first.byteLength + second.byteLength);
  joined.set(first, 0);
  joined.set(second, first.byteLength);
  return joined;
}

function containsPrompt(bytes: Uint8Array): boolean {
  for (let at = bytes.indexOf(0x1b); at >= 0; at = bytes.indexOf(0x1b, at + 1)) {
    if (SHELL_PROMPT.every((byte, offset) => bytes[at + offset] === byte)) return true;
  }
  return false;
}

/** The bytes at the end of `data` that may be the start of a shell prompt marker still arriving. */
function promptPrefixAtEnd(data: Uint8Array): Uint8Array {
  for (let size = Math.min(SHELL_PROMPT.length - 1, data.byteLength); size > 0; size -= 1) {
    const start = data.byteLength - size;
    let matched = true;
    for (let offset = 0; offset < size; offset += 1) {
      if (data[start + offset] !== SHELL_PROMPT[offset]) {
        matched = false;
        break;
      }
    }
    if (matched) return data.slice(start);
  }
  return EMPTY;
}

function collectBlobIds(node: DspNode, ids: Set<string>): void {
  const blob = node.p["blob"];
  if (typeof blob === "string") ids.add(blob);
  for (const child of node.c) collectBlobIds(child, ids);
}

function parse(body: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(body);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * One pane's Doriterm Surface Protocol (DSP) peer: answers a program's `hello`, keeps the surfaces it opens and the
 * blobs it sends, and applies the frames it sends, so a view can draw the live one. The program owns the content; this
 * holds nothing it did not send.
 */
export class DspSession {
  readonly #host: DspHost;
  readonly #kinds: readonly string[];
  readonly #reader = new DspReader();
  readonly #placed = new DspReader();
  readonly #surfaces = new Map<string, OpenSurface>();
  readonly #listeners = new Set<() => void>();
  #view: DspView = NO_SURFACE;
  #changed = false;
  #blobs: ReadonlyMap<string, DspBlob> = NO_BLOBS;
  #promptTail: Uint8Array = EMPTY;
  #epoch = 0;

  constructor(host: DspHost, kinds: readonly string[]) {
    this.#host = host;
    this.#kinds = kinds;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  getSnapshot = (): DspView => this.#view;

  /** Reads the pane's output as it arrives; the bytes themselves still go on to the terminal. */
  read(bytes: Uint8Array): void {
    for (const message of this.#reader.read(bytes)) this.#handle(message);
    if (this.#sawPrompt(bytes) && (this.#surfaces.size > 0 || this.#blobs.size > 0)) this.#discard();
    this.#publish();
  }

  event(sf: string, body: Record<string, unknown>): void {
    const surface = this.#surfaces.get(sf);
    if (surface?.listening === true && !surface.closed) this.#send("e", { ...body, sf });
  }

  /**
   * Writes the pane's output through `write`, cut where a `flow` surface is opened, so the grid has taken everything
   * before it when the surface is anchored to the cursor's line.
   */
  settle(bytes: Uint8Array, write: (part: Uint8Array) => void): void {
    let from = 0;
    for (const { verb, body, end } of this.#placed.read(bytes)) {
      const json = verb === "o" ? parse(body) : null;
      if (json?.["mode"] !== "flow" || typeof json["id"] !== "string") continue;
      write(bytes.subarray(from, end));
      from = end;
      const surface = this.#surfaces.get(json["id"]);
      if (surface !== undefined && surface.anchor === null) {
        surface.anchor = this.#host.line();
        this.#changed = true;
      }
    }
    write(bytes.subarray(from));
    this.#publish();
  }

  reset(): void {
    this.#epoch += 1;
    this.#reader.reset();
    this.#placed.reset();
    this.#promptTail = EMPTY;
    this.#discard();
    if (this.#blobs.size > 0) {
      this.#blobs = NO_BLOBS;
      this.#changed = true;
    }
    this.#publish();
  }

  #sawPrompt(bytes: Uint8Array): boolean {
    if (bytes.byteLength === 0) return false;
    const maxTail = SHELL_PROMPT.length - 1;
    let found = false;
    if (this.#promptTail.byteLength > 0) {
      const boundary = concatBytes(this.#promptTail, bytes.subarray(0, maxTail));
      found = containsPrompt(boundary);
    }
    if (!found) found = containsPrompt(bytes);
    if (bytes.byteLength >= maxTail) this.#promptTail = promptPrefixAtEnd(bytes);
    else this.#promptTail = promptPrefixAtEnd(concatBytes(this.#promptTail, bytes));
    return found;
  }

  #discard(): void {
    for (const [id, surface] of this.#surfaces) {
      if (surface.mode !== "flow") this.#close(id, false);
    }
    this.#pruneBlobs();
  }

  #pruneBlobs(): void {
    if (this.#blobs.size === 0) return;
    if (this.#surfaces.size === 0) {
      this.#blobs = NO_BLOBS;
      this.#changed = true;
      return;
    }
    const referenced = new Set<string>();
    for (const surface of this.#surfaces.values()) collectBlobIds(surface.document.root, referenced);
    if (referenced.size === 0) {
      this.#blobs = NO_BLOBS;
      this.#changed = true;
      return;
    }
    let pruned = false;
    const kept = new Map<string, DspBlob>();
    for (const [id, blob] of this.#blobs) {
      if (referenced.has(id)) kept.set(id, blob);
      else pruned = true;
    }
    if (pruned) {
      this.#blobs = kept.size === 0 ? NO_BLOBS : kept;
      this.#changed = true;
    }
  }

  #handle({ verb, params, body }: DspMessage): void {
    if (verb === "b") return this.#store(params["mime"] ?? "", body);
    const json = parse(body);
    if (json === null) return this.#fail(`malformed ${verb} body`);
    switch (verb) {
      case "q":
        return this.#query(json);
      case "o":
        return this.#open(json);
      case "f":
        return this.#frame(json);
      case "x":
        return this.#closeMessage(json);
      default:
    }
  }

  #store(mime: string, base64: string): void {
    const bytes = decodeBase64(base64);
    if (bytes === null) return this.#fail("blob is not base64");
    if (bytes.byteLength > MAX_BLOB_BYTES) return this.#fail("blob is over 16 MiB");
    void this.#keep(mime, bytes);
  }

  async #keep(mime: string, bytes: Uint8Array): Promise<void> {
    const epoch = this.#epoch;
    try {
      const id = await sha256Hex(bytes);
      if (epoch !== this.#epoch) return;
      const kept = new Map(this.#blobs);
      kept.delete(id);
      kept.set(id, { mime, bytes });
      let total = [...kept.values()].reduce((sum, blob) => sum + blob.bytes.byteLength, 0);
      for (const oldest of kept.keys()) {
        if (total <= MAX_BLOBS_BYTES) break;
        total -= kept.get(oldest)?.bytes.byteLength ?? 0;
        kept.delete(oldest);
      }
      this.#blobs = kept;
      this.#changed = true;
      this.#publish();
    } catch {
      return;
    }
  }

  #send(verb: "r" | "e", body: unknown): void {
    this.#host.reply(encodeMessage(verb, body));
  }

  #fail(msg: string, extra: Record<string, unknown> = {}): void {
    this.#send("e", { ev: "error", ...extra, msg });
  }

  #query(json: Record<string, unknown>): void {
    if (json["q"] === "blobs" && Array.isArray(json["ids"])) {
      const have = json["ids"].filter((id) => typeof id === "string" && this.#blobs.has(id));
      this.#send("r", { r: "blobs", have });
      return;
    }
    if (json["q"] !== "hello" || !Array.isArray(json["v"]) || !json["v"].includes(1)) return;
    const { cols, cellWidth, cellHeight } = this.#host.size();
    this.#send("r", {
      r: "hello",
      v: 1,
      term: "doriterm",
      kinds: this.#kinds,
      features: ["blobs", "flow"],
      apc: 65536,
      credits: 2,
      cols,
      cell: { w: cellWidth, h: cellHeight },
      dark: this.#host.dark(),
      hour12: false,
    });
  }

  #open(json: Record<string, unknown>): void {
    const { id, mode = "inline", title, role, adopt, listen } = json;
    if (typeof id !== "string" || id === "") return this.#fail("o needs an id");
    if (!MODES.has(String(mode))) return this.#fail(`unknown mode ${String(mode)}`, { sf: id });
    const listening = listen !== false;
    if (adopt === true) {
      if (listening && !this.#surfaces.has(id)) this.#send("e", { ev: "gone", ids: [id] });
      return;
    }
    for (const [openId, surface] of this.#surfaces) {
      if (surface.mode === mode && !surface.closed) this.#close(openId, true);
    }
    const rows = Number.isInteger(json["rows"])
      ? Math.min(Math.max(json["rows"] as number, 1), MAX_FLOW_ROWS)
      : FLOW_ROWS;
    this.#surfaces.set(id, {
      id,
      mode: mode as SurfaceMode,
      title: typeof title === "string" ? title : "",
      role: typeof role === "string" ? role : "",
      listening,
      document: new DspDocument(id),
      rows,
      anchor: null,
      closed: false,
    });
    this.#dropOldFlows();
    this.#changed = true;
  }

  #frame(json: Record<string, unknown>): void {
    const { sf, s, ops } = json;
    const surface = typeof sf === "string" ? this.#surfaces.get(sf) : undefined;
    if (surface === undefined || surface.closed || !Array.isArray(ops)) {
      return this.#fail("frame for an unknown surface", { s });
    }
    const errors = surface.document.apply(ops);
    this.#changed = true;
    if (!surface.listening) return;
    for (const { op, msg } of errors) this.#fail(msg, { sf, s, op });
    this.#send("e", { ev: "ack", sf, s });
  }

  #closeMessage({ id, keep }: Record<string, unknown>): void {
    if (typeof id === "string") this.#close(id, keep !== false);
  }

  /** A flow surface closed with `keep` stays in the scrollback as output; any other surface just goes. */
  #close(id: string, keep: boolean): void {
    const surface = this.#surfaces.get(id);
    if (surface === undefined) return;
    if (surface.mode === "flow" && keep) surface.closed = true;
    else this.#surfaces.delete(id);
    this.#changed = true;
  }

  #dropOldFlows(): void {
    const flows = [...this.#surfaces.values()].filter((surface) => surface.mode === "flow" && surface.closed);
    for (const old of flows.slice(0, Math.max(0, flows.length - MAX_FLOWS))) this.#surfaces.delete(old.id);
  }

  #publish(): void {
    if (!this.#changed) return;
    this.#changed = false;
    const open = [...this.#surfaces.values()].filter((surface) => surface.mode !== "flow");
    const flows = [...this.#surfaces.values()].flatMap((surface) =>
      surface.mode === "flow" && surface.anchor !== null
        ? [{ id: surface.id, rows: surface.rows, anchor: surface.anchor, root: surface.document.root }]
        : [],
    );
    const shown = open.findLast((surface) => surface.mode === "screen") ?? open.at(-1);
    this.#view =
      shown === undefined && flows.length === 0 && this.#blobs.size === 0
        ? NO_SURFACE
        : {
            flows,
            blobs: this.#blobs,
            surface:
              shown === undefined
                ? null
                : {
                    id: shown.id,
                    mode: shown.mode,
                    title: shown.title,
                    role: shown.role,
                    root: shown.document.root,
                    focus: shown.document.focus,
                  },
          };
    for (const listener of this.#listeners) listener();
  }
}
