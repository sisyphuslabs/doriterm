import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { checkRuntime, checkSpeech, SPEECH_FILES } from "../scripts/check-installer-speech.ts";

/** A native file that loads these libraries. */
const pe = (...imports: string[]): Buffer => Buffer.from(`MZ\0${imports.join("\0")}\0`, "latin1");
/** One file as `7z l -slt` lists it. */
const entry = (path: string, size: number): string => `Path = ${path}\nSize = ${size}\nPacked Size = \n`;
const asar = entry("resources/app.asar", 9000);
/** Every file dictation needs, except those named, which are `size` bytes long. */
const speech = (size = 180_000, except: readonly string[] = SPEECH_FILES): string =>
  SPEECH_FILES.map((file) => entry(file, except.includes(file) ? size : 180_000)).join("\n");

describe("the Windows installer carries the dictation addon (#749)", () => {
  test("passes an app archive with the addon, whichever separator and line ending 7-Zip prints", () => {
    const unix = [asar, speech()].join("\n");
    const windows = unix.replaceAll("/", "\\").replaceAll("\n", "\r\n");
    expect(checkSpeech({ "app-64.7z": unix }, "setup.exe")).toEqual({ ok: true, lines: ["SPEECH_OK setup.exe"] });
    expect(checkSpeech({ "app-arm64.7z": windows }, "setup.exe").ok).toBe(true);
  });

  test("fails an archive without one of them, or with an empty one, and names it", () => {
    for (const file of SPEECH_FILES)
      expect(checkSpeech({ "app-64.7z": [asar, speech(0, [file])].join("\n") }, "setup.exe")).toEqual({
        ok: false,
        lines: [`SPEECH_MISSING setup.exe: app-64.7z has no ${file}`],
      });
    expect(checkSpeech({ "app-64.7z": asar }, "setup.exe").lines).toHaveLength(SPEECH_FILES.length);
  });

  test("fails an installer with no app archive", () => {
    expect(checkSpeech({}, "setup.exe").ok).toBe(false);
  });

  test("fails a native file that needs the Visual C++ runtime, and names what it needs", () => {
    const files = new Map([
      ["speech.node", pe("KERNEL32.dll", "VCRUNTIME140_1.dll", "MSVCP140.dll")],
      ["other.dll", pe("KERNEL32.dll", "ole32.dll", "api-ms-win-crt-heap-l1-1-0.dll")],
    ]);
    expect(checkRuntime(files, "setup.exe")).toEqual([
      "SPEECH_RUNTIME setup.exe: speech.node needs msvcp140.dll, vcruntime140_1.dll",
    ]);
  });

  test("the release checks both Windows installers after packaging them and before uploading them", async () => {
    const file = Bun.file(join(import.meta.dir, "../../../.github/workflows/release.yml"));
    const release = Bun.YAML.parse(await file.text()) as {
      jobs: {
        desktop: { steps: { name?: string; if?: string; run?: string; uses?: string; with?: { name?: string } }[] };
      };
    };
    const steps = release.jobs.desktop.steps;
    const at = steps.findIndex((step) => step.run?.includes("check-installer-speech.ts dist/release/*-setup.exe"));
    expect(steps[at]?.if).toBe("matrix.os == 'win'");
    expect(at).toBeGreaterThan(steps.findIndex((step) => step.run?.includes("electron-builder")));
    expect(at).toBeLessThan(steps.findIndex((step) => step.with?.name?.startsWith("desktop-")));
  });
});
