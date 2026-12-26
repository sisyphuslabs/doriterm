import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  MAX_WHISPER_LINE,
  type SpawnWhisper,
  spawnWhisper,
  WHISPER_EXIT_MS,
  WhisperRun,
} from "../src/main/speech-whisper.ts";
import type { DictationEvent } from "../src/shared/bridge.ts";
import { Timers } from "./speech-model-fakes.ts";
import { Spawner } from "./speech-whisper-fakes.ts";

const FAILED: DictationEvent[] = [
  { session: 7, kind: "error", code: "service" },
  { session: 7, kind: "end" },
];

const setup = (file = "C:\\app\\speech-whisper.exe", spawn?: SpawnWhisper) => {
  const spawner = new Spawner();
  const timers = new Timers();
  const heard: DictationEvent[] = [];
  const logged: string[] = [];
  const ended = Promise.withResolvers<void>();
  const run = new WhisperRun({
    file,
    model: { model: "C:\\data\\model.bin", vad: "C:\\data\\vad.bin" },
    session: 7,
    onEvent: (event) => {
      heard.push(event);
      if (event.kind === "end") ended.resolve();
    },
    spawn: spawn ?? spawner.spawn,
    timer: timers.start,
    log: (line) => logged.push(line),
  });
  return { run, spawner, timers, heard, logged, ended: ended.promise };
};

describe("one dictation in speech-whisper (#749)", () => {
  test("it is started with the model, the voice detector and Korean, and its lines become the session's events", async () => {
    const { spawner, heard, timers } = setup();
    expect(spawner.calls).toEqual([
      {
        file: "C:\\app\\speech-whisper.exe",
        args: ["--model", "C:\\data\\model.bin", "--vad", "C:\\data\\vad.bin", "--lang", "ko"],
      },
    ]);
    await spawner.last.say({ kind: "start" }, { kind: "speechstart" });
    await spawner.last.say({ kind: "result", text: "안녕", final: false }, { kind: "speechend" });
    await spawner.last.say({ kind: "result", text: "안녕하세요", final: true }, { kind: "end" });
    spawner.last.exit(0);
    expect(heard).toEqual([
      { session: 7, kind: "speechstart" },
      { session: 7, kind: "result", text: "안녕", final: false },
      { session: 7, kind: "speechend" },
      { session: 7, kind: "result", text: "안녕하세요", final: true },
      { session: 7, kind: "end" },
    ]);
    expect(timers.pending.size).toBe(0);
  });

  test("a line and a Korean letter split between two reads are put together", async () => {
    const { spawner, heard } = setup();
    const bytes = Buffer.from('{"kind":"result","text":"한글","final":true}\n');
    const inside = bytes.indexOf(Buffer.from("한")) + 1;
    await spawner.last.write(bytes.subarray(0, inside));
    await spawner.last.write(bytes.subarray(inside));
    expect(heard).toEqual([{ session: 7, kind: "result", text: "한글", final: true }]);
  });

  test("stop ends the audio and the last words still arrive", async () => {
    const { run, spawner, heard } = setup();
    run.stop();
    expect(spawner.last.commands()).toBe("stop\n");
    await spawner.last.say({ kind: "result", text: "끝", final: true }, { kind: "end" });
    expect(heard.map(({ kind }) => kind)).toEqual(["result", "end"]);
  });

  test("abort is heard as nothing more, and a program that exits is not killed", async () => {
    const { run, spawner, timers, heard } = setup();
    run.abort();
    expect(spawner.last.commands()).toBe("abort\n");
    await spawner.last.say({ kind: "error", code: "aborted" }, { kind: "end" });
    spawner.last.exit(0);
    expect(timers.pending.size).toBe(0);
    expect(spawner.last.killed).toEqual([]);
    expect(heard).toEqual([]);
  });

  test("a program that ignores abort, or stays after its end, is killed after a bounded time", async () => {
    const ignoring = setup();
    ignoring.run.abort();
    const staying = setup();
    await staying.spawner.last.say({ kind: "end" });
    for (const { spawner, timers } of [ignoring, staying]) {
      expect([...timers.pending.values()]).toEqual([WHISPER_EXIT_MS]);
      expect(spawner.last.killed).toEqual([]);
      timers.fire();
      expect(spawner.last.killed).toEqual(["SIGKILL"]);
    }
  });
});

describe("speech-whisper going wrong is one service error and one end", () => {
  test.each([
    ["a crash", 3221225477, null],
    ["a missing end", 0, null],
    ["a kill", null, "SIGKILL"],
  ])("%s", async (_what, code, signal) => {
    const { spawner, heard } = setup();
    await spawner.last.say({ kind: "start" });
    spawner.last.exit(code, signal);
    expect(heard).toEqual(FAILED);
  });

  test.each([
    ["no JSON", "ggml: loaded\n"],
    ["no object", "null\n"],
    ["an unknown kind", '{"kind":"audio","data":[1]}\n'],
    ["a result without its text", '{"kind":"result","final":true}\n'],
    ["an over-long line", `{"kind":"result","text":"${"a".repeat(MAX_WHISPER_LINE)}","final":true}\n`],
    ["a line that never ends", "a".repeat(MAX_WHISPER_LINE + 1)],
  ])("%s, and what follows is not heard", async (_what, line) => {
    const { spawner, heard, timers } = setup();
    await spawner.last.write(line);
    await spawner.last.say({ kind: "speechstart" }, { kind: "end" });
    expect(heard).toEqual(FAILED);
    timers.fire();
    expect(spawner.last.killed).toEqual(["SIGKILL"]);
    spawner.last.exit(null, "SIGKILL");
    expect(heard).toEqual(FAILED);
  });

  test("its own error is not followed by a second one when the end is missing", async () => {
    const { spawner, heard } = setup();
    await spawner.last.say({ kind: "error", code: "no-speech" });
    spawner.last.exit(1);
    expect(heard).toEqual([
      { session: 7, kind: "error", code: "no-speech" },
      { session: 7, kind: "end" },
    ]);
  });

  test("a program that is not there", async () => {
    const { heard, ended } = setup(join(import.meta.dir, "no-speech-whisper.exe"), spawnWhisper);
    await ended;
    expect(heard).toEqual(FAILED);
  });

  test("a line that is refused stays out of the log: it may hold what the person said", async () => {
    const { spawner, logged } = setup();
    await spawner.last.write('{"kind":"result","text":"비밀"}\n');
    expect(logged).toEqual(["speech-whisper wrote a line that is no event"]);
  });
});
