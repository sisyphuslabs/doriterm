import type { Page } from "@playwright/test";

/** What the fake Soniox endpoint was asked: the socket's protocols (the key rides there) and the start message. */
export interface SonioxCall {
  readonly url: string;
  readonly protocols: readonly string[];
  readonly start: Record<string, unknown> | null;
}

/**
 * Call before page.goto. The page gets a mesh membership of its own (`window.__dorifaceVaultScope`, the app's test hook)
 * whose machines' copies of the vault document live in this page's localStorage, so the real vault keys and crypto run
 * without a mesh join; a reload finds the same member and copies. No real Soniox: a WebSocket to a soniox.com address
 * is a fake that answers the start message with `heard` and an endpoint, and the microphone is a silent oscillator.
 */
export async function stubSoniox(page: Page, heard: string): Promise<{ readonly calls: () => Promise<SonioxCall[]> }> {
  // The backstop: a socket to Soniox that got past the in-page fake is answered here and never reaches the network.
  await page.routeWebSocket(/soniox\.com/, (socket) => socket.close({ code: 1008, reason: "no real Soniox in e2e" }));
  await page.addInitScript((words: string) => {
    // First, so nothing below can leave a soniox.com address on the real network. No class private fields: the
    // transpiled helpers they need do not exist in the page.
    const calls: { url: string; protocols: string[]; start: unknown }[] = [];
    Reflect.set(window, "__sonioxCalls", calls);
    const fakeSoniox = (url: string, protocols: string[]): EventTarget => {
      const call: { url: string; protocols: string[]; start: unknown } = { url, protocols, start: null };
      calls.push(call);
      const socket = new EventTarget();
      const say = (value: unknown) =>
        socket.dispatchEvent(Object.assign(new Event("message"), { data: JSON.stringify(value) }));
      const close = () => socket.dispatchEvent(new Event("close"));
      const send = (data: unknown) => {
        if (data === "") {
          say({ tokens: [], finished: true });
          close();
          return;
        }
        if (typeof data !== "string" || call.start !== null) return;
        call.start = JSON.parse(data);
        setTimeout(() =>
          say({
            tokens: [
              { text: words, is_final: true },
              { text: "<end>", is_final: true },
            ],
          }),
        );
      };
      setTimeout(() => socket.dispatchEvent(new Event("open")));
      return Object.assign(socket, { send, close });
    };
    Reflect.set(
      window,
      "WebSocket",
      new Proxy(window.WebSocket, {
        construct: (target, args: [string, string[]?]) =>
          String(args[0]).includes("soniox.com")
            ? fakeSoniox(String(args[0]), [...(args[1] ?? [])])
            : Reflect.construct(target, args),
      }),
    );
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext();
      const tone = context.createOscillator();
      const out = context.createMediaStreamDestination();
      tone.connect(out);
      tone.start();
      return out.stream;
    };

    const replica = {
      on: null,
      get: async () => JSON.parse(localStorage.getItem("__e2eVaultDoc") ?? '{"value":null,"version":0}'),
      set: async (value: unknown, version: number) => {
        localStorage.setItem("__e2eVaultDoc", JSON.stringify({ value, version: version + 1 }));
        return { version: version + 1 };
      },
    };
    // The member's Ed25519 key is kept in localStorage, so a reload is the same member.
    Reflect.set(window, "__dorifaceVaultScope", async () => {
      const held = localStorage.getItem("__e2eSigner");
      let pair: { priv: string; pub: string };
      if (held === null) {
        const keys = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
        pair = {
          priv: btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey("pkcs8", keys.privateKey)))),
          pub: btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey))))
            .replaceAll("+", "-")
            .replaceAll("/", "_")
            .replace(/=+$/, ""),
        };
        localStorage.setItem("__e2eSigner", JSON.stringify(pair));
      } else pair = JSON.parse(held);
      const pkcs8 = new Uint8Array(Array.from(atob(pair.priv), (char) => char.charCodeAt(0)));
      const key = await crypto.subtle.importKey("pkcs8", pkcs8, "Ed25519", false, ["sign"]);
      const self = {
        signPub: pair.pub,
        sign: async (message: Uint8Array) =>
          new Uint8Array(await crypto.subtle.sign("Ed25519", key, new Uint8Array(message))),
      };
      return {
        member: { mesh: "e2e-mesh", members: new Set([self.signPub]), removed: new Set(), self },
        replicas: async () => [replica],
      };
    });
  }, heard);
  return {
    calls: () => page.evaluate(() => JSON.parse(JSON.stringify(Reflect.get(window, "__sonioxCalls")))),
  };
}
