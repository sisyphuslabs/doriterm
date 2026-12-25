import { afterEach, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { machine, MeshFixture } from "../testing/mesh-history.ts";
import { devicesCommand } from "./devices.ts";

const dir = mkdtempSync(join(tmpdir(), "dh-devices-seen-"));
afterEach(() => setSystemTime());

async function devices(action: string, yes = false, meanwhile = (): void => undefined): Promise<string> {
  let text = "";
  const print = (more: string) => void (text += more);
  await devicesCommand([action, "--state-dir", dir], print, () => {
    meanwhile();
    return Promise.resolve(yes);
  });
  return text;
}

test("devices list opens with missing joins until devices seen confirms them in a terminal, which keeps who did", async () => {
  expect(await devices("list")).toBe("no paired devices\n");
  const f = machine("f");
  const mesh = new MeshFixture(dir, f);
  mesh.admit(f, machine("a"));
  expect(await devices("list")).toBe("no paired devices\n");
  expect(await devices("seen")).toBe("nothing to confirm\n");
  rmSync(join(dir, "mesh-joins.json"));
  setSystemTime(new Date(Date.now() + 8 * 24 * 60 * 60 * 1000));
  expect((await devices("list")).split("\n")).toEqual([
    "New-member notices may be missing: the record of new members was damaged, so earlier joins may be missing.",
    "Check your currently connected devices below, and the members with: doriface-host mesh status",
    "To confirm that you have seen this: doriface-host devices seen",
    "",
    "no paired devices",
    "",
  ]);
  await expect(devices("seen")).rejects.toThrow("not confirmed");
  expect(await devices("list")).toContain("may be missing");
  const another = () => {
    mesh.admit(f, machine("b"));
    rmSync(join(dir, "mesh-joins.json"));
  };
  await expect(devices("seen", true, another)).rejects.toThrow("changed since");
  expect(await devices("list")).toContain("may be missing");
  expect(await devices("seen", true)).toEndWith("confirmed\n");
  expect(await devices("list")).toBe("no paired devices\n");
  expect(JSON.parse(readFileSync(join(dir, "mesh.json"), "utf8")).joinsSeen).toEqual({
    at: expect.any(String),
    user: expect.any(String),
    terminal: expect.any(String),
  });
});
