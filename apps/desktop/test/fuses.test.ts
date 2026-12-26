import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkFuses } from "../scripts/check-fuses.ts";
import { E2E_FUSES, RELEASE_FUSES } from "../scripts/fuse-profile.ts";

describe("the packaged app's Electron fuses", () => {
  test("electron-builder writes exactly the release wire into every packaged binary", () => {
    const builder: unknown = JSON.parse(readFileSync(join(import.meta.dir, "..", "electron-builder.json"), "utf8"));
    if (typeof builder !== "object" || builder === null || !("electronFuses" in builder)) {
      throw new Error("missing electronFuses in electron-builder.json");
    }
    // Flipping bytes breaks the framework's ad-hoc signature. The unsigned arm64 pack needs the reset to start.
    expect(builder.electronFuses).toEqual({ ...RELEASE_FUSES, resetAdHocDarwinSignature: true });
  });

  test("the e2e flavour differs from the release wire only in the inspector fuse", () => {
    expect({ ...E2E_FUSES, enableNodeCliInspectArguments: false }).toEqual(RELEASE_FUSES);
    expect(E2E_FUSES.enableNodeCliInspectArguments).toBe(true);
  });
});

const SENTINEL = "dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX";
const ENABLE = 0x31;
const DISABLE = 0x30;
/** The V1 wire in index order: RunAsNode, cookie encryption, NODE_OPTIONS, inspector, integrity, asar only, snapshot, file:. */
const RELEASE_WIRE = [DISABLE, DISABLE, DISABLE, DISABLE, ENABLE, ENABLE, DISABLE, DISABLE];

const scratch = mkdtempSync(join(tmpdir(), "dt-fuses-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const noise = (length: number): Buffer => Buffer.from(Array.from({ length }, (_, i) => (i * 37 + 11) % 251));
/** One slice's bytes: noise, the sentinel, wire version 1, the wire's length, the wire, more noise. */
const slice = (wire: readonly number[]): Buffer =>
  Buffer.concat([noise(4096), Buffer.from(SENTINEL), Buffer.from([1, wire.length, ...wire]), noise(512)]);

function binaryWith(wire: readonly number[], name: string): string {
  const file = join(scratch, name);
  writeFileSync(file, slice(wire));
  return file;
}

/** A universal Mach-O stand-in: the fat magic, then one slice per architecture, each carrying its own wire. */
function universalWith(wires: readonly (readonly number[])[], name: string): string {
  const file = join(scratch, name);
  writeFileSync(
    file,
    Buffer.concat([Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, wires.length]), ...wires.map(slice)]),
  );
  return file;
}

describe("check-fuses reads the wire back from a binary", () => {
  test("the release wire passes the release profile", async () => {
    const file = binaryWith(RELEASE_WIRE, "release");
    expect(await checkFuses(file, "release")).toEqual({ ok: true, lines: [`FUSES_OK release ${file}`] });
  });

  test.each([ENABLE, DISABLE])("WasmTrapHandlers state %d leaves the release checks intact", async (state) => {
    const file = binaryWith([...RELEASE_WIRE, state], `wasm-${state}`);
    expect(await checkFuses(file, "release")).toEqual({ ok: true, lines: [`FUSES_OK release ${file}`] });
  });

  test("a binary that still runs as Node fails, naming the fuse", async () => {
    const wire = [ENABLE, ...RELEASE_WIRE.slice(1)];
    expect(await checkFuses(binaryWith(wire, "run-as-node"), "release")).toEqual({
      ok: false,
      lines: ["FUSE_MISMATCH runAsNode expected=false found=true"],
    });
  });

  test("Electron's default wire fails every fuse the release profile sets", async () => {
    const defaults = [ENABLE, DISABLE, ENABLE, ENABLE, DISABLE, DISABLE, DISABLE, ENABLE];
    const result = await checkFuses(binaryWith(defaults, "defaults"), "release");
    expect(result.ok).toBe(false);
    expect(result.lines).toHaveLength(Object.keys(RELEASE_FUSES).length);
  });

  test("every slice of a universal binary is checked, and a mismatch names its slice", async () => {
    const both = universalWith([RELEASE_WIRE, RELEASE_WIRE], "universal");
    expect(await checkFuses(both, "release")).toEqual({ ok: true, lines: [`FUSES_OK release ${both}`] });
    const second = universalWith([RELEASE_WIRE, [ENABLE, ...RELEASE_WIRE.slice(1)]], "universal-x64-runs-as-node");
    expect(await checkFuses(second, "release")).toEqual({
      ok: false,
      lines: ["FUSE_MISMATCH runAsNode expected=false found=true slice=1"],
    });
  });

  test("a macOS app is read through its Electron Framework", async () => {
    const app = join(scratch, "Doriterm.app");
    const framework = join(app, "Contents", "Frameworks", "Electron Framework.framework");
    mkdirSync(framework, { recursive: true });
    writeFileSync(join(framework, "Electron Framework"), slice(RELEASE_WIRE));
    expect(await checkFuses(app, "release")).toEqual({ ok: true, lines: [`FUSES_OK release ${app}`] });
  });

  test("a binary that is not there is refused, never passed", async () => {
    await expect(checkFuses(join(scratch, "no-such-binary"), "release")).rejects.toThrow();
  });

  test("a wire shorter than the profile fails each fuse it lacks as absent", async () => {
    const result = await checkFuses(binaryWith(RELEASE_WIRE.slice(0, 4), "short-wire"), "release");
    expect(result).toEqual({
      ok: false,
      lines: [
        "FUSE_MISMATCH enableEmbeddedAsarIntegrityValidation expected=true found=absent",
        "FUSE_MISMATCH onlyLoadAppFromAsar expected=true found=absent",
        "FUSE_MISMATCH grantFileProtocolExtraPrivileges expected=false found=absent",
      ],
    });
  });

  test("a wire of a version this checker does not read is refused", async () => {
    const file = join(scratch, "wire-v2");
    writeFileSync(file, Buffer.concat([noise(64), Buffer.from(SENTINEL), Buffer.from([2, 8, ...RELEASE_WIRE])]));
    await expect(checkFuses(file, "release")).rejects.toThrow("fuse wire version 2");
  });

  test("the command fails on wrong arguments and on a file it cannot read a wire from", async () => {
    const script = join(import.meta.dir, "..", "scripts", "check-fuses.ts");
    const runCheck = async (args: readonly string[]): Promise<number> =>
      Bun.spawn([process.execPath, script, ...args], { stdout: "ignore", stderr: "ignore" }).exited;
    const notElectron = join(scratch, "plain-file");
    writeFileSync(notElectron, noise(256));
    expect(await runCheck([])).toBe(2);
    expect(await runCheck(["--profile", "debug", notElectron])).toBe(2);
    expect(await runCheck(["--profile", "release", notElectron])).not.toBe(0);
    expect(await runCheck(["--profile", "release", binaryWith(RELEASE_WIRE, "cli-release")])).toBe(0);
  });

  test("a file with no fuse wire is refused", async () => {
    const file = join(scratch, "not-electron");
    writeFileSync(file, noise(2048));
    await expect(checkFuses(file, "release")).rejects.toThrow("no Electron fuse wire");
  });

  test("the e2e flavour passes only the e2e profile", async () => {
    const file = binaryWith([DISABLE, DISABLE, DISABLE, ENABLE, ENABLE, ENABLE, DISABLE, DISABLE], "e2e");
    expect((await checkFuses(file, "e2e")).ok).toBe(true);
    expect(await checkFuses(file, "release")).toEqual({
      ok: false,
      lines: ["FUSE_MISMATCH enableNodeCliInspectArguments expected=false found=true"],
    });
  });
});
