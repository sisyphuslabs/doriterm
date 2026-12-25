#!/usr/bin/env bun
/**
 * Whether input survives a broken connection in a published release (#5182, #5183, #5149, #5063). Each run has its own
 * host, page or app, and terminal, in which a program writes down every byte it is given.
 *
 *   bun scripts/input-check/check.ts <ways> <runs> [cases]
 *
 * Ways: chromium, webkit-phone, app, app-own-host. In the environment: HOST, the released host's program; APP, the installed
 * app's (for the app ways); LIMIT, connections to the hosted relay a minute, all together (40); WIDTH, runs at once (3).
 * Prints every run as it ends and a table at the end. Exits 1 when input was lost without a word or arrived twice, and stops
 * at the first refusal of the relay.
 */
import { spawnSync } from "node:child_process";
import { DEFAULT_RELAY_URL } from "@doriface/crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WINDOWS } from "../perf/app-session.ts";
import {
  fileCut,
  keysAtReturn,
  type Outcome,
  pasted,
  pasteOverStop,
  type Place,
  seenBy,
  silentLine,
  typedAway,
  typedBeforeCut,
} from "./cases.ts";
import { Budget } from "./line.ts";
import { record, timersOf } from "./own-terminal.ts";
import { saidConnected } from "./proof.ts";
import { open, type Way } from "./places.ts";

/** 2 Mbit/s, in bytes. */
const SLOW = 250_000;

const heldBehindPaste = (away: number): ((place: Place) => Promise<Outcome>) =>
  pasteOverStop({ kind: "held", rate: 50_000, bytes: 60_000, midway: 20_000, away, typed: "q" });
const CASES: Readonly<Record<string, (place: Place) => Promise<Outcome>>> = {
  "typed, back after 5 s": typedAway(5),
  "typed, back after 63 s": typedAway(63),
  "typed, back after 85 s": typedAway(85),
  "cut in a large paste": pasted({}),
  "cut in a slow large paste": pasted({ rate: SLOW }),
  "silent in a slow large paste": pasted({ rate: SLOW, ends: "silent" }),
  "line held 15 s in a slow paste": pasteOverStop({ kind: "held", rate: SLOW }),
  "keys in a held paste of 500 KB": pasteOverStop({
    kind: "held",
    rate: SLOW,
    typed: "qwertyui",
    bytes: 500_000,
    midway: 100_000,
  }),
  "keys while the line is held": pasteOverStop({ kind: "held", rate: SLOW, typed: "qwertyui" }),
  "a key behind a paste, line held 20 s": heldBehindPaste(20),
  "a key behind a paste, line held 30 s": heldBehindPaste(30),
  "line shut 15 s in a slow paste": pasteOverStop({ kind: "closed", rate: SLOW }),
  "keys while the line is shut": pasteOverStop({ kind: "closed", rate: SLOW, typed: "qwertyui" }),
  "keys behind a slow paste, line cut": pasted({ rate: SLOW, typed: "typed-behind;" }),
  "keys behind a slow paste, line stays": pasted({
    bytes: 1_000_000,
    rate: SLOW,
    ends: "none",
    typed: "typed-behind;",
  }),
  "cut in a slow paste of 60 KB": pasted({
    bytes: 60_000,
    rate: SLOW,
    midway: 30_000,
    talks: true,
  }),
  "landed line away for 45 s": pasted({ bytes: 60_000, rate: 50_000, landed: 16_384, talks: true, away: 45 }),
  "landed line away for 85 s": pasted({ bytes: 60_000, rate: 50_000, landed: 16_384, talks: true, away: 85 }),
  "the same, line away for 85 s": pasted({
    bytes: 60_000,
    rate: 50_000,
    midway: 30_000,
    talks: true,
    away: 85,
  }),
  "words typed just before a cut of 85 s": typedBeforeCut({ rate: 50_000, away: 85 }),
  "words just before it, very slow line": typedBeforeCut({ rate: 5_000, away: 85 }),
  "typed into a silent line": silentLine,
  "cut in a 5 MB file": fileCut,
  "four keys at the return": keysAtReturn("tries", Number(process.env["AWAY"] ?? "85")),
  "a key every 200 ms from the return": keysAtReturn("stream"),
};
/** #5183, open: a large paste when the line breaks loses its rest, mostly without a notice. Counted apart. */
const KNOWN: ReadonlySet<string> = new Set([
  "cut in a large paste",
  "cut in a slow large paste",
  "silent in a slow large paste",
  "line shut 15 s in a slow paste",
  "keys while the line is shut",
  "keys behind a slow paste, line cut",
]);
/** What a run may need of the count: a page's and its host's connections, before and after the break. */
const RUN_CONNECTIONS = 16;

const possible = (way: Way, name: string): boolean => {
  if (way !== "app-own-host") return true;
  if (name === "cut in a large paste" || name === "cut in a 5 MB file") return true;
  return name === "typed, back after 63 s" && !WINDOWS;
};

const [ways = "", runs = "5", only = ""] = process.argv.slice(2);
const programs = { host: process.env["HOST"] ?? "", app: process.env["APP"] ?? "" };
const LIMIT = Number(process.env["LIMIT"] ?? "40");
const budget = new Budget(new URL(DEFAULT_RELAY_URL).hostname, LIMIT);
/** `cut in a slow:10,silent`: the cases whose names hold these words, with how many runs when not `runs`. */
const chosen = only.split(",").map((part) => {
  const [words = "", count = runs] = part.split(":");
  return { words, count: Number(count) };
});
const wanted = (name: string): number => chosen.find(({ words }) => name.includes(words))?.count ?? 0;
const jobs = Array.from({ length: Math.max(...chosen.map(({ count }) => count)) }, (_, at) => at + 1).flatMap((run) =>
  ways.split(",").flatMap((way) =>
    Object.keys(CASES)
      .filter((name) => run <= wanted(name) && possible(way as Way, name))
      .map((name) => ({ way: way as Way, name, run })),
  ),
);
mkdirSync("shots", { recursive: true });

interface Row {
  readonly way: Way;
  readonly name: string;
  readonly outcome: Outcome | undefined;
  readonly empty: boolean;
}
const rows: Row[] = [];

const STILL_MS = 2_000;
const stoodStill = (timers: string): string[] => {
  const gaps = [...timers.matchAll(/"(\w+)":(\d+)/g)].filter(([, , ms]) => Number(ms) > STILL_MS);
  return gaps.length === 0
    ? []
    : [`THE PAGE STOOD STILL: ${gaps.map(([, kind, ms]) => `${kind} ${ms} ms`).join(", ")}`];
};

async function one({ way, name, run }: (typeof jobs)[number], at: number): Promise<void> {
  await budget.room(Math.min(RUN_CONNECTIONS, LIMIT));
  if (budget.stopped !== undefined) return;
  const from = Date.now();
  const trace: string[] = [];
  const say = (line: string): void =>
    void trace.push(`${new Date().toISOString().slice(11, 23)} ${((Date.now() - from) / 1000).toFixed(1)} s ${line}`);
  const title = `${way} | ${name} | run ${run}`;
  let outcome: Outcome | undefined;
  let failure = "";
  let empty: readonly string[] = [];
  let tail = "";
  try {
    const opened = await open(way, budget, programs, `${process.pid}-${at}`);
    try {
      const file = await record(opened);
      say("the terminal records");
      const before = await timersOf(opened.page);
      say(before);
      if (way === "safari") spawnSync("screencapture", ["-x", `shots/${at}-while-it-runs.png`], { timeout: 5_000 });
      const test = CASES[name];
      if (test === undefined) throw new Error("no such case");
      outcome = await test({ page: opened.page, file, fault: opened.fault, say });
      const meanwhile = await timersOf(opened.page);
      say(`during the case: ${meanwhile}`);
      // The line was not the page's only way: whatever the outcome says, it says nothing about the product.
      // Nor does a run whose page stood still: the PO counts only one that drew all the time, as in front of a person.
      empty = [
        ...stoodStill(before),
        ...stoodStill(meanwhile),
        ...saidConnected(await seenBy(opened.page), opened.line.downs),
        ...[...opened.around].map((other) => `beside our line while it was away: ${other}`),
      ];
      for (const { from: cut, to } of opened.line.downs)
        say(
          `the line was away from ${new Date(cut).toISOString().slice(11, 23)} for ${((to - cut) / 1000).toFixed(1)} s`,
        );
    } catch (error) {
      failure = String(error).split("\n")[0] ?? "";
    }
    if (outcome?.ok !== true) {
      await opened.page.screenshot({ path: `shots/${at}.png`, timeout: 5_000 }).catch(() => undefined);
      // What the terminal was given: the run's own folder is removed at its end.
      const given = join(opened.folder, "received");
      if (existsSync(given)) copyFileSync(given, `shots/${at}.received`);
    }
    const hostLog = join(opened.folder, "host.log");
    const said = existsSync(hostLog) ? readFileSync(hostLog, "utf8") : "";
    say(
      `HOSTLOG no host answer: ${said.split("no host answer").length - 1}, uplink closed: ${said.split("uplink closed").length - 1}`,
    );
    if (process.env["KEEP"] !== undefined) writeFileSync(process.env["KEEP"], said);
    const refusal = await opened.refusal();
    if (refusal !== undefined) budget.stopped = refusal;
    tail = `${opened.versions}; connections ${opened.connections()}; left ${await opened.end()}`;
  } catch (error) {
    failure = String(error).split("\n")[0] ?? "";
  }
  rows.push({ way, name, outcome, empty: empty.length > 0 });
  // One case can fail to run alone. What keeps three in a row from running keeps the next ones, too.
  if (rows.length >= 3 && rows.slice(-3).every((row) => row.outcome === undefined))
    budget.stopped ??= `three runs in a row did not happen: ${failure}`;
  const words =
    outcome === undefined
      ? `NOT RUN: ${failure}`
      : `${empty.length > 0 ? `VOID (${empty.join("; ")})` : outcome.ok ? "ok" : "FAILED"}: arrived ${outcome.arrived}; notice ${outcome.notices.join(" / ") || "none"}${outcome.note === undefined ? "" : `; ${outcome.note}`}`;
  console.log(`${title} | ${words} | ${tail}`);
  if (outcome?.ok !== true || empty.length > 0 || process.env["TRACE"] === "1")
    for (const line of trace) console.log(`    ${line}`);
}

const queue = jobs.entries();
await Promise.all(
  Array.from({ length: Number(process.env["WIDTH"] ?? "3") }, async () => {
    // oxlint-disable-next-line no-await-in-loop -- a worker's runs are one after the other
    for (const [at, job] of queue) await one(job, at);
  }),
);

console.log(
  `\n| Place | Case | Runs | Arrived whole, once | Not or not all, with a notice | FAILED | Not run | VOID |`,
);
console.log(`| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |`);
for (const way of ways.split(",") as Way[])
  for (const name of Object.keys(CASES)) {
    const mine = rows.filter((row) => row.way === way && row.name === name);
    if (mine.length === 0) continue;
    const good = mine.flatMap(({ outcome, empty }) => (outcome?.ok === true && !empty ? [outcome] : []));
    const whole = good.filter(({ arrived }) => /^(?:once|whole)/.test(arrived)).length;
    const failed = mine.filter(({ outcome, empty }) => outcome?.ok === false && !empty).length;
    const empties = mine.filter(({ empty }) => empty).length;
    const none = mine.filter(({ outcome }) => outcome === undefined).length;
    console.log(
      `| ${way} | ${name}${KNOWN.has(name) ? " (KNOWN, #5183)" : ""} | ${mine.length} | ${whole} | ${good.length - whole} | ${failed} | ${none} | ${empties} |`,
    );
  }
console.log(`\nConnections to the hosted relay: ${budget.total}, at most ${budget.most} in a minute.`);
if (budget.stopped !== undefined) console.log(`STOPPED: ${budget.stopped}`);
if (rows.length < jobs.length) console.log(`${jobs.length - rows.length} runs were not started.`);
process.exit(
  budget.stopped !== undefined ||
    rows.length < jobs.length ||
    rows.some(({ outcome, empty }) => outcome?.ok !== true || empty)
    ? 1
    : 0,
);
