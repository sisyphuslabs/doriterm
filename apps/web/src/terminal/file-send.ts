import type { Holder } from "../desktop/local-files.ts";
import { HcTimeoutError } from "@doriface/client";
import { HcRpcError, machineOf, messageOf } from "@doriface/protocol";
import {
  decide,
  DRAFT_SENT,
  type FilePlan,
  fileRefToken,
  MAX_PUT_BYTES,
  megabytesUp,
  type Reach,
} from "./file-plan.ts";
import { type PieceCalls, putFile } from "./file-pieces.ts";
import { browserToPng, type Sendable, sendable, type ToPng } from "./paste-files.ts";

type Calls = PieceCalls;

export interface SendOptions {
  readonly signal?: AbortSignal;
  /** Opt in for unsent phone drafts only. Aborting after a successful put discards that copy. */
  readonly cleanupFailed?: () => void;
  readonly progress?: (fraction: number) => void;
  readonly toPng?: ToPng;
  /** Where the desktop app found the file on this computer; null in a browser, or for a file no disk backs. */
  readonly holderOf?: (file: File) => Promise<Holder | null>;
}

export interface SendOutcome {
  /** What to type, in the order the files were given: where each landed, or a reference to where it stays. */
  readonly texts: readonly string[];
  /** One line per file that was not sent, or may not have been, for a warning. */
  readonly refused: readonly string[];
  /** One line per file left where it is, for a notice. */
  readonly notes: readonly string[];
}

type Sent = { readonly text: string; readonly note?: string } | string;

/** Why a call failed, by herdr's error kind, as herdr-app's notices name it. */
function failure(cause: unknown): string {
  if (cause instanceof HcRpcError) return cause.hint === undefined ? cause.kind : `${cause.kind}: ${cause.hint}`;
  return messageOf(cause);
}

const onOf = (machine: string | null | undefined) => (machine === null || machine === undefined ? {} : { on: machine });

const said = (field: string | null | undefined): string =>
  new TextDecoder().decode(Uint8Array.from(atob(field ?? ""), (char) => char.charCodeAt(0)));

async function run(connection: Calls, machine: string | null | undefined, argv: readonly string[]): Promise<string> {
  const ran = await connection.call("machine.exec", { argv: [...argv], ...onOf(machine), timeout: 600 });
  if (ran.code !== 0) throw new Error(said(ran.stderr).trim() || `exit ${ran.code ?? "by signal"}`);
  return said(ran.stdout);
}

/** The connected core's view: the terminal's core and every core it reaches, with names for notices. */
async function reachOf(connection: Calls, terminal: string) {
  const [status, listed] = await Promise.all([
    connection.call("server.status", {}),
    connection.call("machine.list", {}),
  ]);
  const live = listed.machines.filter((machine) => machine.state === "connected");
  const machine = machineOf(terminal);
  const reach: Reach = {
    target: machine === undefined ? status.core.id : (listed.machines.find((one) => one.name === machine)?.id ?? ""),
    cores: new Map([[status.core.id, null], ...live.map((one): [string, string] => [one.id, one.name])]),
  };
  const names = new Map([
    [status.core.id, status.core.name],
    ...live.map((one): [string, string] => [one.id, one.name]),
  ]);
  return { reach, names };
}

const NO_REACH = { reach: { target: "", cores: new Map() }, names: new Map<string, string>() };

// Size, sha256 and mtime (s) of the file on the machine that holds it, read there: a 1 GB file never crosses for it.
const FACTS = [
  'f=$1; [ -f "$f" ] || exit 3',
  'wc -c < "$f" | tr -d " "',
  'if command -v sha256sum >/dev/null 2>&1; then sha256sum "$f"; else shasum -a 256 "$f"; fi | cut -d" " -f1',
  'stat -c %Y "$f" 2>/dev/null || stat -f %m "$f"',
].join("\n");

async function reference(
  connection: Calls,
  file: File,
  plan: { path: string; on: string | null },
  holder: Holder,
  machine: string,
): Promise<Sent> {
  const [size = "", sha256 = "", seconds = ""] = (await run(connection, plan.on, ["sh", "-c", FACTS, "sh", plan.path]))
    .trim()
    .split("\n");
  const ref = {
    machine,
    path: plan.path,
    core: holder.core,
    size: Number(size),
    sha256,
    mtime: Number(seconds) * 1000,
  };
  return {
    text: fileRefToken(ref),
    note: `${file.name} (${megabytesUp(ref.size)}) stays on ${machine}; the agent fetches it from there.`,
  };
}

/** What a browser is told for a file past what one put takes: the limit, and where it can go instead. */
const tooLarge = (name: string, size: number): string =>
  `${name} is ${megabytesUp(size)}; a browser can send at most ${MAX_PUT_BYTES >> 20} MB. Drop it from the Doriterm app on the computer that has it instead.`;

// put_abort only covers unfinished transfers. Use the original connection and the exact
// path hc returned, never a shell line or the name from the picker. A removal can race finish.
function discardOnAbort(connection: Calls, terminal: string, path: string, signal: AbortSignal, failed: () => void) {
  const discard = () => {
    if (signal.reason === DRAFT_SENT) return;
    void run(connection, machineOf(terminal), ["rm", "-f", "--", path]).catch(failed);
  };
  if (signal.aborted) discard();
  else signal.addEventListener("abort", discard, { once: true });
}

async function sendOne(
  connection: Calls,
  terminal: string,
  file: File,
  plan: FilePlan,
  context: Awaited<ReturnType<typeof reachOf>>,
  holder: Holder | null,
  options: SendOptions,
): Promise<Sent> {
  switch (plan.kind) {
    case "path":
      return { text: plan.path };
    case "reference": {
      if (holder === null) return `${file.name} was not sent (no file on disk)`;
      const machine = context.names.get(holder.core) ?? plan.on ?? "";
      return reference(connection, file, plan, holder, machine).catch(
        (cause: unknown) => `${file.name} was not sent (${failure(cause)})`,
      );
    }
    case "too-large":
      return tooLarge(file.name, file.size);
    case "put": {
      let ready: Sendable;
      try {
        ready = await sendable(file, options.toPng ?? browserToPng);
      } catch {
        return `${file.name || "The image"} could not be read as an image`;
      }
      if (ready.blob.size > MAX_PUT_BYTES) return tooLarge(ready.name, ready.blob.size);
      let lastCallSent = false;
      try {
        const bytes = new Uint8Array(await ready.blob.arrayBuffer());
        const lastCall = (): void => void (lastCallSent = !connection.closed);
        const text = await putFile(connection, { terminal, name: ready.name, bytes }, lastCall, options);
        if (options.signal && options.cleanupFailed) {
          discardOnAbort(connection, terminal, text, options.signal, options.cleanupFailed);
        }
        return { text };
      } catch (cause) {
        const late = cause instanceof HcTimeoutError;
        // Lost after the last call went out: the host may have written the file, and only its answer is missing.
        if (lastCallSent && (late || connection.closed) && !(cause instanceof HcRpcError))
          return `The connection was interrupted while ${ready.name} was being sent. It may have arrived, so check before you send it again.`;
        if (late) return `${ready.name} was not sent. Your host stopped answering while it was on its way.`;
        // The core lost or cannot reach the terminal's machine: its hint says whether the file may be there.
        const unknown = cause instanceof HcRpcError && cause.kind === "unavailable";
        return `${ready.name} ${unknown ? "may not have been sent" : "was not sent"} (${failure(cause)})`;
      }
    }
  }
}

/**
 * Hands each file to the terminal as #3287 decides: a file a host holds is its path on the terminal's machine or a
 * reference to the machine that holds it, at any size; only a file no host holds is sent, up to 8 MB (putFile). One file
 * that fails is told and the others still go.
 */
export async function sendFiles(
  connection: Calls,
  terminal: string,
  files: readonly File[],
  options: SendOptions = {},
): Promise<SendOutcome> {
  const holders = await Promise.all(files.map((file) => options.holderOf?.(file) ?? Promise.resolve(null)));
  const needsReach = holders.some((holder) => holder !== null);
  const context = needsReach ? await reachOf(connection, terminal).catch(() => NO_REACH) : NO_REACH;
  const sent = await Promise.all(
    files.map((file, at) => {
      const holder = holders[at] ?? null;
      return sendOne(connection, terminal, file, decide(file.size, holder, context.reach), context, holder, options);
    }),
  );
  return {
    texts: sent.flatMap((one) => (typeof one === "string" ? [] : [one.text])),
    refused: sent.filter((one) => typeof one === "string"),
    notes: sent.flatMap((one) => (typeof one === "string" || one.note === undefined ? [] : [one.note])),
  };
}
