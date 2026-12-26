import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HC_VERSION_FLOOR } from "@doriface/protocol";
import { createHcSession, type HcSession } from "@doriface/host/testing";
import { stopLeftUnder } from "@doriface/host/testing/run-dir";
import { machineCause } from "../src/roster/machine-cause.ts";
import { addMachine, DEMO_MACHINE } from "./machine.ts";

/** A herdr-core below the floor, pinned in CI (ci.yml, "Install an older herdr-core"): the added machine's own core. */
const OLDER = process.env["HC_OLDER_PEER_BIN"];

let dialer: HcSession | undefined;
let root: string | undefined;
let stop: (() => Promise<void>) | undefined;

afterEach(async () => {
  // The dialing core first, so nothing dials the machine back up after its stop (fake-relay-host.ts's order).
  await dialer?.dispose();
  await stop?.();
  if (root !== undefined) {
    await stopLeftUnder(root);
    rmSync(root, { recursive: true, force: true });
  }
  dialer = undefined;
  stop = undefined;
  root = undefined;
});

interface Listed {
  readonly name: string;
  readonly state: string;
  readonly version?: string;
}

async function listed(hc: string, env: Record<string, string | undefined>, name: string): Promise<Listed | undefined> {
  const ls = Bun.spawn([hc, "machine", "ls"], { env, stdout: "pipe", stderr: "pipe" });
  const [out, code] = [await new Response(ls.stdout).text(), await ls.exited];
  if (code !== 0) throw new Error(`hc machine ls failed: ${await new Response(ls.stderr).text()}`);
  const { machines } = JSON.parse(out) as { readonly machines: readonly Listed[] };
  return machines.find((machine) => machine.name === name);
}

/**
 * The machine's row once its line is up and its version is known: each read waits on hc, so the loop never sleeps. It
 * gives up inside bun's 5 s test bound with the row it last read, which says more than the bound's own timeout.
 */
async function connectedRow(hc: string, env: Record<string, string | undefined>, name: string): Promise<Listed> {
  const deadline = Date.now() + 4_000;
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- each read waits on hc; the next one only if the line is not up yet
    const row = await listed(hc, env, name);
    if (row?.state === "connected" && row.version !== undefined) return row;
    if (Date.now() > deadline)
      throw new Error(`${name} was not listed as connected with a version: ${JSON.stringify(row)}`);
  }
}

// CI always pins the older core; a developer without one has nothing to add, so the test is skipped there, never in CI.
test.skipIf(OLDER === undefined && process.env["CI"] === undefined)(
  "an added machine's own core below the floor reads as update hc there, judged by its version, not the dialer's (#2285)",
  async () => {
    if (OLDER === undefined) throw new Error("HC_OLDER_PEER_BIN is not set: CI must pin an older herdr-core (#2285)");
    dialer = createHcSession("older-peer");
    root = mkdtempSync(join(tmpdir(), "dw-older-peer-"));
    const spec = { ...DEMO_MACHINE, dir: join(root, "files"), hc: OLDER };
    stop = await addMachine(dialer.hc, { ...dialer.env }, join(root, "machine"), false, spec);

    const row = await connectedRow(dialer.hc, { ...dialer.env }, spec.name);
    const own = Bun.spawnSync([OLDER, "--version"]).stdout.toString().trim().replace(/^hc /, "");
    const dialing = Bun.spawnSync([dialer.hc, "--version"]).stdout.toString().trim().replace(/^hc /, "");
    // The row carries the added machine's own version, as its line's hello said it, not the connected core's.
    expect(own).not.toBe(dialing);
    expect(row.version?.replace(/^hc /, "")).toBe(own);
    const cause = machineCause({ name: spec.name, state: "connected", why: null, version: row.version });
    expect(cause?.detail).toBe(
      `${spec.name}'s herdr-core is ${own}, and Doriterm needs ${HC_VERSION_FLOOR} or newer. Run doriface-host --install-hc on that computer.`,
    );
  },
);
