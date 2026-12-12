import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listenControl } from "../control.ts";
import { relayCommand } from "./relay.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

async function usageOf(args: readonly string[]): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "dh-relay-cmd-"));
  const control = listenControl(dir, async (request) => (request.op === "relay-usage" ? null : undefined));
  cleanups.push(() => {
    control.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  let text = "";
  expect(await relayCommand(["usage", ...args, "--state-dir", dir], (chunk) => (text += chunk))).toBe(0);
  return text;
}

test("relay usage --json on a host with no uplink prints JSON a script can read", async () => {
  expect(JSON.parse(await usageOf(["--json"]))).toBeNull();
});

test("relay usage on a host with no uplink says why in words", async () => {
  expect(await usageOf([])).toContain("keeps no relay uplink");
});
