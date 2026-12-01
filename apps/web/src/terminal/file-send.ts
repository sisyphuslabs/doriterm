import type { HcConnection } from "@doriface/client";
import { HcRpcError } from "@doriface/protocol";
import { machineOf } from "../workspace/model.ts";
import {
  decide,
  type FilePlan,
  fileRefToken,
  type Holder,
  MAX_PARTS_BYTES,
  MAX_PUT_BYTES,
  megabytesUp,
  type Reach,
} from "./file-plan.ts";
import { base64Of, browserToPng, type Sendable, sendable, type ToPng } from "./paste-files.ts";

type Calls = Pick<HcConnection, "call">;

export interface SendOptions {
  readonly toPng?: ToPng;
  /** Where the desktop app found the file on this computer; null in a browser, or for a file no disk backs. */
  readonly holderOf?: (file: File) => Promise<Holder | null>;
  /** Told as each part of a file sent in parts lands: `sent` of `size` bytes, to the machine named `to`. */
  readonly progress?: (name: string, sent: number, size: number, to: string) => void;
}

export interface SendOutcome {
  /** What to type, in the order the files were given: where each landed, or a reference to where it stays. */
  readonly texts: readonly string[];
  /** One line per file that was not sent, for a warning. */
  readonly refused: readonly string[];
  /** One line per file left where it is, for a notice. */
  readonly notes: readonly string[];
}

type Sent = { readonly text: string; readonly note?: string } | string;

/** Why a call failed, by herdr's error kind, as herdr-app's notices name it. */
function failure(cause: unknown): string {
  if (cause instanceof HcRpcError) return cause.hint === undefined ? cause.kind : `${cause.kind}: ${cause.hint}`;
  return cause instanceof Error ? cause.message : String(cause);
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
  return { reach, names, target: machine ?? status.core.name };
}

const NO_REACH = { reach: { target: "", cores: new Map() }, names: new Map<string, string>(), target: "" };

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

// Joins the parts beside the first under the file's own name (a suffix when taken), removes them, says where and how much.
const JOIN = [
  'name=$1; shift; dir=$(dirname "$1")',
  "case $name in ?*.*) stem=${name%.*}; ext=.${name##*.};; *) stem=$name; ext=;; esac",
  "out=$dir/$name; n=1",
  'while [ -e "$out" ]; do out=$dir/$stem-$n$ext; n=$((n+1)); done',
  'cat "$@" > "$out" && rm -f -- "$@" && printf "%s\\n" "$out" && wc -c < "$out" | tr -d " "',
].join("\n");

/** Sends `blob` as `terminal.put` parts, two in flight, and joins them on the terminal's machine. */
async function sendParts(
  connection: Calls,
  terminal: string,
  name: string,
  blob: Blob,
  told: (sent: number) => void,
): Promise<Sent> {
  const count = Math.ceil(blob.size / MAX_PUT_BYTES);
  const parts: string[] = [];
  let sent = 0;
  const putPart = async (at: number): Promise<void> => {
    const bytes = new Uint8Array(await blob.slice(at * MAX_PUT_BYTES, (at + 1) * MAX_PUT_BYTES).arrayBuffer());
    const put = await connection.call("terminal.put", { terminal, name: `${name}.part${at}`, data: base64Of(bytes) });
    parts[at] = put.path;
    sent += bytes.length;
    told(sent);
  };
  try {
    // oxlint-disable-next-line no-await-in-loop -- two parts in flight at most: a 1 GB file never sits in memory whole
    for (let at = 0; at < count; at += 2) await Promise.all([at, at + 1].filter((one) => one < count).map(putPart));
    const [path = "", size = ""] = (
      await run(connection, machineOf(terminal), ["sh", "-c", JOIN, "sh", name, ...parts])
    )
      .trim()
      .split("\n");
    if (Number(size) !== blob.size) return `${name} was not sent (${size} of ${blob.size} bytes arrived)`;
    return { text: path };
  } catch (cause) {
    const landed = parts.filter((part) => part !== undefined);
    if (landed.length > 0)
      await run(connection, machineOf(terminal), ["rm", "-f", "--", ...landed]).catch(() => undefined);
    return `${name} was not sent (${failure(cause)})`;
  }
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
      const machine = context.names.get(holder?.core ?? "") ?? plan.on ?? "";
      if (holder === null) return `${file.name} was not sent (no file on disk)`;
      return reference(connection, file, plan, holder, machine).catch((cause: unknown) =>
        file.size <= MAX_PARTS_BYTES
          ? sendOne(connection, terminal, file, { kind: "parts" }, context, holder, options)
          : `${file.name} was not sent (${failure(cause)})`,
      );
    }
    case "too-large":
      return `${file.name} is ${megabytesUp(file.size)}; at most ${MAX_PARTS_BYTES >> 30} GB can be sent from here`;
    case "parts":
    case "put": {
      let ready: Sendable;
      try {
        ready = await sendable(file, options.toPng ?? browserToPng);
      } catch {
        return `${file.name || "The image"} could not be read as an image`;
      }
      if (ready.blob.size > MAX_PUT_BYTES) {
        if (ready.blob.size > MAX_PARTS_BYTES)
          return `${ready.name} is ${megabytesUp(ready.blob.size)}; at most ${MAX_PARTS_BYTES >> 30} GB can be sent from here`;
        return sendParts(connection, terminal, ready.name, ready.blob, (sent) =>
          options.progress?.(ready.name, sent, ready.blob.size, context.target),
        );
      }
      try {
        const data = base64Of(new Uint8Array(await ready.blob.arrayBuffer()));
        return { text: (await connection.call("terminal.put", { terminal, name: ready.name, data })).path };
      } catch (cause) {
        return `${ready.name} was not sent (${failure(cause)})`;
      }
    }
  }
}

/**
 * Hands each file to the terminal as #3224 decides: the path of a file already on its machine, a `terminal.put` up to
 * 8 MB, a reference to a file over 8 MB another machine of the mesh holds, else the file in parts up to 1 GB. One file
 * that fails is told and the others still go.
 */
export async function sendFiles(
  connection: Calls,
  terminal: string,
  files: readonly File[],
  options: SendOptions = {},
): Promise<SendOutcome> {
  const holders = await Promise.all(files.map((file) => options.holderOf?.(file) ?? Promise.resolve(null)));
  const needsReach = files.some((file, at) => holders[at] !== null || file.size > MAX_PUT_BYTES);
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
