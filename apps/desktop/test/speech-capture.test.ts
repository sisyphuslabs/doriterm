import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * native/speech/capture.h decides what the macOS dictation addon does when its input device changes (#869). It is
 * plain C with the audio calls passed in, so this compiles it with the system C compiler and drives it with fake
 * audio calls that record what they were asked to do.
 */
const header = join(import.meta.dir, "..", "native", "speech", "capture.h");
const harness = `#include <stdio.h>
#include <stdlib.h>
#include "${header}"

static int startOk = 1;
static void stopAudio(void *context) { printf("stop\\n"); }
static bool startCapture(void *context) { printf("start\\n"); return startOk; }
static void endAudio(void *context) { printf("endAudio\\n"); }
static void finish(void *context, const char *error) { printf("finish %s\\n", error != NULL ? error : "-"); }

int main(int argc, char **argv) {
  DFCaptureState state = {argv[1][0] == '1', argv[2][0] == '1', argv[3][0] == '1', (unsigned)atoi(argv[4])};
  startOk = argv[5][0] == '1';
  DFCaptureOps ops = {NULL, stopAudio, startCapture, endAudio, finish};
  DFInputChanged(&state, &ops);
  printf("restarts %u\\n", state.restarts);
  return 0;
}
`;

// The compiler runs once as the file loads, outside any hook: a cold system compiler (the first `cc` on a fresh macOS
// runner) can take longer than a hook's 5 s budget, and that time is not what these tests measure.
const directory = mkdtempSync(join(tmpdir(), "speech-capture-"));
const binary = join(directory, "harness");
const source = join(directory, "harness.c");
writeFileSync(source, harness);
const compiler = Bun.spawn([process.env["CC"] ?? "cc", "-std=c11", "-Wall", "-Werror", source, "-o", binary], {
  stderr: "pipe",
});
const [compiled, compileErrors] = await Promise.all([compiler.exited, new Response(compiler.stderr).text()]);
if (compiled !== 0) throw new Error(`capture.h does not compile: ${compileErrors}`);

afterAll(() => rmSync(directory, { recursive: true, force: true }));

interface Change {
  ended?: boolean;
  audioEnded?: boolean;
  heard?: boolean;
  restarts?: number;
  startOk?: boolean;
}

const flag = (value: boolean | undefined) => (value ? "1" : "0");

/** The audio calls one input change makes, in order, and the restart count afterwards. */
function inputChanged(change: Change): { calls: string[]; restarts: number } {
  const run = Bun.spawnSync(
    [
      binary,
      flag(change.ended),
      flag(change.audioEnded),
      flag(change.heard),
      String(change.restarts ?? 0),
      flag(change.startOk ?? true),
    ],
    { stdout: "pipe" },
  );
  const lines = run.stdout.toString().trim().split("\n");
  const last = lines.pop() ?? "";
  return { calls: lines, restarts: Number(last.replace("restarts ", "")) };
}

describe("an input device change during macOS dictation (#869)", () => {
  test("before any speech, capture restarts on the new input and the session goes on", () => {
    expect(inputChanged({})).toEqual({ calls: ["stop", "start"], restarts: 1 });
  });

  test("before any speech, a new input that cannot start ends the session as audio-capture", () => {
    expect(inputChanged({ startOk: false })).toEqual({ calls: ["stop", "start", "finish audio-capture"], restarts: 1 });
  });

  test("an input that keeps changing before speech ends the session after three restarts", () => {
    expect(inputChanged({ restarts: 2 })).toEqual({ calls: ["stop", "start"], restarts: 3 });
    expect(inputChanged({ restarts: 3 })).toEqual({ calls: ["finish audio-capture"], restarts: 3 });
  });

  test("after speech, the audio ends and the words heard so far are kept", () => {
    expect(inputChanged({ heard: true })).toEqual({ calls: ["endAudio"], restarts: 0 });
  });

  test("a change after the audio ended, or the session ended, does nothing", () => {
    expect(inputChanged({ audioEnded: true, heard: true })).toEqual({ calls: [], restarts: 0 });
    expect(inputChanged({ ended: true })).toEqual({ calls: [], restarts: 0 });
  });
});
