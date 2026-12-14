import { expect, test } from "bun:test";
import { resolveHcBin } from "../testing/hc-session.ts";
import { TERMINAL_VERBS } from "./mcp-route.ts";

/** The options of `hc <verb> --help` that take a value, as clap prints them: `--name <VALUE>`. */
async function valueOptions(verb: string): Promise<string[]> {
  const help = await new Response(Bun.spawn([resolveHcBin(), verb, "--help"], { stdout: "pipe" }).stdout).text();
  return [...help.matchAll(/^\s+(?:-\w, )?(--[a-z][a-z-]*) <[A-Z_]+>/gm)].map((match) => match[1] ?? "").toSorted();
}

test("routing skips exactly the value-taking options that hc defines for each terminal verb", async () => {
  const verbs = [...TERMINAL_VERBS.keys()];
  const fromHc = await Promise.all(verbs.map(async (verb) => [verb, await valueOptions(verb)]));
  const routed = verbs.map((verb) => [verb, [...(TERMINAL_VERBS.get(verb) ?? [])].toSorted()]);
  expect(Object.fromEntries(fromHc)).toEqual(Object.fromEntries(routed));
});
