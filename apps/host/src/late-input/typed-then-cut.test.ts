import { expect, test } from "bun:test";
import { encodeFrame, FrameKind } from "@doriface/protocol";
import { bridge } from "../bridge.ts";
import { ByteQueue, type Link } from "../link.ts";
import { FakeCore } from "../testing/fake-core.ts";
import { HELLO } from "../testing/hc-session.ts";
import { withoutLateInput } from "./late-input.ts";

const encoder = new TextEncoder();
const turn = (): Promise<void> => new Promise((resolve) => void setImmediate(resolve));

// The client's link hands on one chunk at a time, the next one only once this one is taken, and drops the rest as it
// closes (ByteQueue): a letter that had to wait here would keep all behind it from the core (#5856).
test("what is typed right before the line is cut reaches the core, every letter of it", async () => {
  const typed = "for i in $(seq 1 400); do echo x; done\r";
  const core = new FakeCore();
  const closed = Promise.withResolvers<() => void>();
  const inbox = new ByteQueue({
    onError: (error) => {
      throw error;
    },
  });
  const client: Link = {
    send: () => Promise.resolve(),
    onData: (handler) => inbox.setHandler(handler),
    onClose: closed.resolve,
    close: () => inbox.clear(),
  };
  const over = bridge(
    client,
    withoutLateInput(core, () => {}),
  );
  inbox.push(HELLO);
  await turn();
  await core.reply(
    encoder.encode('{"jsonrpc":"2.0","id":0,"result":{"framed":true,"core":{"id":"00d1f2a3b4c5d6e7"}}}\n'),
  );
  for (const letter of typed) inbox.push(encodeFrame(3, FrameKind.Data, encoder.encode(letter)));
  // Only what is handed on without any time passing: a timer would still be running at the cut.
  await turn();
  (await closed.promise)();
  await over;
  const got = core.frames().map(({ payload }) => new TextDecoder().decode(payload));
  expect(got.join("")).toBe(typed);
});
