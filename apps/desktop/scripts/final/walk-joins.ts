#!/usr/bin/env bun
/**
 * Joins two computers again and again, and says how long the other one takes to stand in this one's list. Nothing is typed.
 *
 *   OUT=<folder> HC_BIN=<herdr-core> bun scripts/final/walk-joins.ts <new build> <old build>
 *
 * The two builds take turns, ROUNDS (10) joins each. Every other pair starts in a fresh home; the ones between share the
 * home, as the rounds of walk-two do on GitHub. COMES_MS (200000) is how long a computer may take. Ends with 0, with 1 if
 * one took longer than 30 s or never came, with 3 if none was tried.
 */
import { DEFAULT_RELAY_URL } from "@doriface/crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { Budget } from "./budget.ts";
import { leadTo } from "./line.ts";
import { startLocalRelay } from "./local-relay.ts";
import { machine } from "./machine.ts";
import { otherComputer } from "./other-computer.ts";
import { open, programsIn } from "./places.ts";

const LONG_S = 30;
process.env["COMES_MS"] ??= "200000";
const out = process.env["OUT"] || "walk-joins";
mkdirSync(out, { recursive: true });
const [newer, older] = process.argv.slice(2);
if (newer === undefined || older === undefined) throw new Error("two builds: the new one, the old one");
const relayName = new URL(DEFAULT_RELAY_URL).hostname;
const budget = new Budget(relayName, Number.POSITIVE_INFINITY);
const relay = await startLocalRelay(process.env["RELAY_DIR"] ?? "", relayName);
leadTo(relay.ports);
console.log(`${process.platform} ${process.arch}, ${machine()}`);

const rows: { readonly build: string; readonly home: string; readonly seconds: number | undefined }[] = [];
/** When a line of a host's log was written; NaN for one without a time. */
const writtenAt = (entry: string): number => Date.parse(/\d{4}-\d\d-\d\dT[\d:.]+Z/.exec(entry)?.[0] ?? "");

let leftAt: number | undefined;
/** What the host here did after the join: how long it had been on the relay, each failed add with its reason, each wait. */
function addsIn(lines: readonly string[]): string {
  const mine = lines.filter((entry) => entry.startsWith("HOST HERE") && !Number.isNaN(writtenAt(entry)));
  const joined = mine.findLast((entry) => /mesh join from "build-box"/.test(entry));
  if (joined === undefined) return "no join in the host's log";
  const since = (entry: string): string => ((writtenAt(entry) - writtenAt(joined)) / 1000).toFixed(1);
  const relayed = mine.findLast((entry) => entry.includes("relay: connected") && writtenAt(entry) <= writtenAt(joined));
  const adds = mine.filter((entry) => /add(?:ing|ed) machine/.test(entry) && writtenAt(entry) >= writtenAt(joined));
  const told = [...new Set(adds)].map((entry) => {
    const why = /failed \((\w+)\): (.*?); retrying/.exec(entry);
    return why === null
      ? `${since(entry)} s added`
      : `${since(entry)} s failed (${why[1]}: ${why[2]?.split("doriface-host connect: ").at(-1)})`;
  });
  const apart =
    leftAt === undefined
      ? "the first"
      : `${((writtenAt(joined) - leftAt) / 1000).toFixed(1)} s after the last one left`;
  return `${apart}; host on the relay for ${relayed === undefined ? "?" : -Number(since(relayed))} s at the join; ${told.join(", ") || "no add in the log"}`;
}

const secondOf = (states: readonly string[], state: string): number | undefined => {
  const at = states.find((entry) => entry.endsWith(` ${state}`));
  return at === undefined ? undefined : Number.parseFloat(at);
};

async function joinOnce(build: "new" | "old", home: "fresh" | "shared", round: number): Promise<void> {
  process.env["FRESH_HOME"] = home === "fresh" ? "1" : "0";
  const programs = programsIn(build === "new" ? (newer ?? "") : (older ?? ""));
  const what = `${build} | ${home} home | round ${round}`;
  const endings: (() => Promise<string>)[] = [];
  let seconds: number | undefined;
  let said = "";
  try {
    const opened = await open("app", budget, programs, `j${process.pid}`);
    endings.push(opened.end);
    const other = await otherComputer("mesh", opened, programs.host, budget, `j${process.pid}-b`);
    endings.unshift(other.end);
    const { states } = other.came;
    seconds = secondOf(states, "connected");
    const listed = states.find((entry) => !entry.endsWith(" not listed"));
    said = `${other.version} | listed after ${Number.parseFloat(listed ?? "")} s, connected after ${seconds} s | joined at try ${other.came.try} | ${states.join(", ")}`;
    const lines = await other.report();
    said += ` | ${addsIn(lines)}`;
    if ((seconds ?? 0) > LONG_S) for (const entry of lines) console.log(`    ${entry}`);
  } catch (error) {
    // What a computer that never came leaves behind is printed where it was waited for.
    said = `NEVER, OR NOT TRIED: ${String(error).split("\n")[0]?.slice(0, 200)}`;
  }
  rows.push({ build, home, seconds });
  const row = `JOIN | ${what} | ${said} | ${machine().replace(/,? \d+ processes.*/, "")}`;
  console.log(row);
  appendFileSync(join(out, "joins.md"), `${row}\n`);
  // oxlint-disable-next-line no-await-in-loop -- the other computer first
  for (const end of endings) console.log(`    ${await end().catch((error: unknown) => String(error).split("\n")[0])}`);
  leftAt = Date.now();
}

for (let round = 1; round <= Number(process.env["ROUNDS"] || "10"); round += 1)
  for (const build of ["new", "old"] as const)
    // oxlint-disable-next-line no-await-in-loop -- one join after the other
    await joinOnce(build, round % 2 === 1 ? "shared" : "fresh", round);
relay.end();

console.log("\n| Build | Home | Joins | Connected within 30 s | Longer | Never or not tried | Longest, s |");
console.log("| --- | --- | ---: | ---: | ---: | ---: | ---: |");
for (const build of ["new", "old"])
  for (const home of ["shared", "fresh"]) {
    const times = rows.filter((row) => row.build === build && row.home === home).map(({ seconds }) => seconds);
    const came = times.filter((each) => each !== undefined);
    const quick = came.filter((each) => each <= LONG_S).length;
    console.log(
      `| ${build} | ${home} | ${times.length} | ${quick} | ${came.length - quick} | ${times.length - came.length} | ${Math.max(0, ...came)} |`,
    );
  }
const bad = rows.some(({ seconds }) => seconds === undefined || seconds > LONG_S);
process.exit(rows.every(({ seconds }) => seconds === undefined) ? 3 : bad ? 1 : 0);
