import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { teardown } from "../examples/teardown.ts";
import { connect } from "../sdk.ts";
import { isKind } from "../src/errors.ts";
import { localCore } from "./support/local-core.ts";

const rig = () => {
  const core = localCore();
  const dt = connect({ rpc: core.rpc });
  const marker = `teardown-${crypto.randomUUID().slice(0, 8)}`;
  const dir = join(core.home("box"), marker);
  mkdirSync(join(dir, "sub"), { recursive: true });
  writeFileSync(join(dir, "sub", "f"), "x");
  return { core, dt, marker, dir };
};

describe("a teardown receipt", () => {
  test("removes the folder and counts no process, though the pattern is the folder's name", async () => {
    const { dt, marker, dir } = rig();

    const receipt = await teardown(dt, { box: dir }, marker);

    expect(receipt.fulfilled).toEqual([{ machine: "box", value: { dir: "gone", processes: 0 } }]);
    expect(existsSync(dir)).toBe(false);
  });

  test("a process that is still running is counted", async () => {
    const { dt, marker, dir } = rig();
    const box = await dt.machines.get("box");
    const term = await box.spawn(`sleep 30; : ${marker}`);

    const receipt = await teardown(dt, { box: dir }, marker);
    await term.kill();

    expect(receipt.fulfilled[0]?.value.processes).toBeGreaterThanOrEqual(1);
  });

  test("the machine refuses its own home and a parent of it, however the path is written", async () => {
    const { core, dt, marker, dir } = rig();
    const home = core.home("box");
    symlinkSync(home, join(dir, "link"));
    const paths = [home, join(home, ".."), `${dir}/sub/../..`, `${dir}/link/`];

    const receipts = await Promise.all(paths.map((path) => teardown(dt, { box: path }, marker)));

    expect(receipts.map((each) => String(each.rejected[0]?.error))).toEqual(
      paths.map(() => expect.stringContaining("refusing to remove")),
    );
    expect(existsSync(join(dir, "sub", "f"))).toBe(true);
  });

  test("a folder that is not absolute and two levels deep is refused before anything runs", async () => {
    const { core, dt, marker } = rig();

    const refusals = await Promise.all(
      ["relative/dir", "/srv", "/"].map((dir) =>
        teardown(dt, { box: dir }, marker).then(
          () => undefined,
          (error: unknown) => error,
        ),
      ),
    );

    expect(refusals.every((error) => isKind(error, "usage"))).toBe(true);
    expect(core.calls).not.toContain("machine.exec");
  });
});
