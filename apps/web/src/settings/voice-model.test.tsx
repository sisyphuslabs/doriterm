import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { DictationReach } from "../voice/desktop-recognizer.ts";
import type { SpeechModelState } from "../voice/speech-model.ts";
import { languageName } from "../voice/voice-settings.ts";
import { voiceStore } from "../voice/voice-store.ts";
import { LanguageChoices } from "./voice-languages.tsx";
import { VoiceSection } from "./voice-section.tsx";

const TOTAL = 265_000_000;
const stored = voiceStore.value;
let root: Root;
let host: HTMLElement;

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  voiceStore.update(stored);
  Reflect.deleteProperty(window, "doriface");
});

/** A Windows shell that needs a downloaded model for Korean, driven by the test; `old` predates the model. */
function windowsShell({ old = false } = {}) {
  let model: SpeechModelState = { state: "absent", total: TOTAL };
  const listeners: ((next: SpeechModelState) => void)[] = [];
  const downloads: SpeechModelState["state"][] = [];
  const reach = (lang: string): DictationReach => {
    if (lang !== "ko-KR") return "device";
    if (old) return "none";
    return model.state === "ready" ? "device" : "download";
  };
  const bridge = {
    version: "0.1.0",
    platform: "win32",
    dictationAvailable: async (lang: string) => reach(lang),
    dictationStart: async () => ({ refused: "model-downloading" }),
    dictationStop: async () => true,
    dictationAbort: async () => true,
    onDictationEvent: () => undefined,
  };
  const modelBridge = {
    dictationModel: async () => model,
    dictationModelDownload: async () => void downloads.push(model.state),
    onDictationModel: (listener: (next: SpeechModelState) => void) => void listeners.push(listener),
  };
  Reflect.set(window, "doriface", old ? bridge : { ...bridge, ...modelBridge });
  return {
    downloads,
    listeners,
    become: (next: SpeechModelState) =>
      act(async () => {
        model = next;
        for (const listener of listeners) listener(next);
      }),
  };
}

/** Settings > Voice input with the language sheet's list beside it: Base UI opens no sheet once loaded without a DOM. */
const open = (languages: readonly string[], engine: "device" | "soniox" = "device") =>
  act(async () => {
    voiceStore.update({ languages, engine });
    root.render(
      <>
        <VoiceSection />
        <LanguageChoices />
      </>,
    );
  });

/** Clicks the button that shows `label`. */
async function click(label: string): Promise<void> {
  const button = [...host.querySelectorAll("button")].find((each) => each.textContent?.startsWith(label));
  if (button === undefined) throw new Error(`no button ${label}`);
  await act(async () => button.click());
}

const pick = (tag: string) => click(languageName(tag));

const shown = () => host.querySelector("[data-voice-model]")?.getAttribute("data-voice-model") ?? null;

test("choosing Korean starts one download", async () => {
  const shell = windowsShell();
  await open([]);
  await pick("ko-KR");
  expect(voiceStore.value.languages).toEqual(["ko-KR"]);
  expect(shell.downloads).toEqual(["absent"]);
  expect(shown()).toBe("absent");
});

test("Settings opened with Korean already chosen starts none, and adds one listener however often it opens", async () => {
  const shell = windowsShell();
  await open(["ko-KR"]);
  expect(shown()).toBe("absent");
  await act(async () => root.render(null));
  await open(["ko-KR"]);
  expect(shell.downloads).toEqual([]);
  expect(shell.listeners).toHaveLength(1);
});

test("a language Windows recognizes, Korean after another, or Korean for Soniox downloads nothing", async () => {
  const shell = windowsShell();
  await open([]);
  await pick("en-US");
  await pick("ko-KR");
  expect(voiceStore.value.languages).toEqual(["en-US", "ko-KR"]);
  await open([], "soniox");
  await pick("ko-KR");
  expect(voiceStore.value.languages).toEqual(["ko-KR"]);
  expect(shell.downloads).toEqual([]);
});

test("the note follows the download: progress, a failure with Retry, then the device", async () => {
  const shell = windowsShell();
  await open(["ko-KR"]);
  await shell.become({ state: "downloading", received: 53_000_000, total: TOTAL });
  const bar = host.querySelector('[role="progressbar"]');
  expect(bar?.getAttribute("aria-valuenow")).toBe("53000000");
  expect(bar?.getAttribute("aria-valuemax")).toBe(String(TOTAL));

  await shell.become({ state: "failed", total: TOTAL });
  expect(host.querySelector('[role="progressbar"]')).toBeNull();
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  await click("Retry");
  expect(shell.downloads).toEqual(["failed"]);

  await shell.become({ state: "ready", total: TOTAL });
  expect(shown()).toBe("device");
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

test("a Windows shell from before the model shows its note as it did, and choosing Korean breaks nothing", async () => {
  windowsShell({ old: true });
  await open([]);
  const before = host.querySelector("[data-voice-on-mac]")?.textContent;
  expect(before).toBeTruthy();
  await pick("ko-KR");
  expect(voiceStore.value.languages).toEqual(["ko-KR"]);
  expect(shown()).toBeNull();
  expect(host.querySelector("[data-voice-on-mac]")?.textContent).toBe(before);
});
