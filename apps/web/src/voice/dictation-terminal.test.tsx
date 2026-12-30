import { afterAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
// React DOM loads before the registration below, as in every other file (#4043).
import { act } from "react";
import { createRoot } from "react-dom/client";
import { useDictation, type Voice } from "./use-dictation.ts";
import { VoiceDock } from "./voice-dock.tsx";
import { voiceStore } from "./voice-store.ts";

const engine = voiceStore.value.engine;
// Registered in this file only, so no other test gains a document (#2192).
GlobalRegistrator.register();
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
afterAll(async () => {
  voiceStore.update({ engine });
  await GlobalRegistrator.unregister();
});

test.each(["type", "send"] as const)(
  "words that arrive in the same moment as another terminal are dropped, not left there to %s (#5291)",
  async (deliver) => {
    const made: EventTarget[] = [];
    // This page's own events: the shared rig's are the ones from before the document above.
    class Speech extends EventTarget {
      constructor() {
        super();
        made.push(this);
      }
      start = (): void => undefined;
      stop = (): void => undefined;
      abort = (): void => undefined;
    }
    const fire = (type: string, fields: object = {}): void => {
      made[0]?.dispatchEvent(Object.assign(new Event(type), fields));
    };
    Object.assign(window, { SpeechRecognition: Speech, isSecureContext: true });
    voiceStore.update({ engine: "service" });
    const typed: string[] = [];
    let voice: Voice | undefined;
    function Screen({ address }: { readonly address: string }) {
      voice = useDictation(address);
      return (
        <VoiceDock
          voice={voice}
          target={address}
          onType={(text) => typed.push(`${address}: ${text}`)}
          onClose={() => undefined}
        />
      );
    }
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(<Screen address="t1" />));
    await act(async () => {
      await voice?.dictation.start();
    });
    expect(voice?.state.kind).toBe("listening");
    await act(async () => {
      fire("result", { results: [Object.assign([{ transcript: "rm -rf build" }], { isFinal: true })] });
      voice?.dictation.stop(deliver);
    });
    await act(async () => {
      root.render(<Screen address="t2" />);
      fire("end");
    });
    expect(typed).toEqual([]);
    expect(voice?.state).toEqual({ kind: "idle" });
    await act(async () => root.unmount());
  },
);
