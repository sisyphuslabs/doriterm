#!/usr/bin/env bun
/**
 * Before any case: is our line the page's only way to the relay? A page is paired, its line cut for 20 s and given back.
 * Exits 1 with the reason when the page said Connected while it could not be, when the system lists a connection to the
 * relay beside ours, or when the look itself sees nothing.
 */
import { DEFAULT_RELAY_URL } from "@doriface/crypto";
import { mkdirSync } from "node:fs";
import { observe, seenBy, until } from "./cases.ts";
import { Budget } from "./line.ts";
import { open } from "./places.ts";
import { saidConnected } from "./proof.ts";
import { outside } from "./safari.ts";

mkdirSync("shots", { recursive: true });
const budget = new Budget(new URL(DEFAULT_RELAY_URL).hostname, Number(process.env["LIMIT"] ?? "40"));
const opened = await open("safari", budget, { host: process.env["HOST"] ?? "", app: "" }, `${process.pid}-gate`).catch(
  (error: unknown) => {
    console.log(`GATE FAILED: the page did not open and pair through our line: ${String(error).split("\n")[0]}`);
    process.exit(1);
  },
);
const { page, line, fault } = opened;
const wrong: string[] = [];
const now = async (): Promise<string> => (await seenBy(page)).findLast(({ unsent }) => !unsent)?.what ?? "?";
try {
  await observe(page);
  await until("the page to say Connected", 60_000, async () => (await now()) === "Connected");
  const before = await outside();
  console.log(
    `before the cut: Connected; ${before.ours} connections of our line, around it: ${before.around.join(", ") || "none"}`,
  );
  if (before.ours === 0) wrong.push("the look at the system's connections does not even see our own");
  for (const one of before.around) wrong.push(`beside our line before the cut: ${one}`);
  fault.away();
  for (let second = 2; second <= 20; second += 2) {
    // oxlint-disable-next-line no-await-in-loop -- one look after the other
    await Bun.sleep(2_000);
    // oxlint-disable-next-line no-await-in-loop -- as above
    const [says, seen] = await Promise.all([now(), outside()]);
    console.log(
      `away for about ${second} s: the page says ${says}; around our line: ${seen.around.join(", ") || "none"}`,
    );
    for (const one of seen.around) wrong.push(`beside our line while it was away: ${one}`);
  }
  fault.back();
  wrong.push(...saidConnected(await seenBy(page), line.downs));
  await until("the page to say Connected again", 60_000, async () => (await now()) === "Connected");
  console.log("the line is back: Connected");
} catch (error) {
  wrong.push(String(error).split("\n")[0] ?? "");
}
await page.screenshot({ path: "shots/gate.png" }).catch(() => undefined);
const refusal = await opened.refusal();
if (refusal !== undefined) wrong.push(`the relay refused: ${refusal}`);
console.log(`${opened.versions}; connections ${opened.connections()}; left ${await opened.end()}`);
for (const reason of new Set(wrong)) console.log(`GATE FAILED: ${reason}`);
if (wrong.length === 0) console.log("GATE PASSED: our line is the page's only way to the relay");
process.exit(wrong.length === 0 ? 0 : 1);
