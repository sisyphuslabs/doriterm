import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DictationHost, type DictationOwner } from "../src/main/dictation.ts";
import { koreanSpeech } from "../src/main/speech.ts";
import { SPEECH_MODEL_FILES } from "../src/main/speech-model-files.ts";
import { WhisperRun } from "../src/main/speech-whisper.ts";
import { Addon, mic, Page } from "./dictation-fakes.ts";
import { FILES, ModelBench } from "./speech-model-fakes.ts";
import { Spawner } from "./speech-whisper-fakes.ts";

/** A Windows app with speech-whisper installed; SAPI has every language but Korean. */
class Windows extends ModelBench {
  readonly addon = Object.assign(new Addon(), {
    supportsOnDevice: (lang?: string) => lang?.toLowerCase().startsWith("ko") !== true,
  });
  readonly spawner = new Spawner();
  readonly microphone = { ...mic("granted") };
  readonly host: DictationHost;

  constructor() {
    super();
    this.addon.server = false;
    this.host = new DictationHost(this.addon, this.microphone, "win32", {
      model: this.store,
      start: (model, session, onEvent) =>
        new WhisperRun({
          file: "speech-whisper.exe",
          model,
          session,
          onEvent,
          spawn: this.spawner.spawn,
          timer: this.timers.start,
          log: () => undefined,
        }),
    });
  }

  /** Downloads the model, then starts a Korean dictation for `page`. */
  async korean(page: DictationOwner): Promise<number> {
    await this.store.download();
    const answer = await this.host.start(page, "ko-KR");
    if ("refused" in answer) throw new Error(answer.refused);
    return answer.session;
  }
}

describe("Korean on Windows runs in speech-whisper (#749)", () => {
  test.each(["ko", "ko-KR", "KO-kr"])("%s is a download until the model is ready, then on the device", async (lang) => {
    using app = new Windows();
    expect(app.host.reach(lang)).toBe("download");
    await app.store.download();
    expect(app.host.reach(lang)).toBe("device");
    expect(await app.host.start(new Page(1), lang)).toEqual({ session: expect.any(Number) });
    expect(app.spawner.calls).toHaveLength(1);
    expect(app.addon.started).toEqual([]);
  });

  test("a start without the model is refused and starts its download, once", async () => {
    using app = new Windows();
    const ready = app.ready();
    expect(await app.host.start(new Page(1), "ko-KR")).toEqual({ refused: "model-downloading" });
    expect(app.host.model).toMatchObject({ state: "downloading" });
    expect(await app.host.start(new Page(1), "ko-KR")).toEqual({ refused: "model-downloading" });
    app.host.downloadModel();
    await ready;
    expect(app.requests).toHaveLength(2);
    expect(app.spawner.calls).toEqual([]);
    expect(await app.host.start(new Page(1), "ko-KR")).toEqual({ session: expect.any(Number) });
  });

  test("a start with an altered model is refused, never reaches speech-whisper, and downloads it again", async () => {
    using app = new Windows();
    await app.store.download();
    writeFileSync(app.path("model"), "the w0rds");
    app.requests.length = 0;
    const ready = app.ready();
    expect(await app.host.start(new Page(1), "ko-KR")).toEqual({ refused: "model-downloading" });
    expect(app.host.reach("ko-KR")).toBe("download");
    await ready;
    expect(app.requests).toEqual([FILES.model.url]);
    expect(app.spawner.calls).toEqual([]);
  });

  test("a model that cannot be read refuses the start with its own error", async () => {
    using app = new Windows();
    await app.store.download();
    app.store.verified = async () => {
      throw new Error("EBUSY: resource busy or locked");
    };
    const answer = await app.host.start(new Page(1), "ko-KR");
    expect(answer).toEqual({ refused: "start-failed", detail: "EBUSY: resource busy or locked" });
  });

  test("a microphone turned off in Windows is refused before the model is read or downloaded", async () => {
    using app = new Windows();
    app.microphone.status = () => "denied";
    expect(await app.host.start(new Page(1), "ko-KR")).toEqual({ refused: "mic-windows" });
    expect(app.requests).toEqual([]);
  });

  test("languages SAPI has stay on SAPI, Korean included where Windows has it", async () => {
    using app = new Windows();
    expect(app.host.reach("en-US")).toBe("device");
    expect(await app.host.start(new Page(1), "en-US")).toEqual({ session: 1 });
    app.addon.supportsOnDevice = () => true;
    expect(app.host.reach("ko-KR")).toBe("device");
    expect(await app.host.start(new Page(1), "ko-KR")).toEqual({ session: 2 });
    expect(app.addon.started).toEqual(["en-US", "ko-KR"]);
    expect(app.requests).toEqual([]);
  });

  test("another language SAPI lacks, or an app without speech-whisper, is refused as before", async () => {
    using app = new Windows();
    app.addon.supportsOnDevice = () => false;
    for (const lang of ["fr-FR", "kok-IN"]) expect(app.host.reach(lang)).toBe("none");
    expect(await app.host.start(new Page(1), "fr-FR")).toEqual({ refused: "device-windows" });
    const without = new DictationHost(app.addon, mic("granted"), "win32");
    expect(without.reach("ko-KR")).toBe("none");
    expect(without.model).toBeNull();
    without.downloadModel();
    expect(await without.start(new Page(1), "ko-KR")).toEqual({ refused: "device-windows" });
    expect(app.requests).toEqual([]);
  });
});

describe("the app offers Korean only where speech-whisper is installed", () => {
  test("it is looked for beside the addon, and the model it needs is not downloaded by looking", () => {
    using bench = new ModelBench();
    const addonPath = join(bench.dir, "native", "speech.node");
    const options = {
      dir: join(bench.dir, "speech-model"),
      fetcher: bench.serve,
      onChange: () => undefined,
      log: () => undefined,
    };
    expect(koreanSpeech(addonPath, options)).toBeUndefined();
    mkdirSync(join(bench.dir, "native"), { recursive: true });
    writeFileSync(join(bench.dir, "native", "speech-whisper.exe"), "");
    expect(koreanSpeech(addonPath, options)?.model.state).toEqual({
      state: "absent",
      total: SPEECH_MODEL_FILES.model.bytes + SPEECH_MODEL_FILES.vad.bytes,
    });
  });
});

describe("a Korean session is owned like any other", () => {
  test("its events reach its page only, until its end", async () => {
    using app = new Windows();
    const page = new Page(1);
    const session = await app.korean(page);
    expect(await app.host.start(new Page(2), "en-US")).toEqual({ refused: "busy" });
    expect(app.host.stop(new Page(2), session)).toBe(false);
    expect(app.host.abort(new Page(2), session)).toBe(false);
    expect(app.host.stop(page, session)).toBe(true);
    expect(app.spawner.last.commands()).toBe("stop\n");
    await app.spawner.last.say(
      { kind: "start" },
      { kind: "result", text: "안녕", final: true, extra: 1 },
      { kind: "end" },
    );
    expect(page.sent).toEqual([
      { session, kind: "result", text: "안녕", final: true },
      { session, kind: "end" },
    ]);
    expect(app.host.stop(page, session)).toBe(false);
  });

  test("abort, a page that goes and a quit each end the program, and nothing more is heard", async () => {
    using app = new Windows();
    const page = new Page(1);
    expect(app.host.abort(page, await app.korean(page))).toBe(true);
    await app.korean(page);
    app.host.dropOwner(1);
    await app.korean(page);
    app.host.stopAll();
    expect(app.spawner.children.map((child) => child.commands())).toEqual(["abort\n", "abort\n", "abort\n"]);
    await app.spawner.last.say({ kind: "speechstart" });
    expect(page.sent).toEqual([]);
  });

  test("a page that goes while the model is read gets no session", async () => {
    using app = new Windows();
    await app.store.download();
    const asked = app.host.start(new Page(1), "ko-KR");
    app.host.dropOwner(1);
    expect(await asked).toEqual({ refused: "service" });
    expect(app.spawner.calls).toEqual([]);
  });

  test("a crash is one error and one end, and the next start works", async () => {
    using app = new Windows();
    const page = new Page(1);
    const session = await app.korean(page);
    app.spawner.last.exit(1);
    expect(page.sent).toEqual([
      { session, kind: "error", code: "service" },
      { session, kind: "end" },
    ]);
    expect(await app.korean(page)).toBeGreaterThan(session);
  });

  test("starting in English ends the Korean session, and its number is never the addon's", async () => {
    using app = new Windows();
    const page = new Page(1);
    const session = await app.korean(page);
    expect(await app.host.start(page, "en-US")).toEqual({ session: 1 });
    expect(app.spawner.last.commands()).toBe("abort\n");
    expect(session).not.toBe(1);
  });
});
