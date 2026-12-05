import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDictationEvent } from "../src/shared/bridge.ts";

/**
 * native/speech/speech-error.h names the reason a macOS recognition error gives the page, and writes the error's own
 * domain and code beside it so a failure without a named reason still says what macOS reported. Plain C, so this
 * compiles it with the system C compiler and checks each answer.
 */
const header = join(import.meta.dir, "..", "native", "speech", "speech-error.h");
const harness = `#include <stdio.h>
#include <stdlib.h>
#include "${header}"

int main(int argc, char **argv) {
  char detail[DF_ERROR_DETAIL_SIZE];
  long code = atol(argv[2]);
  DFErrorDetail(detail, sizeof(detail), argv[1], code);
  printf("%s\\n%s\\n", DFErrorCode(argv[1], code), detail);
  return 0;
}
`;

// The compiler runs once as the file loads, outside any hook: a cold system compiler (the first `cc` on a fresh macOS
// runner) can take longer than a hook's 5 s budget, and that time is not what these tests measure.
const directory = mkdtempSync(join(tmpdir(), "speech-error-"));
const binary = join(directory, "harness");
const source = join(directory, "harness.c");
writeFileSync(source, harness);
const compiler = Bun.spawn([process.env["CC"] ?? "cc", "-std=c11", "-Wall", "-Werror", source, "-o", binary], {
  stderr: "pipe",
});
const [compiled, compileErrors] = await Promise.all([compiler.exited, new Response(compiler.stderr).text()]);
if (compiled !== 0) throw new Error(`speech-error.h does not compile: ${compileErrors}`);

afterAll(() => rmSync(directory, { recursive: true, force: true }));

function named(domain: string, code: number): { code: string; detail: string } {
  const run = Bun.spawnSync([binary, domain, String(code)], { stdout: "pipe" });
  const [reason = "", detail = ""] = run.stdout.toString().trim().split("\n");
  return { code: reason, detail };
}

describe("a macOS recognition error, as the page hears it", () => {
  test("no speech, Dictation turned off and an unreachable server each get their own reason", () => {
    expect(named("kAFAssistantErrorDomain", 1110).code).toBe("no-speech");
    expect(named("kLSRErrorDomain", 201).code).toBe("dictation-mac");
    expect(named("NSURLErrorDomain", -1009).code).toBe("network");
  });

  test("any other error is the service's, and carries its domain and code as the event's detail", () => {
    const other = named("kAFAssistantErrorDomain", 1101);
    expect(other).toEqual({ code: "service", detail: "kAFAssistantErrorDomain 1101" });
    expect(named("com.apple.coreaudio.avfaudio", -10868).detail).toBe("com.apple.coreaudio.avfaudio -10868");
    const event = { session: 1, kind: "error", code: other.code, detail: other.detail };
    expect(isDictationEvent(event)).toBe(true);
  });

  test("a domain too long for the event is cut, never overflowing, and still passes the bridge", () => {
    const { detail } = named("x".repeat(200), 7);
    expect(detail.length).toBeLessThan(96);
    expect(isDictationEvent({ session: 1, kind: "error", code: "service", detail })).toBe(true);
  });

  test("a domain with characters the bridge refuses, or none at all, still reaches the page", () => {
    expect(named("Some Domain<x>", 3).detail).toBe("Some_Domain_x_ 3");
    expect(named("", 3).detail).toBe("_ 3");
    for (const detail of [named("Some Domain<x>", 3).detail, named("", -3).detail])
      expect(isDictationEvent({ session: 1, kind: "error", code: "service", detail })).toBe(true);
  });
});
