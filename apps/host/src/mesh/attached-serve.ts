import { type ByteLink, CloseCode, type Unsubscribe } from "@doriface/crypto";
import type { MachineView } from "@doriface/protocol";
import { withoutLateInput } from "../late-input/late-input.ts";
import type { Link } from "../link.ts";
import { isRecord } from "../state/files.ts";
import { messageOf } from "./add-refusal.ts";
import { shellQuote } from "./via.ts";

/** The first line of an attached line, `{"v":1,"name":"…"}`: anything longer is not one. */
const MAX_NAME_LINE = 128;

/** herdr's own options for a machine it reaches over ssh: never ask, fail a dead link within a minute. */
const SSH_OPTIONS = [
  "-o",
  "BatchMode=yes",
  "-o",
  "ConnectTimeout=10",
  "-o",
  "ServerAliveInterval=15",
  "-o",
  "ServerAliveCountMax=4",
];

/** The line herdr runs on a machine it reaches: that machine's own `hc connect`, in the session it was added with. */
export function remoteLine(session: string | null | undefined): string {
  const connect = session === undefined || session === null ? "connect" : `connect --session ${shellQuote(session)}`;
  const script =
    'p=$(command -v herdr-core) || p=$HOME/.local/bin/herdr-core; [ -x "$p" ] || ' +
    `{ echo "hc is not installed there" >&2; exit 127; }; exec "$p" ${connect}`;
  return `sh -c ${shellQuote(script)}`;
}

/** `host` and `-p port` from herdr's `[user@]host[:port]`, an IPv6 address in brackets. */
function sshArgs(target: string): readonly string[] {
  const port = /^(.*\]|[^:]*):(\d{1,5})$/.exec(target);
  return port === null ? ["--", target] : ["-p", port[2] ?? "", "--", port[1] ?? ""];
}

/** The command this core's herdr would run to reach `machine`: ssh with its options, or its via under `sh -c`. */
export function reachOf(machine: MachineView): readonly string[] {
  const line = remoteLine(machine.session);
  if (machine.via === true) return ["sh", "-c", `${machine.target} "$1"`, "sh", line];
  return ["ssh", ...SSH_OPTIONS, ...sshArgs(machine.target), line];
}

export interface AttachedServeOptions {
  /** This core's machines now, and whether one may be shared (attached-doc's `shareable` over the current view). */
  readonly list: () => Promise<readonly MachineView[]>;
  readonly shareable: (machine: MachineView) => boolean;
  readonly spawn: (argv: readonly string[]) => ByteLink;
  readonly log: (line: string) => void;
}

function nameOf(line: Uint8Array): string | undefined {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(line));
    return isRecord(value) && value["v"] === 1 && typeof value["name"] === "string" ? value["name"] : undefined;
  } catch {
    return undefined;
  }
}

const concat = (a: Uint8Array, b: Uint8Array): Uint8Array => {
  const out = new Uint8Array(a.byteLength + b.byteLength);
  out.set(a);
  out.set(b, a.byteLength);
  return out;
};

/** The spawned line as the filter takes it. A send on a closed one rejects. */
const linkTo = (child: ByteLink): Link => ({
  send: async (bytes) => child.send(bytes),
  onData: (handler) => void child.onData((bytes) => void handler(bytes)),
  onClose: (handler) => void child.onClose(() => handler()),
  close: () => child.close(),
});

/**
 * A member's line to a machine attached to this core (#2997). Its first line names the machine; the name must be one
 * this core lists and may share at that moment, so a document a client rewrote reaches nothing. The member gets the
 * machine's `hc connect` bytes and never its ssh target or via command. No host of ours stands before that machine's
 * core, so this one, the last on the way, refuses what was typed too long ago (#5286).
 */
export function serveAttached(secure: ByteLink, from: string, options: AttachedServeOptions): void {
  let head: Uint8Array | undefined = new Uint8Array(0);
  let reach: Link | undefined;
  let open = true;
  const early: Uint8Array[] = [];
  const subscriptions: Unsubscribe[] = [];
  const track = (off: Unsubscribe): void => {
    if (open) subscriptions.push(off);
    else off();
  };
  const finish = (): void => {
    if (!open) return;
    open = false;
    for (const off of subscriptions.splice(0)) off();
    early.length = 0;
    head = undefined;
    reach?.close();
  };
  /** Whatever went wrong with one line ends that line, never the host. */
  const failed = (error: unknown): void => {
    if (!open) return;
    options.log(`mesh: close code=1011 source=attached-line from=${from}: ${messageOf(error)}`);
    finish();
    secure.close(1011, "attached line closed during send");
  };
  const toMember = (bytes: Uint8Array): void => {
    if (!open) return;
    try {
      secure.send(bytes);
    } catch (error) {
      failed(error);
    }
  };
  const toMachine = (machine: Link, bytes: Uint8Array): void => {
    void machine.send(bytes).catch(failed);
  };
  const refuse = (reason: string): void => {
    options.log(`mesh: close code=4404 source=attached-line from=${from}: ${reason}`);
    finish();
    secure.close(CloseCode.HostOffline, reason);
  };
  const start = async (name: string): Promise<void> => {
    let machines: readonly MachineView[];
    try {
      machines = await options.list();
    } catch (error) {
      if (open) refuse(`cannot read this core's machines: ${String(error)}`);
      return;
    }
    if (!open) return;
    const machine = machines.find((entry) => entry.name === name);
    if (machine === undefined || !options.shareable(machine)) return refuse(`no attached machine "${name}" here`);
    let link: Link;
    try {
      link = withoutLateInput(linkTo(options.spawn(reachOf(machine))), options.log);
    } catch (error) {
      return refuse(`cannot start the line to ${name}: ${String(error)}`);
    }
    reach = link;
    link.onClose(() => {
      if (!open) return;
      finish();
      secure.close(1000, `the line to ${name} ended`);
    });
    link.onData(toMember);
    for (const bytes of early.splice(0)) toMachine(link, bytes);
  };
  track(secure.onClose(finish));
  track(
    secure.onData((bytes) => {
      if (!open) return;
      if (reach !== undefined) return toMachine(reach, bytes);
      if (head === undefined) return void early.push(bytes);
      head = concat(head, bytes);
      const end = head.indexOf(0x0a);
      if (end === -1) {
        if (head.byteLength > MAX_NAME_LINE) refuse("an attached line starts with one JSON line {v:1,name}");
        return;
      }
      const name = nameOf(head.subarray(0, end));
      early.push(head.slice(end + 1));
      head = undefined;
      if (name === undefined) return refuse("an attached line starts with one JSON line {v:1,name}");
      void start(name);
    }),
  );
}
