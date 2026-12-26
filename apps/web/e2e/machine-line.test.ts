import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEMO_MACHINE, viaCommand } from "./machine.ts";

test("only an admitted dial records its PID in the selected machine directory (#4450)", () => {
  const dir = mkdtempSync(join(tmpdir(), "dw-line-"));
  try {
    const command = viaCommand({}, { ...DEMO_MACHINE, dir });
    // Stop at the transport boundary so the test needs no live core.
    const probe = command.replace("; exec env ", () => "; echo $$; exit 0; exec env ");
    const dial = () => Bun.spawnSync(["sh", "-c", probe], { stdout: "pipe", stderr: "pipe" });
    const accepted = dial();
    expect(accepted.exitCode).toBe(0);
    expect(accepted.stderr.toString()).toBe("");
    const pid = accepted.stdout.toString();
    expect(pid).toMatch(/^[1-9]\d*\n$/);
    const record = join(dir, "line.pid");
    expect(readFileSync(record, "utf8")).toBe(pid);

    writeFileSync(join(dir, "switch"), "off");
    expect(dial().exitCode).toBe(1);
    expect(readFileSync(record, "utf8")).toBe(pid);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
