import { kindFor, NEXT_STEP } from "../dialect/kinds.ts";
import { BunshinError } from "./errors.ts";
import { must, quote, type Remote } from "./remote.ts";

export type ProcessInfo = {
  readonly pid: number;
  readonly startedAtMs: number;
  readonly cpuTimeMs: number;
  readonly rssBytes: number;
  readonly command: string;
};

// bunshin's mesh.message contract (protocol mesh.ts, machine-sdk handlers-message.ts).
const TOPIC = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const MAX_BODY_BYTES = 65_536;

export class MessageInvokeError extends BunshinError {
  constructor(code: string, message: string) {
    const kind = kindFor(code, {});
    super(kind, code, message, { hint: NEXT_STEP[kind] });
    this.name = "MessageInvokeError";
  }
}
const LOCK_SECONDS = 5;
const PERL_FLOCK = `use Fcntl ":flock"; open(my $f, ">>&=", 9) or die; alarm ${LOCK_SECONDS}; flock($f, LOCK_EX) or die`;
const INBOX = "${XDG_STATE_HOME:-$HOME/.local/state}/herdr-bunshin/inbox";

const clockMs = (clock: string): number => {
  const [days, rest] = clock.includes("-") ? clock.split("-") : ["0", clock];
  const parts = (rest ?? "").split(":").map(Number);
  const seconds = parts.reduce((sum, part) => sum * 60 + part, 0);
  return Math.round((Number(days) * 86_400 + seconds) * 1000);
};

export const processInfo = async (
  remote: Remote,
  target: { readonly pid?: number | undefined; readonly handleId?: string | undefined },
  now: () => number,
): Promise<ProcessInfo> => {
  const pid =
    target.handleId === undefined
      ? target.pid
      : ((await remote.hc.terminal.get({ terminal: target.handleId })).pid ?? undefined);
  const which = pid === undefined ? "$PPID" : String(pid);
  const line = (
    await must(remote, `ps -o pid= -o rss= -o etime= -o time= -o command= -p ${which}`)
  ).stdout.trim();
  const [id = "", rss = "", elapsed = "", cpu = "", ...command] = line.split(/\s+/);
  return {
    pid: Number(id),
    startedAtMs: now() - clockMs(elapsed),
    cpuTimeMs: clockMs(cpu),
    rssBytes: Number(rss) * 1024,
    command: command.join(" "),
  };
};

export const message = async (remote: Remote, topic: string, body: unknown, now: () => number) => {
  if (!TOPIC.test(topic) || body === undefined) {
    throw new MessageInvokeError(
      "malformed_input",
      "mesh.message requires only a valid topic and body",
    );
  }
  const serialized = JSON.stringify(body);
  if (serialized === undefined) {
    throw new MessageInvokeError("malformed_input", "body must be JSON serializable");
  }
  if (Buffer.byteLength(serialized) > MAX_BODY_BYTES) {
    throw new MessageInvokeError("message_too_large", "message exceeds 65536 serialized bytes");
  }
  const script = [
    "set -eu",
    `d="${INBOX}"; mkdir -p "$d"; f="$d/"${quote(`${topic}.jsonl`)}`,
    'exec 9>>"$f"',
    // The kernel lets go of this lock when the script ends, however it ends. macOS has no flock command.
    `if command -v flock >/dev/null 2>&1; then flock -w ${LOCK_SECONDS} 9; else perl -e ${quote(PERL_FLOCK)}; fi || { echo "inbox is locked" >&2; exit 1; }`,
    'seq=$(( $(wc -l <"$f") + 1 ))',
    'printf \'{"seq":%s,%s\\n\' "$seq" "$(cat)" >>"$f"',
    'echo "$seq $f"',
  ].join("\n");
  const payload = JSON.stringify({
    topic,
    receivedAtMs: now(),
    from: process.env["HC_TERMINAL_ID"] ?? null,
    body,
  });
  const said = (await must(remote, script, { stdin: payload.slice(1) })).stdout.trim();
  const space = said.indexOf(" ");
  return {
    accepted: true,
    seq: Number(said.slice(0, space)),
    inboxPath: said.slice(space + 1),
  } as const;
};
