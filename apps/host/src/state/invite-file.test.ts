import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { INVITES, PairingStore } from "./pairing.ts";

// Runs on Windows too (windows-private-state.yml).
const stateDir = (): string => mkdtempSync(join(tmpdir(), "dh-invite-file-"));

test("the host names an invite's file, fills it for its user only, and deletes it with the offer", () => {
  const dir = stateDir();
  const pairing = new PairingStore(dir);
  const ends: readonly (() => void)[] = [
    () => void pairing.offer(),
    () => pairing.expire(Number.POSITIVE_INFINITY),
    () => void pairing.claimLink(Number.POSITIVE_INFINITY),
  ];
  for (const end of ends) {
    const file = pairing.intoFile(pairing.offer(), "the link");
    expect(readdirSync(join(dir, INVITES)).map((name) => join(dir, INVITES, name))).toEqual([file]);
    expect(readFileSync(file, "utf8")).toBe("the link\n");
    if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
    end();
    expect(existsSync(file)).toBe(false);
  }
});

test("an offer that was replaced gets no file", () => {
  const dir = stateDir();
  const pairing = new PairingStore(dir);
  const first = pairing.offer();
  pairing.offer();
  expect(() => pairing.intoFile(first, "the link")).toThrow("another pairing replaced this offer");
  expect(existsSync(join(dir, INVITES))).toBe(false);
});

test("a stored name this host did not give deletes nothing", () => {
  const dir = stateDir();
  const kept = join(dir, "host-keys.json");
  writeFileSync(kept, "{}");
  for (const file of [kept, "../host-keys.json", "..\\host-keys.json", "host-keys.json"]) {
    const pairing = new PairingStore(dir);
    pairing.intoFile(pairing.offer(), "the link");
    const stored = join(dir, "pairing.json");
    const value = JSON.parse(readFileSync(stored, "utf8"));
    writeFileSync(stored, JSON.stringify({ ...value, file }), { mode: 0o600 });
    new PairingStore(dir).expire(Number.POSITIVE_INFINITY);
    expect([file, existsSync(stored), readFileSync(kept, "utf8")]).toEqual([file, false, "{}"]);
  }
});
