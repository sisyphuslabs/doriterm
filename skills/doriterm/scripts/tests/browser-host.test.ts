import { expect, test } from "bun:test";
import type { Socket } from "node:net";
import { browserHostApi } from "../src/browser-host.ts";
import { DoritermError } from "../src/errors.ts";
import type { HcEvent } from "../src/events.ts";
import type { Raw } from "../src/json.ts";
import type { Rpc } from "../src/rpc.ts";
import { frame, framedPeer } from "./support/framed-peer.ts";
import { scriptedEvents } from "./support/scripted-events.ts";
import { LONGEST, THIRTY_DAYS_MS, timerDelays } from "./support/timer-delays.ts";

const PANE = "box/tb1/p2";

const focus = (focused: boolean): HcEvent => ({
  kind: "event",
  value: { type: "browser", data: { id: PANE, event: "focus", focused } },
});

const answer = (socket: Socket, focused: boolean): void =>
  void socket.write(
    frame(0, 0, Buffer.from(JSON.stringify({ id: 1, result: { channel: 3, focused } }))),
  );

const HELD = { "local/tb1/p2": { kind: "agent", terminal: "t4" } };

const rig = async (
  onCall: (socket: Socket) => void,
  onSubscribed?: () => void,
  holds: Raw = HELD,
) => {
  const unix = await framedPeer({ onCall });
  const events = scriptedEvents(onSubscribed);
  const rpc: Rpc = async (method) => (method === "doc.get" ? { version: 1, value: { holds } } : {});
  const open = (caller: string | undefined) =>
    browserHostApi({ rpc, socket: () => unix, caller, events: events.events });
  return { events, open, browser: open("t4") };
};

const codeOf = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => "resolved",
    (error: unknown) => (error instanceof DoritermError ? [error.kind, error.code] : error),
  );

test("another agent holding the pane refuses the stream before it opens", async () => {
  const { open } = await rig(() => {
    throw new Error("the browser was asked");
  });

  expect(await codeOf(open("t9").stream(PANE, { onData: () => {} }))).toEqual([
    "wrong_state",
    "held",
  ]);
});

test("a pane a person keeps focused is held, and nothing stays subscribed", async () => {
  const { browser, events } = await rig((socket) => answer(socket, true));

  const refused = await codeOf(browser.stream(PANE, { onData: () => {}, focusWaitMs: 50 }));

  expect(refused).toEqual(["wrong_state", "held"]);
  expect(events.live()).toBe(0);
});

test("a script outside a terminal waits for the person too", async () => {
  const { open } = await rig((socket) => answer(socket, true), undefined, {});

  const refused = await codeOf(open(undefined).stream(PANE, { onData: () => {}, focusWaitMs: 50 }));

  expect(refused).toEqual(["wrong_state", "held"]);
});

test("the core hears the subscription before the connect, and the stream ends it", async () => {
  const order: string[] = [];
  const { browser, events } = await rig(
    (socket) => {
      order.push("connect");
      answer(socket, false);
    },
    () => order.push("subscribe"),
  );

  const stream = await browser.stream(PANE, { onData: () => {} });

  expect(order).toEqual(["subscribe", "connect"]);
  expect(events.live()).toBe(0);
  stream.close();
});

test("an agent goes on once the person leaves, though they had come back before", async () => {
  const { browser, events } = await rig((socket) => {
    answer(socket, true);
    for (const focused of [false, true, false]) events.push(focus(focused));
  });

  const stream = await browser.stream(PANE, { onData: () => {}, focusWaitMs: 60_000 });

  expect(stream.result["channel"]).toBe(3);
  stream.close();
});

test("a focusWaitMs longer than a timer can hold is not over at once", async () => {
  const { browser, events } = await rig((socket) => {
    answer(socket, true);
    events.push(focus(false));
  });

  const delays = await timerDelays(async () => {
    const options = { onData: () => {}, focusWaitMs: THIRTY_DAYS_MS };
    (await browser.stream(PANE, options)).close();
  });

  expect(Math.max(...delays)).toBe(LONGEST);
});

test("a person who left and came back during the connect keeps the pane", async () => {
  const { browser, events } = await rig((socket) => {
    events.push(focus(false));
    events.push(focus(true));
    answer(socket, true);
  });

  const refused = await codeOf(browser.stream(PANE, { onData: () => {}, focusWaitMs: 50 }));

  expect(refused).toEqual(["wrong_state", "held"]);
});

test("a browser that ends during the wait ends it, whoever has the focus", async () => {
  const { browser } = await rig((socket) => {
    answer(socket, true);
    socket.end();
  });

  const lost = await codeOf(browser.stream(PANE, { onData: () => {}, focusWaitMs: 60_000 }));

  expect(lost).toEqual(["unreachable", "hc_stream_lost"]);
});

test("a bad address rejects; no call throws past its promise", async () => {
  const { browser } = await rig(() => {});

  const codes = await Promise.all(
    [browser.host, browser.share, browser.close].map((call) => codeOf(call("p2"))),
  );

  expect(codes).toEqual(Array.from({ length: 3 }, () => ["usage", "bad_address"]));
});
