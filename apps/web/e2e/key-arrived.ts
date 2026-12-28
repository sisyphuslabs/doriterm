import { FrameKind, HEADER_BYTES, RPC_CHANNEL } from "@doriface/protocol";
import { expect } from "./fixtures.ts";
import type { HcSocket } from "./hc-socket.ts";

const isKey = (frame: Buffer): boolean => frame.readUInt32LE(0) !== RPC_CHANNEL && frame[4] === FrameKind.Data;

/**
 * Runs `type` and waits until the page knows that `text`, which it types, arrived: the page asks the core something
 * right behind its keys. Only a question sent after the last of them counts, since the one behind an earlier key can go
 * out in between. A line cut before that leaves the key in doubt, which terminal-reconnect-input.e2e.ts tests by itself.
 */
export async function keyArrived(link: HcSocket, text: string, type: () => Promise<void>): Promise<void> {
  const before = link.sentFrames().length;
  await type();
  await expect
    .poll(() => {
      const sent = link.sentFrames().slice(before);
      const typed = sent.filter(isKey).map((frame) => frame.subarray(HEADER_BYTES).toString());
      if (!typed.join("").endsWith(text)) return false;
      const asked = sent
        .slice(sent.findLastIndex(isKey))
        .map(String)
        .find((frame) => frame.includes('"server.status"'));
      const id = /"id":\d+/.exec(asked ?? "")?.[0];
      return (
        id !== undefined && link.received().some((frame) => frame.includes(`${id},`) && frame.includes('"result"'))
      );
    })
    .toBe(true);
}
