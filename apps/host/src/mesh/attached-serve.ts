import { messageOf } from "@doriface/protocol";
import { type ByteLink, CloseCode, concatBytes, type Unsubscribe } from "@doriface/crypto";
import type { MachineView } from "@doriface/protocol";
import type { CoreLook } from "../core-look.ts";
import { withoutLateInput } from "../late-input/late-input.ts";
import { gateHello } from "../e2ee/first-line.ts";
import type { DataHandler, Link } from "../link.ts";
import { memberLink } from "../member-link.ts";
import { field } from "../rpc-lines.ts";
import { isRecord } from "../state/files.ts";
import { MAX_EARLY_BYTES } from "./line-socket.ts";
import { cutsOffInTime, ownLineOptions } from "./ssh-line.ts";
import { shellQuote } from "./via.ts";

/** The first line of an attached line, `{"v":1,"name":"…"}`: anything longer is not one. */
export const MAX_NAME_LINE = 128;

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

/**
 * The command this core's herdr would run to reach `machine`: ssh with its options, or its via under `sh -c`. `own`
 * go before herdr's options, and ssh takes the first of each.
 */
export function reachOf(machine: MachineView, own: readonly string[] = []): readonly string[] {
  const line = remoteLine(machine.session);
  if (machine.via === true) return ["sh", "-c", `${machine.target} "$1"`, "sh", line];
  return ["ssh", ...own, ...SSH_OPTIONS, ...sshArgs(machine.target), line];
}

export interface AttachedServeOptions {
  /** This core's machines now, and whether one may be shared (attached-doc's `shareable` over the current view). */
  readonly list: () => Promise<readonly MachineView[]>;
  readonly shareable: (machine: MachineView) => boolean;
  readonly spawn: (argv: readonly string[]) => ByteLink;
  /** This host's program, for a line over ssh that it can cut off when it falls silent (#5322). */
  readonly program: string;
  /** What `ssh -G` with these arguments prints; a proxycommand, whatever it is, when it fails or `gone` ends it. */
  readonly sshConfig: (args: readonly string[], gone: AbortSignal) => Promise<string>;
  /** Told as each line starts whether it is one that is cut off. */
  readonly startsCutOff: (machine: MachineView, cutsOff: boolean) => void;
  /** The system this host runs on. */
  readonly platform?: NodeJS.Platform;
  /** This core's own look at a terminal and its keys: a terminal of the machine is `<name>/<terminal>` there. */
  readonly look: Pick<CoreLook, "asksPerson" | "accepts" | "press">;
  /** Why this member's hello may not name that core, as on its line to this host's own core; undefined when it may. */
  readonly refusal: (coreId: string | undefined) => string | undefined;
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
 * core, so this one, the last on the way, refuses what was typed too long ago (#5286) and holds the calls to a member's
 * rules, its terminals looked at through this core.
 */
export function serveAttached(secure: ByteLink, from: string, options: AttachedServeOptions): void {
  const { platform = process.platform } = options;
  let head: Uint8Array | undefined = new Uint8Array(0);
  let reach: Link | undefined;
  let open = true;
  const gone = new AbortController();
  const early: Uint8Array[] = [];
  let earlyBytes = 0;
  /** Gives on what follows the machine's name, once its plain lines were read as on any member's line. */
  let fromMember: DataHandler | undefined;
  const subscriptions: Unsubscribe[] = [];
  const track = (off: Unsubscribe): void => {
    if (open) subscriptions.push(off);
    else off();
  };
  const finish = (): void => {
    if (!open) return;
    open = false;
    gone.abort();
    for (const off of subscriptions.splice(0)) off();
    early.length = 0;
    earlyBytes = 0;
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
  const gate = gateHello(
    {
      send: async () => undefined,
      onClose: () => undefined,
      close: () => undefined,
      onData: (handler) => void (fromMember = handler),
    },
    options.refusal,
    (code, reason) => {
      options.log(`mesh: close code=${code} source=attached-line from=${from}: ${reason}`);
      finish();
      secure.close(code, reason);
    },
  );
  gate.onData((bytes) => {
    if (reach !== undefined) return toMachine(reach, bytes);
    if (!open) return;
    earlyBytes += bytes.byteLength;
    if (earlyBytes > MAX_EARLY_BYTES) return refuse("too many bytes ahead of the attached line");
    early.push(bytes.slice());
  });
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
    const own =
      machine.via === true
        ? null
        : ownLineOptions(await options.sshConfig(sshArgs(machine.target), gone.signal), options.program, platform);
    if (!open) return;
    options.startsCutOff(machine, own !== null && cutsOffInTime(platform));
    let link: Link;
    try {
      const there = (terminal: unknown): string => `${name}/${String(terminal)}`;
      const rules = {
        asksPerson: (terminal: string) => options.look.asksPerson(there(terminal)),
        accepts: ((terminal, mark, typed) =>
          options.look.accepts(there(terminal), mark, typed)) satisfies CoreLook["accepts"],
        press: (params: object) => options.look.press({ ...params, terminal: there(field(params, "terminal")) }),
      };
      link = withoutLateInput(
        memberLink(linkTo(options.spawn(reachOf(machine, own ?? []))), rules, options.log),
        options.log,
      );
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
      if (head === undefined) return void fromMember?.(bytes);
      head = concatBytes(head, bytes);
      const end = head.indexOf(0x0a);
      if (end === -1) {
        if (head.byteLength > MAX_NAME_LINE) refuse("an attached line starts with one JSON line {v:1,name}");
        return;
      }
      if (end > MAX_NAME_LINE) return refuse("an attached line starts with one JSON line {v:1,name}");
      const name = nameOf(head.subarray(0, end));
      const rest = head.slice(end + 1);
      head = undefined;
      if (name === undefined) return refuse("an attached line starts with one JSON line {v:1,name}");
      void start(name);
      if (rest.byteLength > 0) void fromMember?.(rest);
    }),
  );
}
