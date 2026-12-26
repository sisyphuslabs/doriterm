import { describe, expect, test } from "bun:test";
import { checkInstaller, PINNED_PLUGINS, stubVersions } from "../scripts/check-nsis-installer.ts";

const OLD_NSIS7Z = "b393f05e8ff919ef071181050e1873c9a776e1a0ae8329aefff7007d0cadf592";
const manifest = (version: string): Buffer =>
  Buffer.from(`<assembly><description>Nullsoft Install System v${version}</description></assembly>`, "latin1");

describe("the Windows installer's NSIS layer", () => {
  test("reads every stub version an installer's manifests name, released or source-built", () => {
    const bytes = Buffer.concat([manifest("3.04"), Buffer.alloc(64), manifest("28-Oct-2026.cvs")]);
    expect(stubVersions(bytes).toSorted()).toEqual(["28-Oct-2026.cvs", "3.04"]);
  });

  test("dates a source-built stub: the pinned v3.13 source build passes, an older source build fails", () => {
    const plugins = { "nsis7z.dll": PINNED_PLUGINS["nsis7z.dll"] ?? "" };
    expect(checkInstaller({ stubVersions: ["28-Oct-2026.cvs"], plugins }, "setup.exe").ok).toBe(true);
    expect(checkInstaller({ stubVersions: ["12-Mar-2024.cvs"], plugins }, "setup.exe").lines).toEqual([
      "NSIS_MISMATCH stub expected>=3.13 found=12-Mar-2024.cvs",
    ]);
  });

  test("passes an installer built with the pinned toolset", () => {
    const plugins = {
      "nsis7z.dll": PINNED_PLUGINS["nsis7z.dll"] ?? "",
      "System.dll": PINNED_PLUGINS["System.dll"] ?? "",
    };
    expect(checkInstaller({ stubVersions: ["3.13"], plugins }, "setup.exe")).toEqual({
      ok: true,
      lines: ["NSIS_OK setup.exe"],
    });
  });

  test("fails the NSIS 3.04 stub and the 7-Zip 19.00 nsis7z.dll electron-builder's legacy toolset ships", () => {
    const result = checkInstaller({ stubVersions: ["3.04"], plugins: { "nsis7z.dll": OLD_NSIS7Z } }, "setup.exe");
    expect(result.ok).toBe(false);
    expect(result.lines).toContain("NSIS_MISMATCH stub expected>=3.13 found=3.04");
    expect(result.lines).toContain(
      `NSIS_MISMATCH nsis7z.dll expected=${PINNED_PLUGINS["nsis7z.dll"] ?? ""} found=${OLD_NSIS7Z}`,
    );
  });

  test("fails a plugin the pinned bundle does not ship, and an installer without nsis7z.dll or a stub marker", () => {
    const result = checkInstaller({ stubVersions: [], plugins: { "nsisunz.dll": "00" } }, "setup.exe");
    expect(result.lines).toEqual([
      "NSIS_MISMATCH stub expected>=3.13 found=none",
      "NSIS_MISMATCH nsis7z.dll missing",
      "NSIS_MISMATCH nsisunz.dll not in the pinned bundle sha256=00",
    ]);
  });
});
