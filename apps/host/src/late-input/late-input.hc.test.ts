import { afterAll, beforeAll, expect, test } from "bun:test";
import { encodeFrame, encodeInputMark, FrameKind, RPC_CHANNEL } from "@doriface/protocol";
import { createHcSession, HELLO, type HcSession, rpcFrame } from "../testing/hc-session.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
let session: HcSession;
beforeAll(() => {
  session = createHcSession("marked-input");
});
afterAll(() => session.dispose());

test("behind a host that does not know them, the core ignores the marks of a new page and types its input", async () => {
  const line = session.connect();
  await line.write(HELLO);
  await line.reader.line();
  const next = async (): Promise<{ readonly channel: number; readonly kind: number; readonly text: string }> => {
    const frame = await line.reader.frame();
    const channel = new DataView(frame.buffer, frame.byteOffset).getUint32(0, true);
    return { channel, kind: frame[4] ?? 0, text: decoder.decode(frame.subarray(9)) };
  };
  const answer = async (id: number): Promise<{ readonly address: string; readonly channel: number }> => {
    const frame = await next();
    const message = frame.channel === RPC_CHANNEL ? JSON.parse(frame.text) : undefined;
    return message?.id === id ? message.result : answer(id);
  };
  await line.write(
    rpcFrame(1, "terminal.run", { argv: ["sh", "-c", "read said; echo got-$said; exit"], cols: 80, rows: 24 }),
  );
  const { address } = await answer(1);
  await line.write(rpcFrame(2, "terminal.attach", { terminal: address, cols: 80, rows: 24 }));
  const { channel } = await answer(2);
  const mark = {
    core: "00d1f2a3b4c5d6e7",
    at: 0,
    paste: false,
    breaks: false,
    behindPaste: false,
    behindUpload: false,
  };
  const typed = [..."late\r"].flatMap((key, n) => [
    encodeInputMark(channel, { ...mark, n }),
    encodeFrame(channel, FrameKind.Data, encoder.encode(key)),
  ]);
  await line.write(Buffer.concat(typed));
  const until = async (shown: string, seen = ""): Promise<void> => {
    if (seen.includes(shown)) return;
    const frame = await next();
    const here = frame.channel === channel;
    if (here) expect(frame.kind).not.toBe(FrameKind.Close);
    return until(shown, here && frame.kind === FrameKind.Data ? seen + frame.text : seen);
  };
  await until("got-late");
  line.end();
  await line.exited;
});
