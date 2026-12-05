import { describe, expect, test } from "bun:test";
import { connectRelayClient } from "./connector.ts";
import { ed25519Signer, generateSigningKey } from "./signer.ts";
import { Uplink } from "./uplink.ts";
import { hostIdOf, parseTrafficClass } from "./wire/index.ts";

class RecordingSocket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readonly url: string;
  readyState = RecordingSocket.CONNECTING;
  binaryType: BinaryType = "arraybuffer";

  constructor(url: string) {
    super();
    this.url = url;
    queueMicrotask(() => {
      if (this.readyState !== RecordingSocket.CONNECTING) return;
      this.readyState = RecordingSocket.OPEN;
      this.dispatchEvent(new Event("open"));
    });
  }

  send(): void {}

  close(code = 1000, reason = ""): void {
    if (this.readyState === RecordingSocket.CLOSED) return;
    this.readyState = RecordingSocket.CLOSED;
    this.dispatchEvent(new CloseEvent("close", { code, reason }));
  }
}

describe("relay traffic query parameter (#3463)", () => {
  test("parseTrafficClass accepts only test and internal", () => {
    expect(parseTrafficClass("test")).toBe("test");
    expect(parseTrafficClass("internal")).toBe("internal");
    expect(parseTrafficClass("product")).toBeUndefined();
    expect(parseTrafficClass("")).toBeUndefined();
    expect(parseTrafficClass(undefined)).toBeUndefined();
  });

  test("Uplink omits traffic by default and appends ?traffic= when configured", async () => {
    const signer = ed25519Signer(generateSigningKey());
    const urls: string[] = [];
    const createSocket = (url: string) => {
      urls.push(url);
      return new RecordingSocket(url) as unknown as WebSocket;
    };

    const plain = await Uplink.start({ relayUrl: "https://relay.example", signer, onSession: () => {}, createSocket });
    plain.stop();
    const tagged = await Uplink.start({
      relayUrl: "https://relay.example",
      signer,
      traffic: "test",
      onSession: () => {},
      createSocket,
    });
    tagged.stop();
    const internal = await Uplink.start({
      relayUrl: "https://relay.example",
      signer,
      credit: false,
      traffic: "internal",
      onSession: () => {},
      createSocket,
    });
    internal.stop();

    expect(new URL(urls[0] ?? "").searchParams.get("traffic")).toBeNull();
    expect(new URL(urls[1] ?? "").searchParams.get("traffic")).toBe("test");
    expect(new URL(urls[1] ?? "").searchParams.get("credit")).toBe("1");
    expect(new URL(urls[2] ?? "").searchParams.get("traffic")).toBe("internal");
    expect(new URL(urls[2] ?? "").searchParams.get("credit")).toBeNull();
  });

  test("connectRelayClient omits traffic by default and appends ?traffic= when configured", async () => {
    const hostId = await hostIdOf(generateSigningKey().subarray(0, 32));
    const urls: string[] = [];
    const createSocket = (url: string) => {
      urls.push(url);
      return new RecordingSocket(url) as unknown as WebSocket;
    };

    const plain = await connectRelayClient({ relayUrl: "https://relay.example", hostId, bestOf: 1, createSocket });
    plain.close();
    const tagged = await connectRelayClient({
      relayUrl: "https://relay.example",
      hostId,
      bestOf: 1,
      traffic: "test",
      createSocket,
    });
    tagged.close();
    const internal = await connectRelayClient({
      relayUrl: "https://relay.example",
      hostId,
      bestOf: 1,
      traffic: "internal",
      createSocket,
    });
    internal.close();

    expect(new URL(urls[0] ?? "").searchParams.get("traffic")).toBeNull();
    expect(new URL(urls[1] ?? "").searchParams.get("traffic")).toBe("test");
    expect(new URL(urls[2] ?? "").searchParams.get("traffic")).toBe("internal");
  });
});
