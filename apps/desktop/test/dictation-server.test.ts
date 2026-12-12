import { describe, expect, test } from "bun:test";
import { DictationHost, type SpeechAddon } from "../src/main/dictation.ts";
import { isDictationReach } from "../src/shared/bridge.ts";
import { mic, Page, setup } from "./dictation-fakes.ts";

describe("where macOS can recognize a language: on this Mac, on Apple's servers, or nowhere", () => {
  test("a language with an on-device recognizer is on the device, whatever the servers can do", () => {
    const { host } = setup();
    expect(host.reach("ko-KR")).toBe("device");
  });

  test("Korean without its Dictation download is on Apple's servers only; nothing at all is none", () => {
    const { host, addon } = setup();
    addon.onDevice = false;
    expect(host.reach("ko-KR")).toBe("server");
    addon.server = false;
    expect(host.reach("ko-KR")).toBe("none");
  });

  test("an addon without a server recognizer (Windows SAPI) only ever reaches the device", async () => {
    const sapi: SpeechAddon = {
      ready: () => true,
      speechStatus: () => "granted",
      requestSpeech: async () => "granted",
      supportsOnDevice: () => false,
      start: () => 1,
      stop: () => undefined,
      abort: () => undefined,
    };
    const host = new DictationHost(sapi, mic("granted"), "win32");
    expect(host.reach("ko-KR")).toBe("none");
    expect(await host.start(new Page(1), "ko-KR", true)).toEqual({ refused: "device-windows" });
  });

  test("only the three reaches cross the bridge", () => {
    for (const reach of ["device", "server", "none"]) expect(isDictationReach(reach)).toBe(true);
    for (const other of [true, false, "", "cloud", null]) expect(isDictationReach(other)).toBe(false);
  });
});

describe("a dictation on Apple's servers starts only when the page asked for it", () => {
  test("with the person's yes, a language with no on-device recognizer starts on Apple's servers", async () => {
    const { host, addon } = setup();
    addon.onDevice = false;
    expect(await host.start(new Page(1), "ko-KR", true)).toEqual({ session: 1 });
    expect(addon.servers).toEqual([true]);
  });

  test("without it, the same language is refused and nothing starts", async () => {
    const { host, addon } = setup();
    addon.onDevice = false;
    expect(await host.start(new Page(1), "ko-KR")).toEqual({ refused: "device-mac" });
    expect(await host.start(new Page(1), "ko-KR", "yes")).toEqual({ refused: "device-mac" });
    expect(addon.started).toEqual([]);
  });

  test("once the language is on this Mac, a page that allowed the servers is recognized on the device", async () => {
    const { host, addon } = setup();
    expect(await host.start(new Page(1), "ko-KR", true)).toEqual({ session: 1 });
    expect(addon.servers).toEqual([false]);
  });

  test("a yes cannot reach a server that is not there: no recognizer anywhere is device-mac", async () => {
    const { host, addon } = setup();
    addon.onDevice = false;
    addon.server = false;
    expect(await host.start(new Page(1), "ko-KR", true)).toEqual({ refused: "device-mac" });
    expect(addon.started).toEqual([]);
  });
});

describe("macOS's own error reaches the page", () => {
  test("an error event keeps the NSError domain and code the addon put on it, and nothing else", async () => {
    const { host, addon } = setup();
    const page = new Page(1);
    await host.start(page, "ko-KR");
    addon.fire(1, { kind: "error", code: "service", detail: "kAFAssistantErrorDomain 1101", extra: "dropped" });
    addon.fire(1, { kind: "error", code: "dictation-mac" });
    expect(page.sent).toEqual([
      { session: 1, kind: "error", code: "service", detail: "kAFAssistantErrorDomain 1101" },
      { session: 1, kind: "error", code: "dictation-mac" },
    ]);
  });

  test("a detail that is not a domain and a code never reaches the page", async () => {
    const { host, addon } = setup();
    const page = new Page(1);
    await host.start(page, "ko-KR");
    addon.fire(1, { kind: "error", code: "service", detail: "<img src=x>" });
    addon.fire(1, { kind: "error", code: "service", detail: `${"d".repeat(120)} 1` });
    expect(page.sent).toEqual([]);
  });
});
