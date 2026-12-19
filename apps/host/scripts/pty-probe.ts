#!/usr/bin/env bun
/**
 * The PTY floor under Doriterm (#3459 W1): herdr-core and the OS pseudo-terminal alone (ConPTY on Windows), no host
 * and no page. Two numbers, each in labelled rounds so two labels of the same build give the A/A noise:
 *
 * - flood: a file of `--mib` MiB printed by the OS's own `type` / `cat`, from `terminal.run` to the end line arriving
 *   on the attached stream, less a run that prints only the end line (process start and attach). ConPTY renders its
 *   own screen and sends that, not the program's bytes, so the stream's byte count is reported beside the payload.
 * - echo: a key written to an attached shell until the first output after it, one key at a time on a quiet line.
 *
 *   bun apps/host/scripts/pty-probe.ts --hc <hc> [--rounds 5] [--labels a1,a2] [--mib 8] [--keys 40] [--write-bytes 65536] --out <file.json>
 */
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { HcConnection, type TerminalStream } from "@doriface/client";
import { ProcessLink } from "@doriface/client/process-link";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    hc: { type: "string", default: process.env["HC_BIN"] ?? "hc" },
    rounds: { type: "string", default: "5" },
    labels: { type: "string", default: "a1,a2" },
    mib: { type: "string", default: "8" },
    "write-bytes": { type: "string" },
    keys: { type: "string", default: "40" },
    out: { type: "string", default: "pty-probe.json" },
  },
});

const WINDOWS = process.platform === "win32";
const ROUNDS = Number(values.rounds);
const LABELS = values.labels.split(",").filter((label) => label !== "");
const MIB = Number(values.mib);
const KEYS = Number(values.keys);
const STEP_MS = 60_000;

const writeBytes = values["write-bytes"] === undefined ? undefined : Number(values["write-bytes"]);
if (writeBytes !== undefined && (!Number.isSafeInteger(writeBytes) || writeBytes <= 0)) {
  throw new Error("--write-bytes must be a positive integer");
}

const scratch = mkdtempSync(join(tmpdir(), "pty-probe-"));
if (writeBytes !== undefined) copyFileSync(join(import.meta.dir, "pty-writer.ts"), join(scratch, "pty-writer.ts"));
const PAYLOAD = "payload.txt";
const payload = join(scratch, PAYLOAD);
// Printable lines of 79 columns, so no line wraps on the 120-column terminal and nothing is a control sequence.
const payloadLine = `${"0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ".repeat(2).slice(0, 77)}\r\n`;
writeFileSync(payload, payloadLine.repeat(Math.ceil((MIB * 1024 * 1024) / payloadLine.length)));
const payloadBytes = Math.ceil((MIB * 1024 * 1024) / payloadLine.length) * payloadLine.length;

const env: Record<string, string> = {
  ...Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  ),
  HC_SESSION: `pty-probe-${process.pid}`,
  XDG_STATE_HOME: join(scratch, "state"),
  XDG_RUNTIME_DIR: join(scratch, "run"),
  XDG_CONFIG_HOME: join(scratch, "config"),
};
if (!WINDOWS) env["HC_SOCKET"] = join(scratch, "s.sock");

const child = Bun.spawn([values.hc, "connect"], { cwd: scratch, env, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
const connection = await HcConnection.open(new ProcessLink(child));

/** Typed into the shell so the end line is written by the program only, not by the echo of the command. */
const floodLine = (file: string | undefined, n: number): { line: string; end: string } => {
  const end = `FLOOD-${n}-END`;
  // The control subtracts the same writer startup and file read. A failed writer never prints the end marker.
  const shellCommand = file === undefined ? "" : `${WINDOWS ? "type" : "cat"} ${file} && `;
  // The core may start a shell without the runner's PATH. Use the probe's own runtime on both platforms.
  const runtime = WINDOWS ? '"%DORI_PTY_BUN%"' : '"$DORI_PTY_BUN"';
  const command =
    writeBytes === undefined ? shellCommand : `${runtime} pty-writer.ts ${file === undefined ? 0 : writeBytes} && `;
  const marker = WINDOWS ? `FLOOD^-${n}-END\r` : `FLOOD-''${n}-END\r`;
  return { line: `${command}echo ${marker}`, end };
};

/**
 * Listens until `settle` says done. A stream hands output it held before the first listener to that listener at once,
 * inside `onData`, so the unsubscribe can be called only once `onData` has returned it.
 */
function listen(stream: TerminalStream, settle: (chunk: Uint8Array) => boolean): () => void {
  let done = false;
  let stop: (() => void) | undefined;
  stop = stream.onData((chunk) => {
    if (done) return;
    done = settle(chunk);
    if (done) stop?.();
  });
  if (done) stop();
  return () => {
    done = true;
    stop?.();
  };
}

/** Resolves once `text` has arrived on the stream, with the stream's byte count by then. */
function arrival(stream: TerminalStream, text: string): Promise<number> {
  const decoder = new TextDecoder();
  let tail = "";
  let bytes = 0;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cancel();
      reject(new Error(`${text} did not arrive within ${STEP_MS} ms`));
    }, STEP_MS);
    const cancel = listen(stream, (chunk) => {
      bytes += chunk.byteLength;
      tail = (tail + decoder.decode(chunk, { stream: true })).slice(-256);
      if (!tail.includes(text)) return false;
      clearTimeout(timer);
      resolve(bytes);
      return true;
    });
  });
}

/** Resolves once the stream has sent nothing for `ms`. */
const quiet = (stream: TerminalStream, ms: number): Promise<void> =>
  new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancel = listen(stream, () => {
      clearTimeout(timer);
      timer = setTimeout(done, ms);
      return false;
    });
    const done = (): void => {
      cancel();
      resolve();
    };
    clearTimeout(timer);
    timer = setTimeout(done, ms);
  });

let marks = 0;
async function floodOnce(
  stream: TerminalStream,
  file: string | undefined,
): Promise<{ ms: number; streamBytes: number }> {
  await quiet(stream, 200);
  marks += 1;
  const { line, end } = floodLine(file, marks);
  const started = performance.now();
  stream.write(line);
  const streamBytes = await arrival(stream, end);
  return { ms: performance.now() - started, streamBytes };
}

async function echoOnce(stream: TerminalStream): Promise<number[]> {
  await quiet(stream, 300);
  const keyMs: number[] = [];
  for (let key = 0; key < KEYS; key += 1) {
    const char = String.fromCharCode(97 + (key % 26));
    // oxlint-disable-next-line no-await-in-loop -- one key at a time, each on a quiet line
    const ms = await new Promise<number>((resolve) => {
      const sent = performance.now();
      listen(stream, () => {
        resolve(performance.now() - sent);
        return true;
      });
      stream.write(char);
    });
    keyMs.push(ms);
    // oxlint-disable-next-line no-await-in-loop -- the echo's own trailing output settles before the next key
    await quiet(stream, 40);
  }
  // Escape clears cmd's line; Ctrl+U clears sh's.
  stream.write(WINDOWS ? "\u001b" : "\u0015");
  return keyMs;
}

const SHELL = WINDOWS ? ["cmd.exe", "/d", "/k", "prompt", "$G"] : ["/bin/sh"];

/** A bare shell attached at 120x40, past its first prompt. */
async function shell(): Promise<{ address: string; stream: TerminalStream }> {
  const shellEnv: Record<string, string> = WINDOWS ? {} : { PS1: "$ ", HOME: scratch };
  if (writeBytes !== undefined) shellEnv["DORI_PTY_BUN"] = process.execPath;
  const run = await connection.call(
    "terminal.run",
    { argv: SHELL, cwd: scratch, env: shellEnv },
    { timeoutMs: STEP_MS },
  );
  const stream = await connection.attach({ terminal: run.address, cols: 120, rows: 40 });
  await arrival(stream, WINDOWS ? ">" : "$ ");
  return { address: run.address, stream };
}

interface Sample {
  readonly label: string;
  readonly round: number;
  readonly floodMs: number;
  readonly baseMs: number;
  readonly mibPerSec: number;
  readonly streamBytes: number;
  readonly echo: readonly number[];
  readonly shell: string;
}

async function measure(label: string, round: number): Promise<Sample> {
  const { address, stream } = await shell();
  try {
    const echo = await echoOnce(stream);
    const base = await floodOnce(stream, undefined);
    const full = await floodOnce(stream, PAYLOAD);
    if (writeBytes !== undefined && full.ms <= base.ms) throw new Error("Writer startup exceeded the flood time");
    const net = Math.max(1, full.ms - base.ms);
    return {
      label,
      round,
      floodMs: full.ms,
      baseMs: base.ms,
      mibPerSec: payloadBytes / 1024 / 1024 / (net / 1000),
      streamBytes: full.streamBytes,
      echo,
      shell: SHELL.join(" "),
    };
  } finally {
    await connection.call("terminal.kill", { terminal: address }, { timeoutMs: STEP_MS }).catch(() => undefined);
  }
}

const samples: Sample[] = [];
try {
  const warm = await shell();
  // One run of each before the rounds: the first program start and the first big write pay for cold caches.
  await floodOnce(warm.stream, undefined);
  await floodOnce(warm.stream, PAYLOAD);
  await connection.call("terminal.kill", { terminal: warm.address }, { timeoutMs: STEP_MS });
  for (let round = 0; round < ROUNDS; round += 1) {
    for (const label of round % 2 === 0 ? LABELS : LABELS.toReversed()) {
      // oxlint-disable-next-line no-await-in-loop -- one measurement at a time on the runner
      const sample = await measure(label, round);
      samples.push(sample);
      console.log(`pty-probe ${JSON.stringify({ ...sample, echo: undefined })}`);
    }
  }
} finally {
  writeFileSync(
    values.out,
    `${JSON.stringify(
      {
        kind: "pty-probe",
        platform: process.platform,
        arch: process.arch,
        hc: connection.hello.version,
        payloadBytes,
        writeBytes,
        samples,
      },
      null,
      2,
    )}\n`,
  );
  console.log(`pty-probe: ${samples.length} samples written to ${values.out}`);
  await stopCore();
}

/** Alive by the OS's own answer: signal 0 tests without sending. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Stops this probe's core and waits for it and its terminal holders to exit; any left after 20 s are ended by pid (they
 * are this probe's own scratch core). Only then is the scratch folder free on Windows: it is their working folder.
 */
async function stopCore(): Promise<void> {
  const status = (await connection.call("server.status", {}, { timeoutMs: STEP_MS }).catch(() => undefined)) as
    | { pid?: number; holders?: readonly { pid: number }[] }
    | undefined;
  const pids = [status?.pid, ...(status?.holders ?? []).map((holder) => holder.pid)].filter(
    (pid): pid is number => typeof pid === "number",
  );
  await connection.call("server.stop", {}, { timeoutMs: STEP_MS }).catch(() => undefined);
  if (child.exitCode === null) child.kill();
  await child.exited;
  const deadline = Date.now() + 20_000;
  // oxlint-disable-next-line no-await-in-loop -- the core is not our child: only its exit says it is done
  while (pids.some(alive) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));
  const left = pids.filter(alive);
  if (left.length > 0)
    console.warn(`pty-probe: core processes ${left.join(", ")} outlived server.stop by 20 s; ending them`);
  for (const pid of left) process.kill(pid, "SIGKILL");
  rmSync(scratch, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}
