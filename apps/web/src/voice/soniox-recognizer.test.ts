import { describe, expect, test } from "bun:test";
import { transcriptOf } from "./transcript.ts";
import { sonioxRecognizer, sonioxSocketUrl, type SonioxCapture, type SonioxSocket } from "./soniox-recognizer.ts";

class FakeSocket extends EventTarget implements SonioxSocket {
  readonly sent: (string | ArrayBuffer)[] = [];
  closed = false;
  readonly listenerCounts = new Map<string, number>();
  readonly url: string;
  readonly protocols: readonly string[];
  constructor(url: string, protocols: readonly string[]) {
    super();
    this.url = url;
    this.protocols = protocols;
  }
  override addEventListener(
    type: string,
    callback: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void {
    this.listenerCounts.set(type, (this.listenerCounts.get(type) ?? 0) + 1);
    super.addEventListener(type, callback, options);
  }
  override removeEventListener(
    type: string,
    callback: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void {
    this.listenerCounts.set(type, Math.max(0, (this.listenerCounts.get(type) ?? 0) - 1));
    super.removeEventListener(type, callback, options);
  }
  send(data: string | ArrayBuffer): void {
    this.sent.push(data);
    this.dispatchEvent(new Event("sent"));
  }
  close(): void {
    this.closed = true;
  }
  answer(value: unknown): void {
    this.dispatchEvent(Object.assign(new Event("message"), { data: JSON.stringify(value) }));
  }
}

class FakeCapture extends EventTarget implements SonioxCapture {
  closed = false;
  readonly #failure: DOMException | undefined;
  constructor(failure?: DOMException) {
    super();
    this.#failure = failure;
  }
  async open(): Promise<void> {
    if (this.#failure !== undefined) throw this.#failure;
  }
  close(): void {
    this.closed = true;
  }
  chunk(): void {
    this.dispatchEvent(Object.assign(new Event("data"), { data: new Int16Array([1, -1, 2]).buffer }));
  }
}

const KEY = { apiKey: "sk-test", model: "stt-rt-v6", baseUrl: "https://api.soniox.com" };

interface RigOptions {
  readonly keyless?: boolean;
  readonly continuous?: boolean;
  readonly micFailure?: DOMException;
  readonly opens?: boolean;
  readonly languages?: readonly string[];
}

function rig({ keyless = false, continuous = true, micFailure, opens = true, languages = ["ko-KR"] }: RigOptions = {}) {
  const sockets: FakeSocket[] = [];
  const { promise: configured, resolve: sentFirst } = Promise.withResolvers<FakeSocket>();
  const { promise: dialed, resolve: dial } = Promise.withResolvers<FakeSocket>();
  const capture = new FakeCapture(micFailure);
  const Recognizer = sonioxRecognizer({
    key: async () => (keyless ? undefined : KEY),
    socket: (url, protocols) => {
      const socket = new FakeSocket(url, protocols);
      sockets.push(socket);
      socket.addEventListener("sent", () => sentFirst(socket), { once: true });
      if (opens) queueMicrotask(() => socket.dispatchEvent(new Event("open")));
      dial(socket);
      return socket;
    },
    capture: () => capture,
    languages: () => languages,
  });
  const session = new Recognizer();
  session.lang = languages[0] ?? "";
  session.continuous = continuous;
  const events: { type: string; text?: string; error?: unknown }[] = [];
  for (const type of ["start", "speechstart", "speechend", "result", "error", "end"])
    session.addEventListener(type, (event) =>
      events.push({ type, text: transcriptOf(Reflect.get(event, "results")), error: Reflect.get(event, "error") }),
    );
  const ended = new Promise<void>((resolve) => session.addEventListener("end", () => resolve()));
  const recording = new Promise((resolve) => session.addEventListener("start", resolve, { once: true }));
  const errorOf = () => events.find((event) => event.type === "error")?.error;
  return { session, sockets, capture, events, ended, configured, dialed, recording, errorOf };
}

describe("Soniox dictation", () => {
  test("hears every language picked, each language once, in the order picked", async () => {
    const { session, configured } = rig({ languages: ["ko-KR", "en-US", "en-GB", "ja-JP"] });
    session.start();
    const socket = await configured;
    expect(JSON.parse(String(socket.sent[0])).language_hints).toEqual(["ko", "en", "ja"]);
    session.abort();
  });

  test("connects with the key in the protocols list and streams 16 kHz mono PCM to a transcript", async () => {
    const { session, capture, events, ended, configured, recording } = rig();
    session.start();
    const socket = await configured;
    await recording;
    expect(socket.url).toBe("wss://stt-rt.soniox.com/transcribe-websocket");
    expect(socket.protocols).toEqual(["soniox-api-key", "sk-test"]);
    // Raw PCM on every engine: iOS records only MP4, which Soniox's `auto` cannot read (#3067).
    expect(JSON.parse(String(socket.sent[0]))).toEqual({
      model: "stt-rt-v6",
      audio_format: "pcm_s16le",
      sample_rate: 16000,
      num_channels: 1,
      language_hints: ["ko"],
    });
    expect(String(socket.sent[0])).not.toContain("sk-test");

    capture.chunk();
    expect(socket.sent[1]).toBeInstanceOf(ArrayBuffer);
    socket.answer({
      tokens: [
        { text: "안녕", is_final: true },
        { text: "하세", is_final: false },
      ],
    });
    socket.answer({ tokens: [{ text: "하세요", is_final: true }] });
    session.stop();
    expect(capture.closed).toBe(true);
    expect(socket.sent.at(-1)).toBe("");
    capture.chunk();
    expect(socket.sent.at(-1)).toBe("");
    socket.answer({ tokens: [], finished: true });
    await ended;
    expect(events.map((event) => event.type)).toEqual(["start", "speechstart", "result", "result", "end"]);
    expect(events.filter((event) => event.type === "result").map((event) => event.text)).toEqual([
      "안녕하세",
      "안녕하세요",
    ]);
  });

  test("one utterance asks for endpoint detection and ends the take itself when the speaker stops", async () => {
    const { session, capture, events, ended, configured, recording } = rig({ continuous: false });
    session.start();
    const socket = await configured;
    await recording;
    expect(JSON.parse(String(socket.sent[0]))).toMatchObject({ enable_endpoint_detection: true });
    socket.answer({
      tokens: [
        { text: "ls", is_final: true },
        { text: "<end>", is_final: true },
      ],
    });
    expect(events.map((event) => event.type)).toEqual(["start", "speechstart", "result", "speechend"]);
    expect(capture.closed).toBe(true);
    expect(socket.sent.at(-1)).toBe("");
    socket.answer({ tokens: [], finished: true });
    await ended;
    expect(events.findLast((event) => event.type === "result")?.text).toBe("ls");
    expect(events.some((event) => event.type === "error")).toBe(false);
  });

  test("a Soniox error frame ends the session with an error, and no key says so without dialling", async () => {
    const failing = rig();
    failing.session.start();
    const socket = await failing.configured;
    socket.answer({ error_code: 401, error_type: "unauthenticated", error_message: "bad key" });
    await failing.ended;
    expect(failing.errorOf()).toBe("not-allowed");
    expect(failing.capture.closed).toBe(true);

    const keyless = rig({ keyless: true });
    keyless.session.start();
    await keyless.ended;
    expect(keyless.sockets).toEqual([]);
    expect(keyless.errorOf()).toBe("soniox-key");
    expect(keyless.capture.closed).toBe(true);
  });

  test("a refused or missing microphone is the mic's failure, not the service's", async () => {
    const denied = rig({ micFailure: new DOMException("denied", "NotAllowedError") });
    denied.session.start();
    await denied.ended;
    expect(denied.errorOf()).toBe("not-allowed");
    expect(denied.sockets[0]?.closed).toBe(true);

    const none = rig({ micFailure: new DOMException("no device", "NotFoundError") });
    none.session.start();
    await none.ended;
    expect(none.errorOf()).toBe("audio-capture");
  });

  test("a socket that closes before anything was heard is a network failure", async () => {
    const { session, ended, configured, recording, errorOf } = rig();
    session.start();
    const socket = await configured;
    await recording;
    socket.dispatchEvent(new Event("close"));
    await ended;
    expect(errorOf()).toBe("network");
  });

  test("Done before the socket opens sends nothing on it, and ends the stream once it is up", async () => {
    const { session, capture, ended, dialed, configured } = rig({ opens: false });
    session.start();
    const socket = await dialed;
    session.stop();
    expect(socket.sent).toEqual([]);
    socket.dispatchEvent(new Event("open"));
    await configured;
    await Promise.resolve();
    expect(socket.sent.at(-1)).toBe("");
    expect(capture.closed).toBe(true);
    socket.answer({ tokens: [], finished: true });
    await ended;
  });

  test.each(["listening", "after Done"] as const)(
    "abort %s closes the microphone and the socket at once and sends nothing more",
    async (when) => {
      const { session, capture, configured, recording, ended, errorOf } = rig();
      session.start();
      const socket = await configured;
      await recording;
      capture.chunk();
      if (when === "after Done") session.stop();
      const sent = [...socket.sent];
      session.abort();
      expect([capture.closed, socket.closed]).toEqual([true, true]);
      capture.chunk();
      capture.dispatchEvent(new Event("ended"));
      session.stop();
      await ended;
      expect(socket.sent).toEqual(sent);
      expect(errorOf()).toBe("aborted");
    },
  );

  test.each(["key", "socket"] as const)(
    "abort while the %s is still awaited opens nothing and sends nothing",
    async (step) => {
      const { session, sockets, capture, dialed } = rig({ opens: false });
      session.start();
      if (step === "socket") await dialed;
      session.abort();
      expect(capture.closed).toBe(true);
      for (const socket of sockets) socket.dispatchEvent(new Event("open"));
      // The key, the socket and the microphone have all answered by the next turn.
      await new Promise((resolve) => setImmediate(resolve));
      expect(sockets.map((socket) => [socket.closed, socket.sent.length])).toEqual(
        step === "socket" ? [[true, 0]] : [],
      );
    },
  );

  test("the socket address follows the Base URL, only on Soniox's own https hosts", () => {
    expect(sonioxSocketUrl("https://api.soniox.com")).toBe("wss://stt-rt.soniox.com/transcribe-websocket");
    expect(sonioxSocketUrl("https://stt-rt.eu.soniox.com/")).toBe("wss://stt-rt.eu.soniox.com/transcribe-websocket");
    expect(() => sonioxSocketUrl("http://api.soniox.com")).toThrow("https");
    expect(() => sonioxSocketUrl("https://stt.example.eu/")).toThrow("soniox.com");
    expect(() => sonioxSocketUrl("https://evilsoniox.com/")).toThrow("soniox.com");
  });

  test.each(["error", "close"] as const)(
    "early socket %s before open rejects opened promise and cleans up open/error/close listeners",
    async (failureEvent) => {
      const { session, capture, ended, dialed, errorOf } = rig({ opens: false });
      session.start();
      const socket = await dialed;
      expect(socket.listenerCounts.get("open")).toBe(1);
      expect(socket.listenerCounts.get("error")).toBe(2);
      expect(socket.listenerCounts.get("close")).toBe(2);

      socket.dispatchEvent(new Event(failureEvent));
      await ended;
      await Promise.resolve();
      expect(errorOf()).toBe("network");
      expect(capture.closed).toBe(true);
      expect(socket.closed).toBe(true);
      // The opened promise removed all three of its listeners so the async closure holding key.apiKey can be collected.
      expect(socket.listenerCounts.get("open")).toBe(0);
      expect(socket.listenerCounts.get("error")).toBe(1);
      expect(socket.listenerCounts.get("close")).toBe(1);

      // Even if an open event arrived later, nothing is sent on the closed socket.
      socket.dispatchEvent(new Event("open"));
      await Promise.resolve();
      expect(socket.sent).toEqual([]);
    },
  );

  test("abort before socket opens removes opened promise listeners immediately", async () => {
    const { session, ended, dialed, errorOf } = rig({ opens: false });
    session.start();
    const socket = await dialed;
    expect(socket.listenerCounts.get("open")).toBe(1);
    session.abort();
    await ended;
    expect(errorOf()).toBe("aborted");
    expect(socket.listenerCounts.get("open")).toBe(0);
    expect(socket.listenerCounts.get("error")).toBe(1);
    expect(socket.listenerCounts.get("close")).toBe(1);
  });
});
