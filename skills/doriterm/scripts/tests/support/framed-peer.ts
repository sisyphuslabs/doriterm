import { createServer, type Socket } from "node:net";
import { join } from "node:path";
import { onCleanUp, socketDir } from "./scratch.ts";

/** One frame of hc's framed mode: [channel u32 LE][kind u8][len u32 LE][payload]. */
export const frame = (channel: number, kind: number, payload: Uint8Array): Uint8Array => {
  const head = Buffer.alloc(9);
  head.writeUInt32LE(channel, 0);
  head.writeUInt8(kind, 4);
  head.writeUInt32LE(payload.length, 5);
  return Buffer.concat([head, payload]);
};

export const credit = (bytes: number): Uint8Array => {
  const payload = Buffer.alloc(4);
  payload.writeUInt32LE(bytes);
  return frame(3, 1, payload);
};

/** The answer that opens stream channel 3. */
export const opened = frame(0, 0, Buffer.from(JSON.stringify({ id: 1, result: { channel: 3 } })));

type OnFrame = (socket: Socket, kind: number, payload: Buffer) => void;

/**
 * A framed peer that keeps its side open after the caller half-closes. `onCall` runs when the call
 * arrives, `onFrame` for each frame of the stream, `onEnd` when the caller sent its last byte.
 */
export const framedPeer = async (on: {
  readonly onCall: (socket: Socket) => void;
  readonly onFrame?: OnFrame;
  readonly onEnd?: (socket: Socket) => void;
}): Promise<string> => {
  const path = join(socketDir(), "hc.sock");
  const server = createServer({ allowHalfOpen: true }, (socket) => {
    let buffered = Buffer.alloc(0);
    let framed = false;
    socket.on("data", (chunk: Buffer) => {
      buffered = Buffer.concat([buffered, chunk]);
      if (!framed) {
        framed = true;
        buffered = buffered.subarray(buffered.indexOf(10) + 1);
        socket.write(`${JSON.stringify({ id: 0, result: { framed: true } })}\n`);
      }
      while (buffered.length >= 9 && buffered.length >= 9 + buffered.readUInt32LE(5)) {
        const end = 9 + buffered.readUInt32LE(5);
        const [channel, kind, payload] = [
          buffered.readUInt32LE(0),
          buffered.readUInt8(4),
          buffered.subarray(9, end),
        ];
        buffered = buffered.subarray(end);
        if (channel === 0) on.onCall(socket);
        else on.onFrame?.(socket, kind, payload);
      }
    });
    socket.on("end", () => (on.onEnd ?? ((each: Socket) => each.end()))(socket));
  });
  onCleanUp(() => server.close());
  await new Promise<void>((ready) => server.listen(path, ready));
  return path;
};
