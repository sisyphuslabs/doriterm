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
 *   bun apps/host/scripts/pty-probe.ts --hc <hc> [--rounds 5] [--labels a1,a2] [--mib 8] [--keys 40] --out <file.json>
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
const END = "FLOOD-END";

const scratch = mkdtempSync(join(tmpdir(), "pty-probe-"));
const payload = join(scratch, "payload.txt");
// Printable lines of 79 columns, so no line wraps on the 120-column terminal and nothing is a control sequence.
const line = `${"0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ".repeat(2).slice(0, 77)}\r\n`;
writeFileSync(payload, line.repeat(Math.ceil((MIB * 1024 * 1024) / line.length)));
const payloadBytes = Math.ceil((MIB * 1024 * 1024) / line.length) * line.length;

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

const flood = (file: string | undefined): string[] => {
  if (WINDOWS) return ["cmd.exe", "/d", "/c", file === undefined ? `echo ${END}` : `type "${file}" & echo ${END}`];
  return ["/bin/sh", "-c", file === undefined ? `echo ${END}` : `cat '${file}'; echo ${END}`];
};

/** Resolves once `text` has arrived on the stream, with the stream's byte count by then. */
function arrival(stream: TerminalStream, text: string): Promise<number> {
  const decoder = new TextDecoder();
  let tail = "";
  let bytes = 0;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${text} did not arrive within ${STEP_MS} ms`)), STEP_MS);
    stream.onData((chunk) => {
      bytes += chunk.byteLength;
      tail = (tail + decoder.decode(chunk, { stream: true })).slice(-256);
      if (tail.includes(text)) {
        clearTimeout(timer);
        resolve(bytes);
      }
    });
  });
}

async function floodOnce(file: string | undefined): Promise<{ ms: number; streamBytes: number }> {
  const started = performance.now();
  const run = await connection.call(
    "terminal.run",
    { argv: flood(file), cwd: scratch, env: {} },
    { timeoutMs: STEP_MS },
  );
  const stream = await connection.attach({ terminal: run.address, cols: 120, rows: 40 });
  const streamBytes = await arrival(stream, END);
  const ms = performance.now() - started;
  await connection.call("terminal.kill", { terminal: run.address }, { timeoutMs: STEP_MS }).catch(() => undefined);
  return { ms, streamBytes };
}

const quiet = (stream: TerminalStream, ms: number): Promise<void> =>
  new Promise((resolve) => {
    let timer = setTimeout(resolve, ms);
    const stop = stream.onData(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        stop();
        resolve();
      }, ms);
    });
  });

async function echoOnce(): Promise<{ shell: string; keyMs: number[] }> {
  const argv = WINDOWS ? ["cmd.exe", "/d", "/k", "prompt", "$G"] : ["/bin/sh"];
  const run = await connection.call(
    "terminal.run",
    { argv, cwd: scratch, env: WINDOWS ? {} : { PS1: "$ ", HOME: scratch } },
    { timeoutMs: STEP_MS },
  );
  const stream = await connection.attach({ terminal: run.address, cols: 120, rows: 40 });
  await arrival(stream, WINDOWS ? ">" : "$ ");
  await quiet(stream, 300);
  const keyMs: number[] = [];
  for (let key = 0; key < KEYS; key += 1) {
    const char = String.fromCharCode(97 + (key % 26));
    // oxlint-disable-next-line no-await-in-loop -- one key at a time, each on a quiet line
    const ms = await new Promise<number>((resolve) => {
      const sent = performance.now();
      const stop = stream.onData(() => {
        stop();
        resolve(performance.now() - sent);
      });
      stream.write(char);
    });
    keyMs.push(ms);
    // oxlint-disable-next-line no-await-in-loop -- the echo's own trailing output settles before the next key
    await quiet(stream, 40);
  }
  await connection.call("terminal.kill", { terminal: run.address }, { timeoutMs: STEP_MS }).catch(() => undefined);
  return { shell: argv.join(" "), keyMs };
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

const samples: Sample[] = [];
try {
  // One run of each before the rounds: the first process start and the first attach pay for cold caches.
  await floodOnce(undefined);
  await floodOnce(payload);
  for (let round = 0; round < ROUNDS; round += 1) {
    for (const label of round % 2 === 0 ? LABELS : LABELS.toReversed()) {
      // oxlint-disable-next-line no-await-in-loop -- one measurement at a time on the runner
      const base = await floodOnce(undefined);
      // oxlint-disable-next-line no-await-in-loop -- as above
      const full = await floodOnce(payload);
      // oxlint-disable-next-line no-await-in-loop -- as above
      const echo = await echoOnce();
      const net = Math.max(1, full.ms - base.ms);
      const sample: Sample = {
        label,
        round,
        floodMs: full.ms,
        baseMs: base.ms,
        mibPerSec: payloadBytes / 1024 / 1024 / (net / 1000),
        streamBytes: full.streamBytes,
        echo: echo.keyMs,
        shell: echo.shell,
      };
      samples.push(sample);
      console.log(`pty-probe ${JSON.stringify({ ...sample, echo: undefined })}`);
    }
  }
} finally {
  await connection.call("server.stop", {}, { timeoutMs: STEP_MS }).catch(() => undefined);
  if (child.exitCode === null) child.kill();
  await child.exited;
  rmSync(scratch, { recursive: true, force: true });
}

writeFileSync(
  values.out,
  `${JSON.stringify(
    {
      kind: "pty-probe",
      platform: process.platform,
      arch: process.arch,
      hc: connection.hello.version,
      payloadBytes,
      samples,
    },
    null,
    2,
  )}\n`,
);
console.log(`pty-probe: ${samples.length} samples written to ${values.out}`);
