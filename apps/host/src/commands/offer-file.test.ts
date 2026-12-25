import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PairingStore } from "../state/pairing.ts";
import { intoOfferFile } from "./offer-file.ts";

const stateDir = (): string => mkdtempSync(join(tmpdir(), "dh-offer-file-"));
/** Opens an offer as the commands do, with the text its file gets. */
const open = (dir: string) => () => Promise.resolve({ offer: new PairingStore(dir).offer(), text: "the link" });

test("an invite's file holds its text until another offer replaces it", async () => {
  const dir = stateDir();
  const file = join(dir, "invite");
  await intoOfferFile(dir, file, open(dir));
  expect(readFileSync(file, "utf8")).toBe("the link");
  new PairingStore(dir).offer();
  expect(existsSync(file)).toBe(false);
});

test("a file outside the state dir, or one that is there already, is refused before an offer opens", async () => {
  const dir = stateDir();
  let opened = 0;
  const count = () => {
    opened += 1;
    return open(dir)();
  };
  await expect(intoOfferFile(dir, join(stateDir(), "invite"), count)).rejects.toThrow("the host's state dir");
  await intoOfferFile(dir, join(dir, "invite"), count);
  await expect(intoOfferFile(dir, join(dir, "invite"), count)).rejects.toThrow("EEXIST");
  expect(opened).toBe(1);
});

test("an offer that does not open leaves no file", async () => {
  const dir = stateDir();
  const file = join(dir, "invite");
  await expect(intoOfferFile(dir, file, () => Promise.reject(new Error("no relay")))).rejects.toThrow("no relay");
  expect(existsSync(file)).toBe(false);
});
