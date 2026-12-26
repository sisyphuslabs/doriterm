#!/usr/bin/env bun
/**
 * The release proof for one computer: the packed app over a relay on this computer.
 *
 *   bun scripts/input-check/one-computer.ts <part> <new app> [old app]
 *
 * gate      a paste of 60 KB into a program that prints, the line away for 85 s; the old and the new build in turn, 10 each
 * commands  a command with Enter over breaks of 5, 45 and 85 s, the line closed and standing still, 5 each
 * page      the same in Chromium, on the web page of the same build: WEB_DIR is its folder
 * rest      the program restarted in a break of 6 s; a paste, the terminal left and opened again; the app's own host
 *           standing still for 45 s; 3 each
 *
 * An app is a folder with Doriterm.app or Doriterm.exe in it, or an unpacked AppImage. The relay is the tests' stand-in,
 * or the real one when DORIFACE_RELAY_DIR names its checkout. HC_BIN is the herdr-core, ROUNDS another number of rounds,
 * ONLY words of the rows to run. Exits 0 when every round of the new build was right, 1 when one was not, 2 when the check
 * proves nothing: a round that did not run, or an old build that never failed the gate, though it is known to; 3 when no
 * round ran at all.
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { connect as connectTls } from "node:tls";
import { endProcesses } from "../perf/process-memory.ts";
import type { Outcome } from "./cases.ts";
import { FIRST_OPEN } from "./first-open.ts";
import { treeOf } from "./processes.ts";

const [part = "", newApp = "", oldApp = ""] = process.argv.slice(2);
const NAME = "relay-doriface.omo.dev";
const ROUND_MS = 7 * 60_000;
const RELAY_DIR = process.env["DORIFACE_RELAY_DIR"] ?? "";

/** The app to start and the host it carries. */
function programsOf(app: string): { readonly app: string; readonly host: string } {
  const root = process.platform === "darwin" ? resolve(app, "Doriterm.app") : resolve(app);
  if (process.platform === "darwin")
    return {
      app: join(root, "Contents", "MacOS", "Doriterm"),
      host: join(root, "Contents", "Resources", "bin", "doriface-host"),
    };
  const name = readdirSync(root).find((each) => /^doriterm(?:\.exe)?$/i.test(each)) ?? "doriterm";
  const host = name.endsWith(".exe") ? "doriface-host.exe" : "doriface-host";
  return { app: join(root, name), host: join(root, "resources", "bin", host) };
}

const free = (port: number): Promise<boolean> =>
  new Promise((answer) => {
    const server = createServer().once("error", () => answer(false));
    server.listen(port, "127.0.0.1", () => server.close(() => answer(true)));
  });
/** The first of `count` ports in a row that nobody has. */
async function portsInARow(count: number, from: number): Promise<number> {
  for (let first = from; first < from + 2_000; first += count) {
    // oxlint-disable-next-line no-await-in-loop -- the first that is free
    const all = await Promise.all(Array.from({ length: count }, (_, at) => free(first + at)));
    if (all.every(Boolean)) return first;
  }
  throw new Error("no free ports");
}

const folder = mkdtempSync(join(tmpdir(), "gate-"));
const started: ChildProcess[] = [];
/** What the relay says stays in a file: its source is private, and this check's output is not. */
const start = (
  command: string,
  args: readonly string[],
  cwd: string,
  more: Record<string, string> = {},
): ChildProcess => {
  const child = spawn(command, args, { cwd, env: { ...process.env, ...more }, stdio: ["ignore", "pipe", "pipe"] });
  for (const stream of [child.stdout, child.stderr])
    stream?.on("data", (bytes: Buffer) => appendFileSync(join(folder, "relay.log"), bytes));
  started.push(child);
  return child;
};

/** The relay and its edge; resolves to the edge's first port once the relay answers through it. */
async function startRelay(): Promise<number> {
  writeFileSync(
    join(folder, "cert.conf"),
    `[req]\nprompt=no\ndistinguished_name=n\nx509_extensions=e\n[n]\nCN=${NAME}\n[e]\nsubjectAltName=DNS:${NAME}\n`,
  );
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "2",
      "-config",
      "cert.conf",
      "-keyout",
      "key.pem",
      "-out",
      "cert.pem",
    ],
    { cwd: folder, stdio: "ignore" },
  );
  const edge = await portsInARow(3, 29_400);
  const relay = RELAY_DIR === "" ? 0 : await portsInARow(1, 29_700);
  if (relay !== 0) {
    const home = join(folder, "relay-home");
    mkdirSync(home);
    const wrangler = ["dev", "--ip", "127.0.0.1", "--port", String(relay), "--inspector-port", "0"];
    start(
      join(RELAY_DIR, "node_modules", ".bin", "wrangler"),
      [...wrangler, "--upstream-protocol", "https", "--persist-to", join(folder, "relay-state")],
      RELAY_DIR,
      { HOME: home, WRANGLER_SEND_METRICS: "false" },
    );
  }
  start(process.execPath, [join(import.meta.dirname, "edge.ts"), folder, String(edge), String(relay), "85"], folder);
  const answers = (): Promise<boolean> =>
    new Promise((answer) => {
      const socket = connectTls({ host: "127.0.0.1", port: edge, servername: NAME, rejectUnauthorized: false }, () =>
        socket.write(`GET / HTTP/1.1\r\nHost: ${NAME}\r\nConnection: close\r\n\r\n`),
      );
      socket.once("data", (bytes: Buffer) => {
        answer(bytes.toString("latin1").startsWith("HTTP/"));
        socket.destroy();
      });
      for (const end of ["error", "close"]) socket.once(end, () => answer(false));
    });
  const deadline = Date.now() + 120_000;
  // oxlint-disable-next-line no-await-in-loop -- until the relay is up
  while (!(await answers())) {
    if (Date.now() > deadline) throw new Error("the relay did not answer within two minutes");
    // oxlint-disable-next-line no-await-in-loop -- as above
    await Bun.sleep(500);
  }
  return edge;
}

interface Row {
  readonly build: string;
  readonly outcome?: Outcome;
  readonly failure: string;
  /** How often the host said that it refused input for its age. */
  readonly refusals?: number;
  readonly trace?: readonly string[];
}
const RESULTS = resolve("shots", "gate.jsonl");

/** One round of one build, in a process and a scratch folder of its own; answers what it wrote down. */
async function round(build: "old" | "new", app: string, edge: number, way: string, name: string): Promise<Row> {
  const before = existsSync(RESULTS) ? readFileSync(RESULTS, "utf8") : "";
  const programs = programsOf(app);
  const child = spawn(process.execPath, [join(import.meta.dirname, "check.ts"), way, "1", name], {
    env: {
      ...process.env,
      APP: programs.app,
      HOST: programs.host,
      BUILD: build,
      ...(part === "open" ? { WEB_DIR: process.env[build === "old" ? "WEB_OLD" : "WEB_NEW"] ?? "" } : {}),
      RESULTS,
      SIZE: "60000",
      AWAY: "85",
      LIMIT: "100000",
      WIDTH: "1",
      LOCAL_RELAY: String(edge),
      // The app's host dials the relay's real name and gets this computer's certificate.
      NODE_TLS_REJECT_UNAUTHORIZED: "0",
      NODE_EXTRA_CA_CERTS: join(folder, "cert.pem"),
    },
    stdio: ["ignore", "ignore", "ignore"],
  });
  const over = setTimeout(() => endProcesses(treeOf(child.pid)), ROUND_MS);
  await new Promise((done) => child.once("exit", done));
  clearTimeout(over);
  const written = (existsSync(RESULTS) ? readFileSync(RESULTS, "utf8") : "").slice(before.length).trim();
  if (written === "") return { build, failure: "it ended without a word" };
  return JSON.parse(written) as Row;
}

const KINDS = [
  "whole",
  "told",
  "told, but WRONG",
  "SILENT LOSS",
  "whole, but WRONG",
  "NOT REFUSED BY THE HOST",
  "NOT RUN",
] as const;
type Verdict = (typeof KINDS)[number];
/** The kinds that fail a build: nothing may be missing without a word, twice, out of order, or lock the terminal. */
const BAD: ReadonlySet<Verdict> = new Set([
  "told, but WRONG",
  "SILENT LOSS",
  "whole, but WRONG",
  "NOT REFUSED BY THE HOST",
]);
/**
 * A line that stands still for 45 s and goes on hands the old command to the host: only its refusal stops it, and that the
 * host says itself. On Windows the command does not arrive with a build that cannot refuse either: without the host's word
 * the row proves nothing there and says so; the line still for 85 s and the one closed for 45 s prove it in any case.
 */
const REFUSED = "command with the line standing still 45 s";
export function verdictOf({ outcome, refusals = 0 }: Pick<Row, "outcome" | "refusals">, name: string): Verdict {
  if (outcome === undefined) return "NOT RUN";
  if (process.platform !== "win32" && name === REFUSED && refusals === 0 && outcome.note === undefined)
    return "NOT REFUSED BY THE HOST";
  if (/^(?:whole|once)/.test(outcome.arrived)) return outcome.note === undefined ? "whole" : "whole, but WRONG";
  if (outcome.notices.length === 0) return "SILENT LOSS";
  return outcome.note === undefined ? "told" : "told, but WRONG";
}

interface Step {
  readonly name: string;
  readonly way: "app" | "app-own-host" | "chromium";
  readonly rounds: number;
}
const COMMANDS = ["closed", "standing still"].flatMap((gone) =>
  [5, 45, 85].map((s) => `command with the line ${gone} ${s} s`),
);
const PARTS: Readonly<Record<string, readonly Step[]>> = {
  gate: [{ name: "grid", way: "app", rounds: 10 }],
  open: Object.keys(FIRST_OPEN).map((name) => ({ name, way: "chromium", rounds: 5 })),
  prints: [
    { name: "prints 1,100 lines, in view", way: "app", rounds: 3 },
    { name: "prints 1,100 lines, hidden tab", way: "app", rounds: 3 },
    { name: "prints 12,000 lines, in view", way: "app", rounds: 1 },
  ],
  commands: COMMANDS.map((name) => ({ name, way: "app", rounds: 5 })),
  page: COMMANDS.map((name) => ({ name, way: "chromium", rounds: 5 })),
  rest: [
    { name: "program restarted in a break of 6 s", way: "app", rounds: 3 },
    { name: "paste and leave and come back", way: "app", rounds: 3 },
    { name: "command with the line standing still 45 s", way: "app-own-host", rounds: 3 },
  ],
};

/** Nothing ran: the script itself could not. */
let code = 3;
try {
  const steps = PARTS[part]?.filter(({ name }) => name.includes(process.env["ONLY"] ?? ""));
  if (steps === undefined || newApp === "") throw new Error("which part, of which app?");
  mkdirSync("shots", { recursive: true });
  rmSync(RESULTS, { force: true });
  const edge = await startRelay();
  const apps = [
    ["old", part === "gate" || part === "prints" || part === "open" ? oldApp : ""] as const,
    ["new", newApp] as const,
  ].filter(([, app]) => app !== "");
  const all: { readonly build: string; readonly title: string; readonly verdict: Verdict }[] = [];
  const most = Math.max(...steps.map(({ rounds }) => Number(process.env["ROUNDS"] || rounds)));
  for (let at = 1; at <= most; at += 1)
    for (const { name, way, rounds } of steps)
      for (const [build, app] of at <= Number(process.env["ROUNDS"] || rounds) ? apps : []) {
        // oxlint-disable-next-line no-await-in-loop -- one app at a time
        const row = await round(build, app, edge, way, name);
        const { outcome, failure } = row;
        const verdict = verdictOf(row, name);
        const title = `${name === "grid" ? "60 KB, line away 85 s" : name} (${way})`;
        all.push({ build, title, verdict });
        const seen =
          outcome === undefined
            ? failure
            : `arrived ${outcome.arrived}; notice ${outcome.notices.join(" / ") || "none"}${outcome.use === undefined ? "" : `; ${outcome.use}`}${outcome.note === undefined ? "" : `; ${outcome.note}`}`;
        console.log(
          `round ${at} | ${title} | ${build} | ${verdict} | ${seen}; refused by the host: ${row.refusals ?? 0}${name === REFUSED && process.platform === "win32" && (row.refusals ?? 0) === 0 ? "; PROVES NOTHING ON WINDOWS" : ""}`,
        );
        if (outcome === undefined) for (const step of row.trace ?? []) console.log(`    ${step}`);
      }
  console.log(`\n| Row | Build | ${KINDS.join(" | ")} |\n| --- | --- |${" ---: |".repeat(KINDS.length)}`);
  for (const line of new Set(all.map(({ title, build }) => `${title} | ${build}`))) {
    const mine = all.filter(({ title, build }) => `${title} | ${build}` === line);
    console.log(
      `| ${line} | ${KINDS.map((kind) => mine.filter(({ verdict }) => verdict === kind).length).join(" | ")} |`,
    );
  }
  const bad = all.some(({ build, verdict }) => build === "new" && BAD.has(verdict));
  const olds = all.filter(({ build }) => build === "old");
  const unproven =
    all.some(({ verdict }) => verdict === "NOT RUN") ||
    (olds.length > 0 && !olds.some(({ verdict }) => BAD.has(verdict)));
  code = all.every(({ verdict }) => verdict === "NOT RUN") ? 3 : bad ? 1 : unproven ? 2 : 0;
  console.log(
    [
      "\nPASSED.",
      "\nFAILED.",
      "\nPROVES NOTHING: a round did not run, or the old build never failed.",
      "\nNOTHING RAN.",
    ][code],
  );
} catch (error) {
  console.log(`the check itself failed: ${String(error)}`);
} finally {
  endProcesses(started.flatMap(({ pid }) => treeOf(pid)));
  rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
process.exit(code);
