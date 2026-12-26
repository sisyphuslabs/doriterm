import { expect, test } from "bun:test";
import { Dictation, type DictationOptions } from "./dictation.ts";
import { Fake } from "./dictation-rig.ts";
import { createDictation } from "./dictation-runtime.ts";
import type { RecognizerClass } from "./recognizer.ts";
import type { Engine } from "./voice-settings.ts";
import { voiceStore } from "./voice-store.ts";

/** A page whose engine another tab can change while its question is open, as dictation-runtime.ts resolves it. */
function page(first: Engine, mac = false) {
  const heard: string[] = [];
  const choice = { engine: first, servers: [] as string[] };
  const recognizer = (name: string, statics: object): RecognizerClass =>
    Object.assign(
      class extends Fake {
        override start(): void {
          heard.push(this.processLocally ? `${name} on the device` : name);
        }
      },
      statics,
    );
  const browser = recognizer("the browser's service", {
    available: async () => "downloadable",
    install: async () => true,
  });
  const apple = recognizer("Apple's servers", { available: async () => "unavailable", server: async () => true });
  const soniox = recognizer("Soniox", { available: async () => "available" });
  const options = (): DictationOptions =>
    choice.engine === "soniox"
      ? {
          support: { kind: "ok", recognizer: soniox },
          language: () => "ko-KR",
          engine: () => "service",
          remember: () => undefined,
        }
      : {
          support: { kind: "ok", recognizer: mac ? apple : browser },
          language: () => "ko-KR",
          engine: () => (mac ? "device" : choice.engine),
          remember: (engine) => (choice.engine = engine),
          ...(mac
            ? {
                server: {
                  allowed: () => false,
                  allow: (lang: string) => void choice.servers.push(lang),
                  soniox: () => (choice.engine = "soniox"),
                },
              }
            : {}),
        };
  return { dictation: new Dictation(options), choice, heard };
}

test("Allow names the browser's service: Soniox chosen meanwhile hears nothing, and the question goes", async () => {
  const { dictation, choice, heard } = page("ask");
  await dictation.start();
  choice.engine = "soniox";
  await dictation.allowService();
  expect(heard).toEqual([]);
  expect(dictation.state).toEqual({ kind: "idle" });
  await dictation.start();
  expect(heard).toEqual(["Soniox"]);
});

test("Allow never undoes on-device only chosen meanwhile, and the next dictation stays on the device", async () => {
  const { dictation, choice, heard } = page("ask");
  await dictation.start();
  choice.engine = "device";
  await dictation.allowService();
  expect(choice.engine).toBe("device");
  expect(heard).toEqual([]);
  expect(dictation.state).toEqual({ kind: "idle" });
  await dictation.start();
  expect(heard).toEqual(["the browser's service on the device"]);
});

test("Allow still answers when the same service was allowed meanwhile", async () => {
  const { dictation, choice, heard } = page("ask");
  await dictation.start();
  choice.engine = "service";
  await dictation.allowService();
  expect(heard).toEqual(["the browser's service"]);
});

test("Keep on this device drops a question outdated by Soniox instead of failing on it", async () => {
  const { dictation, choice, heard } = page("ask");
  await dictation.start();
  choice.engine = "soniox";
  await dictation.keepOnDevice();
  expect(heard).toEqual([]);
  expect(dictation.state).toEqual({ kind: "idle" });
  await dictation.start();
  expect(heard).toEqual(["Soniox"]);
});

test("Apple's servers hear nothing once Soniox was chosen, and Choose Soniox still starts it", async () => {
  const { dictation, choice, heard } = page("ask", true);
  await dictation.start();
  expect(dictation.state).toEqual({ kind: "server-consent" });
  choice.engine = "soniox";
  dictation.useServer();
  expect(choice.servers).toEqual([]);
  expect(heard).toEqual([]);
  expect(dictation.state).toEqual({ kind: "idle" });

  const other = page("ask", true);
  await other.dictation.start();
  other.choice.engine = "soniox";
  await other.dictation.chooseSoniox();
  expect(other.heard).toEqual(["Soniox"]);
});

for (const chosen of ["soniox", "device"] as const)
  for (const answer of ["allowService", "keepOnDevice"] as const)
    test(`${answer} after ${chosen} was picked in this tab's Settings sends nothing off this device and keeps the pick`, async () => {
      const made: Fake[] = [];
      class Speech extends Fake {
        static readonly available = async () => "downloadable" as const;
        static readonly install = async () => true;
        constructor() {
          super();
          made.push(this);
        }
      }
      const before = { engine: voiceStore.value.engine, window: Reflect.get(globalThis, "window") };
      Reflect.set(globalThis, "window", { isSecureContext: true, SpeechRecognition: Speech });
      try {
        voiceStore.update({ engine: "ask" });
        const dictation = createDictation();
        await dictation.start();
        expect(dictation.state).toEqual({ kind: "consent", device: true });
        voiceStore.update({ engine: chosen });
        await dictation[answer]();
        expect(voiceStore.value.engine).toBe(chosen);
        // Keep on this device after on-device only is the same answer, so it goes ahead there.
        const goesAhead = chosen === "device" && answer === "keepOnDevice";
        expect(dictation.state.kind).toBe(goesAhead ? "listening" : "idle");
        expect(made.map((each) => each.processLocally)).toEqual(goesAhead ? [true] : []);
        dictation.close();
      } finally {
        voiceStore.update({ engine: before.engine });
        if (before.window === undefined) Reflect.deleteProperty(globalThis, "window");
        else Reflect.set(globalThis, "window", before.window);
      }
    });
