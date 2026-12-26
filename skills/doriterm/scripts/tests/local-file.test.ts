import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hostApi } from "../src/host.ts";
import { openOffer } from "../src/mesh-pairing.ts";
import { loadConfig } from "../src/organize.ts";
import { scratchDir } from "./support/scratch.ts";

const never = async () => {
  throw new Error("the host was asked");
};
const devices = (dir: string) =>
  hostApi(never, { home: dir, env: {}, exists: () => false }, () => dir).devices();
const invite = (dir: string) => openOffer(never, dir, "https://relay.test");
const rules = (dir: string) => loadConfig(join(dir, "organize.json"));

const CALLS = [
  { file: "devices.json", read: devices },
  { file: "organize.json", read: rules },
  { file: "host-keys.json", read: invite },
];

test("a file that is not there is no devices, no rules, and no host keys", async () => {
  const dir = scratchDir();

  expect(await devices(dir)).toEqual([]);
  expect(await rules(dir)).toEqual(await rules(join(dir, "no-such-folder")));
  await expect(invite(dir)).rejects.toMatchObject({ code: "no_host_keys" });
});

// Root reads a file whatever its mode.
test.skipIf(process.getuid?.() === 0).each(CALLS)(
  "$file that is there and cannot be read is a typed error that names it",
  async ({ file, read }) => {
    const dir = join(scratchDir(), "state");
    mkdirSync(dir);
    const path = join(dir, file);
    writeFileSync(path, "{}", { mode: 0o000 });
    const unreadable = { code: "file_unreadable", message: expect.stringContaining(path) };

    await expect(read(dir)).rejects.toMatchObject(unreadable);

    // Nor is a file missing whose folder cannot be entered.
    chmodSync(dir, 0o000);
    try {
      await expect(read(dir)).rejects.toMatchObject(unreadable);
    } finally {
      chmodSync(dir, 0o700);
    }
  },
);
