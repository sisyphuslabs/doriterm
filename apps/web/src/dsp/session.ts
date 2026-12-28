import { DspDocument, type DspNode } from "./document.ts";
import { encodeMessage, DspReader, type DspMessage } from "./reader.ts";
import { SLASH_MENU_ID, SlashKeyLog, type SlashKeys } from "./slash-highlight.ts";

export type SurfaceMode = "inline" | "screen" | "flow";

export interface DspSurface {
  readonly id: string;
  readonly mode: SurfaceMode;
  readonly title: string;
  readonly role: string;
  readonly root: DspNode;
  readonly focus: string | null;
  readonly slashKeys: SlashKeys;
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

/** Messages that go out around one input of the person, in order with it. */
export interface AroundInput {
  readonly before?: Uint8Array | undefined;
  readonly behind?: Uint8Array | undefined;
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
const MAX_BLOB_BYTES = 16 * 1024 * 1024;
const MAX_BLOBS_BYTES = 128 * 1024 * 1024;
const NO_BLOBS: ReadonlyMap<string, DspBlob> = new Map();
const FLOW_ROWS = 6;
const MAX_FLOW_ROWS = 200;
const MAX_FLOWS = 64;
const NO_SURFACE: DspView = { surface: null, flows: [], blobs: NO_BLOBS };

function decodeBase64(text: string): Uint8Array | null {
  try {
    const binary = atob(text);
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const holds = (node: DspNode, id: string): boolean => node.id === id || node.c.some((child) => holds(child, id));

function containsPrompt(bytes: Uint8Array): boolean {
  for (let at = bytes.indexOf(0x1b); at >= 0; at = bytes.indexOf(0x1b, at + 1)) {
    if (SHELL_PROMPT.every((byte, offset) => bytes[at + offset] === byte)) return true;
  }
  return false;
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
  readonly #slashKeys = new SlashKeyLog();
  readonly #listeners = new Set<() => void>();
  #view: DspView = NO_SURFACE;
  #changed = false;
  #blobs: ReadonlyMap<string, DspBlob> = NO_BLOBS;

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
    if (this.#surfaces.size > 0 && containsPrompt(bytes)) this.#discard();
    this.#publish();
  }

  /** Told of each input before it is sent; the markers the slash menu's highlight needs around it (#4689). */
  typed(data: string | Uint8Array): AroundInput {
    const surface = this.#view.surface;
    if (surface === null || typeof data !== "string" || this.#surfaces.get(surface.id)?.listening !== true) return {};
    const keys = this.#slashKeys.keys;
    const { before, behind } = this.#slashKeys.typed(data, holds(surface.root, SLASH_MENU_ID));
    this.#changed = keys !== this.#slashKeys.keys;
    this.#publish();
    const mark = (n: number | undefined): Uint8Array | undefined =>
      n === undefined ? undefined : encodeMessage("e", { ev: "mark", id: SLASH_MENU_ID, n, sf: surface.id });
    return { before: mark(before), behind: mark(behind) };
  }

  /** Input that waited for a lost link was not sent. */
  dropped(): void {
    this.#slashKeys.dropped();
    this.#changed = true;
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
    this.#reader.reset();
    this.#placed.reset();
    this.#discard();
    if (this.#blobs.size > 0) {
      this.#blobs = NO_BLOBS;
      this.#changed = true;
    }
    this.#publish();
  }

  #discard(): void {
    for (const [id, surface] of this.#surfaces) {
      if (surface.mode !== "flow") this.#close(id, false);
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
    const id = await sha256Hex(bytes);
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
                    slashKeys: this.#slashKeys.keys,
                  },
          };
    for (const listener of this.#listeners) listener();
  }
}
