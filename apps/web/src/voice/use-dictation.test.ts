import { expect, test } from "bun:test";
import type { DictationHandle, DictationState } from "./dictation.ts";
import { createLazyDictation } from "./use-dictation.ts";
import { voiceStore } from "./voice-store.ts";

function FakeSpeech(): void {
  // Recognizer stub constructor checked by typeof === "function".
}

const noop = (): void => undefined;
const noopAsync = async (): Promise<void> => undefined;

function fakeHandle(onStart?: () => DictationState): {
  readonly handle: DictationHandle;
  readonly starts: number[];
  readonly setState: (next: DictationState) => void;
} {
  let current: DictationState = { kind: "idle" };
  const listeners = new Set<() => void>();
  const starts: number[] = [];
  const setState = (next: DictationState): void => {
    current = next;
    for (const listener of listeners) listener();
  };
  const handle: DictationHandle = {
    get state() {
      return current;
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async start() {
      starts.push(1);
      setState(onStart?.() ?? { kind: "listening", since: 0, heard: false, text: "" });
    },
    allowService: noopAsync,
    keepOnDevice: noopAsync,
    useServer: noop,
    chooseSoniox: noopAsync,
    stop: noop,
    cancel: () => handle.close(),
    back: () => handle.close(),
    close: () => setState({ kind: "idle" }),
    edit: noop,
    take: () => null,
  };
  return { handle, starts, setState };
}

class TrackingAudio {
  resumed = 0;
  closed = 0;
  constructor(created: TrackingAudio[]) {
    created.push(this);
  }
  resume() {
    this.resumed += 1;
    return Promise.resolve();
  }
  close() {
    this.closed += 1;
    return Promise.resolve();
  }
}

function withEnv<T>(
  overrides: { readonly window: Record<string, unknown>; readonly audio?: unknown },
  fn: () => Promise<T> | T,
): Promise<T> {
  const prevEngine = voiceStore.value.engine;
  const hadWindow = "window" in globalThis;
  const prevWindow = Reflect.get(globalThis, "window");
  const hadAudio = "AudioContext" in globalThis;
  const prevAudio = Reflect.get(globalThis, "AudioContext");
  Reflect.set(globalThis, "window", overrides.window);
  if (overrides.audio !== undefined) Reflect.set(globalThis, "AudioContext", overrides.audio);
  const restore = (): void => {
    voiceStore.update({ engine: prevEngine });
    if (hadWindow) Reflect.set(globalThis, "window", prevWindow);
    else Reflect.deleteProperty(globalThis, "window");
    if (hadAudio) Reflect.set(globalThis, "AudioContext", prevAudio);
    else Reflect.deleteProperty(globalThis, "AudioContext");
  };
  return Promise.resolve().then(fn).finally(restore);
}

test("never loads the dictation runtime until start, and skips loading when unavailable", async () => {
  let loads = 0;
  const dictation = createLazyDictation(async () => {
    loads += 1;
    return { createDictation: () => fakeHandle().handle };
  });
  expect(dictation.state).toEqual({ kind: "idle" });
  expect(loads).toBe(0);
  await withEnv({ window: { isSecureContext: true } }, async () => {
    voiceStore.update({ engine: "ask" });
    await dictation.start();
    expect(loads).toBe(0);
    expect(dictation.state).toEqual({ kind: "unavailable", why: "unsupported" });
  });
});

test("cancels a pending runtime load on close without starting, then starts cleanly on retry", async () => {
  const deferred = Promise.withResolvers<{ readonly createDictation: () => DictationHandle }>();
  const fake = fakeHandle();
  let loads = 0;
  const dictation = createLazyDictation(() => {
    loads += 1;
    return deferred.promise;
  });
  await withEnv({ window: { isSecureContext: true, SpeechRecognition: FakeSpeech } }, async () => {
    voiceStore.update({ engine: "ask" });
    const starting = dictation.start();
    dictation.close();
    deferred.resolve({ createDictation: () => fake.handle });
    await starting;
    expect(fake.starts).toHaveLength(0);
    expect(dictation.state).toEqual({ kind: "idle" });

    await dictation.start();
    expect(loads).toBe(1);
    expect(fake.starts).toHaveLength(1);
    expect(dictation.state.kind).toBe("listening");
  });
});

test("surfaces a service error if loading the runtime fails, then retries loading cleanly", async () => {
  const fake = fakeHandle();
  let loads = 0;
  const dictation = createLazyDictation(async () => {
    loads += 1;
    if (loads === 1) throw new Error("offline");
    return { createDictation: () => fake.handle };
  });
  await withEnv({ window: { isSecureContext: true, SpeechRecognition: FakeSpeech } }, async () => {
    voiceStore.update({ engine: "ask" });
    await dictation.start();
    expect(loads).toBe(1);
    expect(dictation.state).toEqual({ kind: "error", reason: "service" });

    await dictation.start();
    expect(loads).toBe(2);
    expect(fake.starts).toHaveLength(1);
    expect(dictation.state.kind).toBe("listening");
  });
});

test("primes AudioContext synchronously inside start for soniox and closes stale contexts on overlap", async () => {
  const created: TrackingAudio[] = [];
  class FakeAudio extends TrackingAudio {
    constructor() {
      super(created);
    }
  }
  const deferred = Promise.withResolvers<{
    readonly createDictation: (takeAudio?: () => AudioContext | undefined) => DictationHandle;
  }>();
  const handed: unknown[] = [];
  const fake = fakeHandle();
  const dictation = createLazyDictation(() => deferred.promise);

  await withEnv({ window: { isSecureContext: true }, audio: FakeAudio }, async () => {
    voiceStore.update({ engine: "soniox" });
    const first = dictation.start();
    const second = dictation.start();
    expect(created).toHaveLength(2);
    expect(created[0]?.closed).toBe(1);
    expect(created[1]?.resumed).toBe(1);
    expect(created[1]?.closed).toBe(0);

    deferred.resolve({
      createDictation: (takeAudio) => {
        handed.push(takeAudio?.());
        return fake.handle;
      },
    });
    await Promise.all([first, second]);
    expect(handed).toEqual([created[1]]);
    expect(fake.starts).toHaveLength(1);
  });
});

function ThrowingAudio(): never {
  throw new DOMException("blocked", "NotAllowedError");
}

test("falls through to loaded.start when AudioContext construction throws during priming", async () => {
  const handed: unknown[] = [];
  let capturedTake: (() => AudioContext | undefined) | undefined;
  const fake = fakeHandle(() => {
    handed.push(capturedTake?.());
    return { kind: "error", reason: "permission" };
  });
  const dictation = createLazyDictation(async () => ({
    createDictation: (takeAudio) => {
      capturedTake = takeAudio;
      return fake.handle;
    },
  }));

  await withEnv({ window: { isSecureContext: true }, audio: ThrowingAudio }, async () => {
    voiceStore.update({ engine: "soniox" });
    await dictation.start();
    expect(fake.starts).toHaveLength(1);
    expect(handed).toEqual([undefined]);
    expect(dictation.state).toEqual({ kind: "error", reason: "permission" });
  });
});

test("closes unconsumed primed AudioContext in finally when engine switches mid-load", async () => {
  const created: TrackingAudio[] = [];
  class FakeAudio extends TrackingAudio {
    constructor() {
      super(created);
    }
  }
  const deferred = Promise.withResolvers<{
    readonly createDictation: (takeAudio?: () => AudioContext | undefined) => DictationHandle;
  }>();
  let savedTake: (() => AudioContext | undefined) | undefined;
  const fake = fakeHandle();
  const dictation = createLazyDictation(() => deferred.promise);

  await withEnv({ window: { isSecureContext: true }, audio: FakeAudio }, async () => {
    voiceStore.update({ engine: "soniox" });
    const starting = dictation.start();
    expect(created).toHaveLength(1);
    voiceStore.update({ engine: "service" });
    deferred.resolve({
      createDictation: (takeAudio) => {
        savedTake = takeAudio;
        return fake.handle;
      },
    });
    await starting;
    expect(created[0]?.closed).toBe(1);
    expect(savedTake?.()).toBeUndefined();
    await dictation.start();
    expect(savedTake?.()).toBeUndefined();
  });
});
