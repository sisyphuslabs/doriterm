import { generateX25519, rawStaticKey, secureLink } from "@doriface/crypto";
import {
  encodeInputMark,
  FrameKind,
  HOST_CLOCK_DOC,
  type HostClock,
  type InputMark,
  RPC_CHANNEL,
} from "@doriface/protocol";
import { connectRelayClient } from "@doriface/relay-client";
import { ByteReader } from "../../../apps/host/src/testing/byte-reader.ts";
import { HELLO } from "../../../apps/host/src/testing/hc-session.ts";
import { input, parseFrame, rpc } from "./hc-frames.ts";
import { seedDevices } from "./mesh/devices.ts";
import { HYBRID } from "./mesh/dial.ts";
import { identityOf } from "./mesh/identity.ts";
import type { Mesh } from "./mesh/mesh.ts";
import type { Tap } from "./mesh/tap.ts";

const decoder = new TextDecoder();
const KEY = { paste: false, breaks: false, behindPaste: false, behindUpload: false };
export const PASTE = { ...KEY, paste: true };

/** A page that marks what is typed in it, on a line that can be paused between it and its first computer. */
export async function openMarkedPage(mesh: Mesh) {
  const relay = mesh.relay;
  if (relay === undefined) throw new Error("this scenario needs the local relay");
  const first = mesh.host("a");
  const key = generateX25519();
  seedDevices(first, [{ key: key.publicKey, name: "page" }]);
  const own: Tap = relay.tapFor();
  const session = await secureLink(await connectRelayClient({ relayUrl: own.url, hostId: first.hostId }), {
    role: "initiator",
    hostId: first.hostId,
    staticKey: rawStaticKey(key),
    remoteStatic: identityOf(first).noise.publicKey,
    suite: HYBRID,
  });
  const reader = new ByteReader();
  session.onData((bytes) => reader.push(bytes));
  session.onClose(() => reader.end());
  void session.send(HELLO);
  await reader.line();

  const waiting = new Map<number, (message: { readonly result: unknown; readonly error?: unknown }) => void>();
  const ends = new Map<number, PromiseWithResolvers<string>>();
  /** The end of a terminal's stream, as the page is told it. */
  const end = (channel: number): PromiseWithResolvers<string> => {
    const known = ends.get(channel) ?? Promise.withResolvers<string>();
    ends.set(channel, known);
    return known;
  };
  const pump = async (): Promise<void> => {
    const { channel, kind, payload } = parseFrame(await reader.frame());
    if (channel === RPC_CHANNEL) {
      const message = JSON.parse(decoder.decode(payload));
      waiting.get(message.id)?.(message);
    } else if (kind === FrameKind.Close) {
      end(channel).resolve(decoder.decode(payload));
    }
    return pump();
  };
  const pumped = pump().catch((ended: unknown) => ended);
  let calls = 0;
  const call = async (method: string, params: Readonly<Record<string, unknown>>) => {
    calls += 1;
    const { promise, resolve } = Promise.withResolvers<{ readonly result: unknown; readonly error?: unknown }>();
    waiting.set(calls, resolve);
    void session.send(rpc(calls, method, params));
    const { result, error } = await promise;
    if (error !== undefined) throw new Error(`${method}: ${JSON.stringify(error)}`);
    return JSON.parse(JSON.stringify(result));
  };

  return {
    own,
    call,
    ended: (channel: number): Promise<string> => end(channel).promise,
    /** Input as a page from before the marks sends it. */
    unmarked: (channel: number, text: string): void => void session.send(input(channel, text)),
    /** A shell on this machine (this page's first one without `on`), and what types into it. The clock is read once `beforeTheClock` is done. */
    async shell(on?: string, beforeTheClock: () => Promise<void> = () => Promise.resolve()) {
      const at = on === undefined ? {} : { on };
      const { address } = await call("terminal.run", { ...at, argv: ["sh"], cols: 80, rows: 24 });
      await beforeTheClock();
      const readClock = async (tries: number): Promise<{ clock: HostClock; asked: number; clockWithin: number }> => {
        const asked = performance.now();
        const clock: HostClock = (await call("doc.get", { ...at, name: HOST_CLOCK_DOC })).value;
        const read = { clock, asked, clockWithin: performance.now() - asked };
        if (tries === 1) return read;
        const next = await readClock(tries - 1);
        return next.clockWithin < read.clockWithin ? next : read;
      };
      // The quickest answer says best what the host's clock showed: on a crowded machine one can take a second.
      const { clock, asked, clockWithin } = await readClock(5);
      const ahead = clock.now - asked;
      const attach = async (): Promise<number> =>
        (await call("terminal.attach", { terminal: address, cols: 80, rows: 24 })).channel;
      let n = 0;
      const send = (channel: number, text: string, mark: Partial<InputMark> = {}): void => {
        const sent = { ...KEY, ...mark, core: clock.core, n, at: performance.now() + ahead };
        n += 1;
        void session.send(Buffer.concat([encodeInputMark(channel, sent), input(channel, text)]));
      };
      return {
        clock,
        /** The host read its clock somewhere in this time, so a mark may make its input look younger by up to it. */
        clockWithin,
        attach,
        send,
        type: (channel: number, text: string) => [...text].map((char) => send(channel, char)),
      };
    },
    async close(): Promise<void> {
      session.close();
      await pumped;
      own.stop();
    },
  };
}
