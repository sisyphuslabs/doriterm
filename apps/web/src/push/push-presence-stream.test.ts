import { afterEach, expect, jest, mock, spyOn, test } from "bun:test";
import type { ByteLink } from "@doriface/client";
import { deviceStore, memoryStore } from "../storage/idb.ts";
import { PushChannel } from "./push-channel.ts";
import { savePushRoute } from "./push-route.ts";
import { PushStreamClient } from "./push-stream-client.ts";

afterEach(() => {
  mock.restore();
  jest.useRealTimers();
});

/** The host's end of one stream: the panes it was told, and whether the app closed it. */
interface HostEnd {
  readonly told: (string | null)[];
  closed: boolean;
  drop(): void;
}

/** A channel whose streams open when `open` is called, or at once unless `held`. */
async function presence(held = false) {
  const store = memoryStore();
  spyOn(deviceStore, "get").mockImplementation(store.get);
  spyOn(deviceStore, "put").mockImplementation(store.put);
  await savePushRoute({ mode: "loopback", pushUrl: "ws://h.invalid/v1/push", token: "a" });
  const streams: HostEnd[] = [];
  const gate = Promise.withResolvers<void>();
  if (!held) gate.resolve();
  const channel = new PushChannel(async () => {
    await gate.promise;
    let ended: ((error: Error | undefined) => void) | undefined;
    const end: HostEnd = { told: [], closed: false, drop: () => ended?.(new Error("the host closed the stream")) };
    const link: ByteLink = {
      send: (bytes) => void end.told.push(JSON.parse(new TextDecoder().decode(bytes)).terminal),
      onData: () => () => undefined,
      onClose: (listener) => {
        ended = listener;
        return () => undefined;
      },
      close: () => void (end.closed = true),
    };
    streams.push(end);
    return new PushStreamClient(link);
  });
  return { channel, streams, open: gate.resolve };
}

/** Lets everything that waits on no timer run. */
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

test("the pane in view is told again on a new stream once the connection is back", async () => {
  const { channel, streams } = await presence();
  channel.focus("t3");
  await settle();
  channel.reset();
  await settle();
  expect(streams).toHaveLength(1);
  channel.present();
  await settle();
  expect(streams.map(({ told, closed }) => ({ told, closed }))).toEqual([
    { told: ["t3"], closed: true },
    { told: ["t3"], closed: false },
  ]);
});

test("a stream the host closed is opened again while the pane stays in view", async () => {
  const { channel, streams } = await presence();
  channel.focus("t3");
  await settle();
  jest.useFakeTimers();
  streams[0]?.drop();
  await Promise.resolve();
  jest.advanceTimersByTime(5_000);
  jest.useRealTimers();
  await settle();
  expect(streams.map(({ told }) => told)).toEqual([["t3"], ["t3"]]);
});

test("a stream that opens after the pane left view is closed", async () => {
  const { channel, streams, open } = await presence(true);
  channel.focus("t3");
  await settle();
  channel.focus(null);
  open();
  await settle();
  expect(streams.map(({ told, closed }) => ({ told, closed }))).toEqual([{ told: [], closed: true }]);
});
