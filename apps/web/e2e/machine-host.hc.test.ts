import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHcSession, type HcSession } from "@doriface/host/testing";
import { stopLeftUnder } from "@doriface/host/testing/run-dir";
import { E2E_TOKEN } from "./config.ts";
import { startMachineHost } from "./machine-host.ts";

/** The host starts from source; a cold transpiler cache alone can take most of bun's 5 s default. */
setDefaultTimeout(30_000);

let session: HcSession | undefined;
let root: string | undefined;

afterEach(async () => {
  await session?.dispose();
  if (root !== undefined) {
    await stopLeftUnder(root);
    rmSync(root, { recursive: true, force: true });
  }
  session = undefined;
  root = undefined;
});

/** Other test runs may have their own host on the same machine. */
async function hostArgs(pid: number): Promise<string> {
  const ps = Bun.spawn(["ps", "-ww", "-p", String(pid), "-o", "args="], { stdout: "pipe" });
  const text = await new Response(ps.stdout).text();
  expect(await ps.exited).toBe(0);
  return text;
}

test.skipIf(process.platform === "win32")(
  "the machine's host gets the token from its environment, so no command line in the process list carries it",
  async () => {
    session = createHcSession("machine-host-token");
    root = mkdtempSync(join(tmpdir(), "dw-machine-host-"));
    const { pid, stop } = await startMachineHost(session.hc, session.env, session.name, root);
    try {
      const args = await hostArgs(pid);
      expect(args).toContain(join("host", "src", "cli.ts"));
      expect(args).not.toContain(E2E_TOKEN);
    } finally {
      await stop();
    }
  },
);
