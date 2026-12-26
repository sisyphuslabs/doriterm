import { describe, expect, test } from "bun:test";
import { desktopDictation, parseDictationEvent } from "./desktop-recognizer.ts";
import { desktop, Shell, until } from "./desktop-rig.ts";
import { errorFor } from "./recognizer.ts";

describe("the macOS app's dictation through the system recognizer", () => {
  test("it listens on the device at once: no consent question, nothing remembered", async () => {
    const shell = new Shell();
    const { dictation, remembered } = desktop(shell);
    await dictation.start();
    expect(dictation.state.kind).toBe("listening");
    expect(remembered).toEqual([]);
    expect(shell.starts).toEqual(["ko-KR"]);
  });

  test("a language this Mac cannot recognize ends in device-mac, never in the consent question", async () => {
    const shell = new Shell();
    shell.reachOf = "none";
    const { dictation } = desktop(shell);
    await dictation.start();
    expect(dictation.state).toEqual({ kind: "error", reason: "device-mac" });
    expect(shell.starts).toEqual([]);
  });

  test.each([
    "mic-system",
    "speech-system",
    "device-mac",
    "mic-windows",
    "device-windows",
    "model-downloading",
  ] as const)("a start refused with %s shows that reason, and Try again starts afresh", async (refused) => {
    const shell = new Shell();
    const { dictation, open } = desktop(shell);
    await dictation.start();
    const failed = until(dictation, (state) => state.kind === "error");
    shell.reply({ refused });
    expect(await failed).toEqual({ kind: "error", reason: refused });
    await dictation.start();
    await open({ session: 2 });
    expect(dictation.state.kind).toBe("listening");
  });

  test("a language whose model is not downloaded yet still reaches the shell, and its refusal starts nothing", async () => {
    const shell = new Shell();
    shell.reachOf = "download";
    const { dictation } = desktop(shell);
    await dictation.start();
    expect(shell.starts).toEqual(["ko-KR"]);
    expect(shell.servers).toEqual([false]);
    const refused = until(dictation, (state) => state.kind === "error");
    shell.reply({ refused: "model-downloading" });
    expect(await refused).toEqual({ kind: "error", reason: "model-downloading" });
    expect(shell.starts).toHaveLength(1);
  });

  test("a recognizer that fails to start shows its own message", async () => {
    const shell = new Shell();
    const { dictation } = desktop(shell);
    await dictation.start();
    const failed = until(dictation, (state) => state.kind === "error");
    shell.reply({ refused: "start-failed", detail: "cannot create SAPI worker" });
    expect(await failed).toEqual({ kind: "error", reason: "start-failed", detail: "cannot create SAPI worker" });
  });

  test("a busy shell reads as the service refusing", async () => {
    const busy = new Shell();
    const { dictation } = desktop(busy);
    await dictation.start();
    const failed = until(dictation, (state) => state.kind === "error");
    busy.reply({ refused: "busy" });
    expect(await failed).toEqual({ kind: "error", reason: "service" });
  });

  test("the session's words become the transcript; another session's events change nothing", async () => {
    const shell = new Shell();
    const { dictation, open } = desktop(shell);
    await dictation.start();
    await open();
    shell.send({ session: 9, kind: "result", text: "not mine", final: true });
    shell.send({ session: 1, kind: "speechstart" });
    shell.send({ session: 1, kind: "result", text: "git status", final: false });
    expect(dictation.state).toEqual({ kind: "listening", since: 1_000, heard: true, text: "git status" });
    shell.send({ session: 1, kind: "speechend" });
    expect(dictation.state.kind).toBe("transcribing");
    shell.send({ session: 1, kind: "result", text: "git status.", final: true });
    shell.send({ session: 1, kind: "end" });
    expect(dictation.state).toEqual({ kind: "ready", transcript: "git status." });
  });

  test("Done ends the audio in the shell; Cancel ends the session there and drops its words", async () => {
    const shell = new Shell();
    const { dictation, open } = desktop(shell);
    await dictation.start();
    await open();
    dictation.stop();
    expect(shell.stops).toEqual([1]);
    dictation.cancel();
    expect(shell.aborts).toEqual([1]);
    shell.send({ session: 1, kind: "result", text: "late", final: true });
    expect(dictation.state).toEqual({ kind: "idle" });
  });

  test("Cancel before the shell answers ends that session as soon as it exists", async () => {
    const shell = new Shell();
    const aborted = Promise.withResolvers<number>();
    shell.abort = (session) => aborted.resolve(session);
    const { dictation } = desktop(shell);
    await dictation.start();
    dictation.cancel();
    shell.reply({ session: 4 });
    expect(await aborted.promise).toBe(4);
  });
});

describe("the bridge boundary", () => {
  test("the shell's dictation exists only when the bridge offers every method", () => {
    const full = {
      dictationAvailable: () => true,
      dictationStart: () => ({ session: 1 }),
      dictationStop: () => true,
      dictationAbort: () => true,
      onDictationEvent: () => undefined,
    };
    expect(desktopDictation({ doriface: full })).not.toBeNull();
    expect(desktopDictation({ doriface: { ...full, platform: "win32" } })?.unavailableReason).toBe("device-windows");
    expect(desktopDictation({ doriface: { ...full, onDictationEvent: undefined } })).toBeNull();
    expect(desktopDictation({})).toBeNull();
  });

  test("only well-formed events are heard", () => {
    expect(parseDictationEvent({ session: 1, kind: "end" })).toEqual({ session: 1, kind: "end" });
    expect(parseDictationEvent({ session: 1, kind: "error", code: "mic-system" })).toEqual({
      session: 1,
      kind: "error",
      code: "mic-system",
    });
    for (const bad of [null, { session: "1", kind: "end" }, { session: 1, kind: "result", text: 2, final: true }]) {
      expect(parseDictationEvent(bad)).toBeNull();
    }
  });

  test("the system's reasons pass through as they are; a busy shell reads as the service refusing", () => {
    expect(errorFor("mic-system", true)).toBe("mic-system");
    expect(errorFor("speech-system", true)).toBe("speech-system");
    expect(errorFor("device-mac", true)).toBe("device-mac");
    expect(errorFor("busy", true)).toBe("service");
    expect(errorFor("not-allowed", false)).toBe("permission");
  });
});
