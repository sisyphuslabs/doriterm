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
/** A core that notes what it had been sent when its line closed. */
class ClosingCore extends FakeCore {
  readonly #had = Promise.withResolvers<string>();
  readonly hadAtClose = this.#had.promise;

  override close(): void {
    super.close();
    this.#had.resolve(
      this.frames()
        .map(({ payload }) => new TextDecoder().decode(payload))
        .join(""),
    );
  }
}

test("what is typed right before the line is cut reaches the core before its line closes, every letter of it", async () => {
  const typed = "cd /tmp\rfor i in $(seq 1 400); do echo x; done\r";
  const core = new ClosingCore();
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
  void bridge(
    client,
    withoutLateInput(core, () => {}),
  );
  inbox.push(HELLO);
  await turn();
  await core.reply(
    encoder.encode('{"jsonrpc":"2.0","id":0,"result":{"framed":true,"core":{"id":"00d1f2a3b4c5d6e7"}}}\n'),
  );
  for (const letter of typed) inbox.push(encodeFrame(3, FrameKind.Data, encoder.encode(letter)));
  // No time passes before the cut: letters still wait for others to go out with them.
  await turn();
  (await closed.promise)();
  expect(await core.hadAtClose).toBe(typed);
});
