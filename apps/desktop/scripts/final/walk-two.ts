#!/usr/bin/env bun
/**
 * Two computers on this one, with the packed app of one build: what becomes of input typed as the line between them is
 * away, and whether the terminal comes back. One line per run, no codes and no links in it.
 *
 *   BUILD=<folder> [RELAY_DIR=<checkout>, else the tests' stand-in] OUT=<folder> HC_BIN=<herdr-core> bun scripts/final/walk-two.ts [hand,mesh]
 *
 * Ends with 0, with 1 if a row is wrong, with 2 if nothing is wrong but something did not run. APP and HOST name the two
 * programs where the folder is laid out in another way. OTHER_HOST is another release's host for
 * the second computer. BREAKS, in seconds, is 5,45,85. HOWS, INPUTS and RUNS choose rows; PAGE=web: the web page in
 * WEB_DIR behind HOST, in the browser. REFUSES=0: hosts from before late input is refused, which can only be told. HOSTED=1: over the hosted relay, counted, the shortest break only.
 */
import { DEFAULT_RELAY_URL } from "@doriface/crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterBreak } from "./after-break.ts";
import { Budget } from "./budget.ts";
import { leadTo } from "./line.ts";
import { startLocalRelay } from "./local-relay.ts";
import { machine } from "./machine.ts";
import { type Away, type Gone, type Other, otherComputer, type Way } from "./other-computer.ts";
import { record } from "./own-terminal.ts";
import { inUseAgain, recordThere } from "./other-terminal.ts";
import { type Opened, open, type Way as Place } from "./places.ts";
import { type Input, typedInBreak } from "./typed-in-break.ts";
import { whyNot } from "./why-not.ts";

const env = (name: string): string => process.env[name] ?? "";
const hosted = env("HOSTED") === "1";
const out = env("OUT") || "walk-two";
mkdirSync(out, { recursive: true });
/** Where the two programs lie in an unpacked build: an AppImage's folder, macOS' app or an installed folder on Windows. */
const LAID_OUT = {
  linux: ["squashfs-root/Doriterm", "squashfs-root/resources/bin/doriface-host"],
  darwin: ["Doriterm.app/Contents/MacOS/Doriterm", "Doriterm.app/Contents/Resources/bin/doriface-host"],
  win32: ["Doriterm.exe", "resources/bin/doriface-host.exe"],
} as const;
const [app, host] =
  LAID_OUT[process.platform === "darwin" || process.platform === "win32" ? process.platform : "linux"];
// Whole paths: the programs are started from folders of their own.
const programs = {
  app: resolve(env("APP") || join(env("BUILD"), app)),
  host: resolve(env("HOST") || join(env("BUILD"), host)),
};
const relayName = new URL(DEFAULT_RELAY_URL).hostname;
const budget = new Budget(relayName, hosted ? 40 : Number.POSITIVE_INFINITY);
const relay = hosted
  ? undefined
  : await startLocalRelay(env("RELAY_DIR"), relayName).catch((error: unknown) => {
      console.log(`NO RELAY, nothing was run: ${String(error).split("\n")[0]}`);
      process.exit(2);
    });
if (relay !== undefined) leadTo(relay.ports);
const breaks = (hosted ? "5" : env("BREAKS") || "5,45,85").split(",").map(Number);
console.log(`${process.platform} ${process.arch}, ${machine()}`);

const hows = (env("HOWS") || "ends,stands").split(",") as ("ends" | "stands")[];
const inputs = (env("INPUTS") || "20 keys,command + Enter")
  .split(",")
  .flatMap((input) => Array.from({ length: Number(env("RUNS") || "1") }, () => input as Input));
let wrong = 0;
let unproven = 0;
const line = (verdict: "ok" | "limit" | "FAIL" | "NOT RUN", what: string, said: string): void => {
  if (verdict === "FAIL") wrong += 1;
  if (verdict === "NOT RUN") unproven += 1;
  const row = `| ${verdict} | ${what} | ${said} |`;
  console.log(row);
  appendFileSync(join(out, "table.md"), `${row}\n`);
};
/** The first line of an error, without anything that could be a link or a code. */
const short = (error: unknown): string =>
  String(error)
    .split("\n")[0]
    ?.replaceAll(/\S*(?:#|:\/\/)\S*/g, "<...>")
    .slice(0, 200) ?? "";

async function withTwo(
  place: Place,
  way: Way,
  what: string,
  steps: (opened: Opened, other: Other, file: string) => Promise<void>,
): Promise<void> {
  const endings: (() => Promise<string>)[] = [];
  let shown: Opened | undefined;
  const at = `${process.pid}-${way}${place === "chromium" ? "-web" : ""}`;
  try {
    if (hosted) await budget.room(20);
    const opened = await open(place, budget, programs, at);
    shown = opened;
    endings.push(opened.end);
    const reached: Way = hosted && way === "mesh" ? "mesh-net" : way;
    const other = await otherComputer(reached, opened, env("OTHER_HOST") || programs.host, budget, `${at}-b`);
    endings.unshift(other.end);
    console.log(`${what}: the other computer has ${other.version}${other.note}`);
    const { file, presses } = await recordThere(opened, other);
    // One that came only at a later press must not look like any other.
    const late = presses === 1 ? "" : `; OPENED AT PRESS ${presses}`;
    await steps(opened, { ...other, note: other.note + late }, file);
  } catch (error) {
    line("NOT RUN", what, short(error));
    // What kept a press from its button stands further down in the error.
    const kept = String(error)
      .split("\n")
      .filter((said) => /intercepts|not stable|viewport|not visible/.test(said));
    for (const said of new Set(kept)) console.log(`PRESS ${short(said.trim())}`);
    if (shown !== undefined) {
      await shown.page
        .screenshot({ path: join(out, `${what.replaceAll(/\W+/g, "-")}.png`), timeout: 5_000 })
        .catch(() => undefined);
      for (const said of await whyNot(shown)) console.log(said);
    }
  }
  for (const end of endings) {
    // oxlint-disable-next-line no-await-in-loop -- the other computer first
    console.log(`${what}: ${short(await end().catch((error: unknown) => error))}`);
  }
}

const nothingOpened = (): Promise<string> => Promise.resolve("nothing was opened");

/** The person's own computer: the page's line to it is the one that goes. */
async function withOwn(
  what: string,
  steps: (opened: Opened, line: Gone, file: string) => Promise<void>,
): Promise<void> {
  let ending = nothingOpened;
  try {
    const opened = await open("chromium", budget, programs, `${process.pid}-own`);
    ending = opened.end;
    const { fault } = opened;
    const away = (how?: Away): void => (how === "stands" ? fault.pause?.() : fault.away());
    await steps(opened, { away, back: async () => fault.back() }, await record(opened));
  } catch (error) {
    line("NOT RUN", what, short(error));
  }
  console.log(`${what}: ${short(await ending().catch((error: unknown) => error))}`);
}

/** What is typed as the middle line ends, or stands still, for so long. */
const typing = (way: "own" | "hand" | "mesh"): Promise<void> => {
  const steps = async (opened: Opened, other: Gone, file: string): Promise<void> => {
    for (const seconds of breaks)
      for (const how of hows)
        for (const input of inputs) {
          const what = `${way} | line ${how} ${seconds} s | ${input}`;
          // oxlint-disable-next-line no-await-in-loop -- one run after the other in one terminal
          const { verdict, said } = await typedInBreak(opened, other, file, {
            seconds,
            how,
            input,
            judged: way !== "hand" && env("REFUSES") !== "0",
          });
          // oxlint-disable-next-line no-await-in-loop -- as above
          const again = await inUseAgain(opened, file);
          line(
            again ? verdict : "FAIL",
            what,
            `${said}; ${again ? "in use again" : "NOT IN USE AGAIN"}${"note" in other ? other.note : ""}`,
          );
          if (!again) return;
        }
  };
  return way === "own"
    ? withOwn("own, typing", steps)
    : withTwo(env("PAGE") === "web" ? "chromium" : "app-own-host", way, `${way}, typing`, steps);
};

/** The other computer is away, the page as well, for more than a minute, and the page is back first (#5358). */
const comesBack = (way: "hand" | "mesh"): Promise<void> =>
  withTwo("app", way, `${way}, page back first`, async (opened, other, file) => {
    process.env["WAKE_AT"] = "3000";
    process.env["PAGE_MS"] = "75000";
    process.env["QUIET_MS"] = "45000";
    process.env["STANDS_MS"] = "60000";
    const picture = join(out, `${way}-back`);
    const seen = await afterBreak(opened, other, file, { awayMs: 100_000, picture });
    const screen = seen.errorAt === undefined ? "no error screen" : `ERROR SCREEN, button: ${seen.button}`;
    const good = !seen.stoodStill && seen.usable && seen.told !== "";
    line(
      good ? "ok" : "FAIL",
      `${way} | both away, page back first`,
      `${screen}; ${seen.told === "" ? "SILENT" : "told"}; ${seen.usable ? "in use again" : `NOT IN USE AGAIN: ${seen.end}`}${other.note}`,
    );
  });

const ways = (process.argv[2] ?? "hand,mesh").split(",") as ("own" | "hand" | "mesh")[];
// Its settings stand in this program's environment, so the pages that come back do so one after the other.
await Promise.all(ways.map(typing));
// oxlint-disable-next-line no-await-in-loop -- as above
if (!hosted && env("PAGE") !== "web") for (const way of ways) if (way !== "own") await comesBack(way);
relay?.end();
if (hosted)
  console.log(`${budget.total} connections, at most ${budget.most} in a minute; ${budget.stopped ?? "no refusal"}`);
console.log(wrong + unproven === 0 ? "ALL ROWS OK" : `${wrong} ROWS WRONG, ${unproven} DID NOT RUN`);
// 2: nothing was wrong, and nothing is proven either.
process.exit(wrong > 0 ? 1 : unproven > 0 ? 2 : 0);
