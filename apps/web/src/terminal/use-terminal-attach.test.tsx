import { HcConnection, type TerminalStream } from "@doriface/client";
import { FrameKind } from "@doriface/protocol";
import { ToastProvider } from "@doriface/ui";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { WTerm } from "@wterm/react";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { act, type RefObject } from "react";
import { createRoot } from "react-dom/client";
import { FakeCore } from "../../../../packages/client/src/testing/fake-core.ts";
import {
  ATTACH_REPLY,
  concatBytes,
  frame,
  HELLO_REPLY_LINE,
  withId,
} from "../../../../packages/client/src/testing/fixtures.ts";
import type { HeldEntry } from "./held-input.ts";
import { HostSize } from "./host-size.ts";
import type { KittyPngTranscoder } from "./kitty-png.ts";
import { OutputPacer } from "./output-pacer.ts";
import { useTerminalAttach } from "./use-terminal-attach.ts";

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const CHANNEL = 2;

/** One line to the core. Both lines of a test reach the same core, as a machine that is in two meshes has two. */
async function line() {
  const core = new FakeCore();
  const opening = HcConnection.open(core.client);
  await core.waitHello();
  core.push(`${HELLO_REPLY_LINE}\n`);
  const connection = await opening;
  return {
    connection,
    answer: async () => {
      const { id } = await core.waitRequest("terminal.attach");
      await act(async () => core.pushFrame(0, FrameKind.Data, withId(ATTACH_REPLY, Number(id))));
    },
    /** The core ends the stream with the program still running (it lost the viewer), in the bytes that answer the attach. */
    answerAndEnd: async () => {
      const { id } = await core.waitRequest("terminal.attach");
      const reply = frame(0, FrameKind.Data, withId(ATTACH_REPLY, Number(id)));
      await act(async () => core.push(concatBytes(reply, frame(CHANNEL, FrameKind.Close))));
    },
    core,
    output: (text: string) => act(async () => core.pushFrame(CHANNEL, FrameKind.Data, text)),
    left: () => core.frames.some((sent) => sent.channel === CHANNEL && sent.kind === FrameKind.Close),
  };
}

function view() {
  const written: string[] = [];
  const wt = {
    element: document.createElement("div"),
    cols: 100,
    rows: 30,
    autoResize: true,
    bridge: { usingAltScreen: () => true, getRows: () => 30 },
    write: () => undefined,
    resize: () => undefined,
    fit: () => undefined,
    setRenderingPaused: () => undefined,
    holdScrollAway: () => undefined,
  } as unknown as WTerm;
  const pacer = new OutputPacer((bytes) => written.push(new TextDecoder().decode(bytes)));
  const stream: RefObject<TerminalStream | null> = { current: null };
  const hostSize = new HostSize(false);
  const pending: { current: HeldEntry[] } = { current: [] };
  const isFocused = { current: false };
  const output = { reset: () => undefined } as unknown as KittyPngTranscoder;
  function View({ connection }: { readonly connection: HcConnection }) {
    useTerminalAttach({
      connection,
      address: "t1",
      pid: 4242,
      live: true,
      shown: true,
      wt,
      setWt: () => undefined,
      stream,
      pending,
      pacer,
      output,
      dsp: { read: () => undefined, reset: () => undefined },
      isFocused,
      focusWhenFree: () => undefined,
      onEnd: undefined,
      onEnded: undefined,
      holdPaint: (_hold, held) => held,
      hostSize,
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const show = (connection: HcConnection) =>
    act(async () =>
      root.render(
        <ToastProvider>
          <View connection={connection} />
        </ToastProvider>,
      ),
    );
  return {
    show,
    stream,
    type: (data: string) => pending.current.push({ data, person: true }),
    drawn: () => {
      pacer.writePending();
      return written.join("");
    },
    leave: () => act(async () => root.unmount()),
  };
}

test("a view given another open line leaves the first one and draws only the new one's output", async () => {
  const [first, second, pane] = [await line(), await line(), view()];
  try {
    await pane.show(first.connection);
    await first.answer();
    await first.output("one ");
    await pane.show(second.connection);
    expect(first.left()).toBe(true);
    await first.output("stale ");
    await second.answer();
    await first.output("stale ");
    await second.output("two");
    expect(pane.drawn()).toBe("one two");
  } finally {
    await pane.leave();
    first.connection.close();
    second.connection.close();
  }
});

test("an attach the first line answers after the second took over is closed, not shown", async () => {
  const [first, second, pane] = [await line(), await line(), view()];
  try {
    await pane.show(first.connection);
    await pane.show(second.connection);
    await second.answer();
    const shown = pane.stream.current;
    await first.answer();
    await first.output("stale ");
    await second.output("two");
    expect(first.left()).toBe(true);
    expect(second.left()).toBe(false);
    expect(pane.stream.current).toBe(shown);
    expect(pane.drawn()).toBe("two");
  } finally {
    await pane.leave();
    first.connection.close();
    second.connection.close();
  }
});

test("keys typed while a terminal opens wait for the next stream when the first one closes with its answer", async () => {
  const [only, pane] = [await line(), view()];
  try {
    await pane.show(only.connection);
    pane.type("ls\r");
    await only.answerAndEnd();
    const asked = await only.core.waitRequest("terminal.get");
    const { result } = JSON.parse(ATTACH_REPLY) as { result: { terminal: object } };
    const running = JSON.stringify({ id: asked.id, jsonrpc: "2.0", result: result.terminal });
    await act(async () => only.core.pushFrame(0, FrameKind.Data, running));
    const again = only.core.requests().filter(({ method }) => method === "terminal.attach");
    expect(again).toHaveLength(2);
    await act(async () => only.core.pushFrame(0, FrameKind.Data, withId(ATTACH_REPLY, Number(again[1]?.id))));
    const typed = only.core.frames.filter((sent) => sent.channel === CHANNEL && sent.kind === FrameKind.Data);
    expect(typed.map((sent) => new TextDecoder().decode(sent.payload))).toEqual(["ls\r"]);
  } finally {
    await pane.leave();
    only.connection.close();
  }
});
