import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LEGACY_STORAGE_DIR } from "../src/config/storage.ts";
import { takeNoSpaceNotice } from "../src/main/update-no-space.ts";
import { isUpdateNotice, type UpdateNotice } from "../src/shared/update.ts";

const installer = readFileSync(join(import.meta.dir, "..", "build", "installer.nsh"), "utf8");
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A person's computer: the installer refuses versions on it, and the app starts. */
function computer() {
  const dir = mkdtempSync(join(tmpdir(), "no-space-"));
  dirs.push(dir);
  const files = { refused: join(dir, "update-no-space.json"), told: join(dir, "update-no-space-told.json") };
  // The installer's own line, filled in as NSIS does.
  const line = /FileWrite \$9 '(\{.*\})'/.exec(installer)?.[1] ?? "";
  return {
    files,
    refuse: (version: string, needs = 778, free = 500) =>
      writeFileSync(
        files.refused,
        line
          .replace("${VERSION}", version)
          .replace("$3", String(needs))
          .replace("$7", String(free))
          .replace("$6", "C:"),
      ),
    start: (version: string) => takeNoSpaceNotice(files, version, () => undefined),
  };
}
const told = (version: string, needsMb = 778, freeMb = 500): UpdateNotice => ({
  kind: "no-space",
  version,
  needsMb,
  freeMb,
  drive: "C:",
});

test("the installer writes into the app's settings folder, and only for an app that has one", () => {
  expect(installer).toContain(`\${AndIf} \${FileExists} "$APPDATA\\${LEGACY_STORAGE_DIR}\\*.*"`);
  expect(installer).toContain(`FileOpen $9 "$APPDATA\\${LEGACY_STORAGE_DIR}\\update-no-space.json" w`);
});

test("an update refused at every quit is said once, at the next start", () => {
  const pc = computer();
  pc.refuse("0.1.148");
  const notice = pc.start("0.1.147");
  expect(notice).toEqual(told("0.1.148"));
  expect(isUpdateNotice(notice)).toBe(true);
  expect(existsSync(pc.files.refused)).toBe(false);
  expect(pc.start("0.1.147")).toBeUndefined();
  pc.refuse("0.1.148", 778, 420);
  expect(pc.start("0.1.147")).toBeUndefined();
});

test("space freed after a refusal, and the version installed: nothing is said", () => {
  const pc = computer();
  pc.refuse("0.1.148");
  expect(pc.start("0.1.148")).toBeUndefined();
  pc.refuse("0.1.148");
  expect(pc.start("0.1.149")).toBeUndefined();
  expect(existsSync(pc.files.refused)).toBe(false);
});

test("a newer version that does not fit either is said again, with its own numbers", () => {
  const pc = computer();
  pc.refuse("0.1.148");
  pc.start("0.1.147");
  pc.refuse("0.1.149", 801, 499);
  expect(pc.start("0.1.147")).toEqual(told("0.1.149", 801, 499));
});

test("a drive that is not one letter and a colon is left out of the message", () => {
  const pc = computer();
  const drives = ["C:\\Windows\\run.exe", "C", "", 3, null];
  for (const [index, drive] of drives.entries()) {
    writeFileSync(pc.files.refused, JSON.stringify({ version: `0.2.${index}`, needsMb: 778, freeMb: 500, drive }));
    expect(pc.start("0.1.147")).toEqual({ ...told(`0.2.${index}`), drive: null } as UpdateNotice);
  }
});

test("anything the installer could not have written is dropped without a word, and does not stop the app", () => {
  const pc = computer();
  expect(pc.start("0.1.147")).toBeUndefined();
  const good = { version: "0.1.148", needsMb: 778, freeMb: 500, drive: "C:" };
  const odd = [
    '{"version":"0.1.1',
    "null",
    "[]",
    ...[
      { ...good, version: "0.1.148 <b>" },
      { ...good, version: 148 },
      { ...good, needsMb: "778" },
      { ...good, needsMb: -1 },
      { ...good, freeMb: 1e300 },
      { ...good, freeMb: 0.5 },
      { ...good, more: "x".repeat(5000) },
    ].map((value) => JSON.stringify(value)),
  ];
  for (const text of odd) {
    writeFileSync(pc.files.refused, text);
    expect({ text, notice: pc.start("0.1.147"), left: existsSync(pc.files.refused) }).toEqual({
      text,
      notice: undefined,
      left: false,
    });
  }
  mkdirSync(pc.files.refused);
  expect(pc.start("0.1.147")).toBeUndefined();
  writeFileSync(pc.files.refused, JSON.stringify(good));
  expect(pc.start("0.1.147")).toEqual(told("0.1.148"));
});
