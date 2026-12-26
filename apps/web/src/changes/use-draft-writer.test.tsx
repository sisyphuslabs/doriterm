import { expect, test } from "bun:test";
import { act, createRef, startTransition, Suspense, use, useImperativeHandle, useState } from "react";
import { mountQuietBusyEnv } from "../terminal/quiet-busy-dom.test-support.ts";
import { useDraftMessage, useDraftWriter } from "./use-draft-writer.ts";

test("a draft uses the visible inspector during a suspended switch and stops on unmount", async () => {
  const env = mountQuietBusyEnv();
  const ready = Promise.withResolvers<void>();
  const writes: string[] = [];
  const editor = createRef<{ readonly type: (text: string) => void; readonly switch: () => void }>();

  function Editor() {
    const [next, setNext] = useState(false);
    const type = useDraftWriter(async ({ draft }) => writes.push((next ? "B" : "A") + draft));
    useImperativeHandle(editor, () => ({ type, switch: () => setNext(true) }), [type]);
    if (next) use(ready.promise);
    return null;
  }

  try {
    await env.render(
      <Suspense fallback={null}>
        <Editor />
      </Suspense>,
    );
    editor.current?.type("first");
    editor.current?.type("edit");
    await act(() => startTransition(() => editor.current?.switch()));
    await env.advanceTime(400);
    expect(writes).toEqual(["Aedit"]);
    await act(async () => ready.resolve());
    editor.current?.type("other");
    await env.advanceTime(400);
    expect(writes).toEqual(["Aedit", "Bother"]);
    editor.current?.type("pending");
    await env.unmount();
    await env.advanceTime(400);
    expect(writes).toEqual(["Aedit", "Bother"]);
  } finally {
    await env.cleanup();
  }
});

/** The message box over a saved draft, with every write held until the test ends it. */
function heldBox() {
  const box = createRef<{ readonly text: string; readonly type: (text: string) => void }>();
  const writes: ((written: boolean) => void)[] = [];
  const save = (): Promise<boolean> => new Promise((end) => writes.push(end));
  function Box({ saved }: { readonly saved: string }) {
    const [text, type] = useDraftMessage(saved, save);
    useImperativeHandle(box, () => ({ text, type }), [text, type]);
    return null;
  }
  return {
    Box,
    text: () => box.current?.text,
    type: (text: string) => act(async () => box.current?.type(text)),
    end: (at: number, written = true) => act(async () => writes[at]?.(written)),
  };
}

test("a draft saved earlier that shows late never takes back what was typed since", async () => {
  const env = mountQuietBusyEnv();
  const { Box, text, type, end } = heldBox();
  try {
    await env.render(<Box saved="" />);
    await type("Fix");
    await type("Fix the");
    await end(0);
    await env.render(<Box saved="Fix" />);
    expect(text()).toBe("Fix the");
    await end(1);
    await env.render(<Box saved="Fix the" />);
    // Caught up: a draft written on another device shows again.
    await env.render(<Box saved="Fix the build" />);
    expect(text()).toBe("Fix the build");
  } finally {
    await env.unmount();
    await env.cleanup();
  }
});

test("typed back to the saved draft, it stays when the write between shows late (#5120)", async () => {
  const env = mountQuietBusyEnv();
  const { Box, text, type, end } = heldBox();
  try {
    await env.render(<Box saved="Fix" />);
    await type("Fix the");
    await type("Fix");
    await end(0);
    await env.render(<Box saved="Fix the" />);
    expect(text()).toBe("Fix");
    await end(1);
    expect(text()).toBe("Fix");
    await env.render(<Box saved="Fix" />);
    await env.render(<Box saved="From a phone" />);
    expect(text()).toBe("From a phone");
  } finally {
    await env.unmount();
    await env.cleanup();
  }
});

test("a draft that could not be saved stays in the box (#5120)", async () => {
  const env = mountQuietBusyEnv();
  const { Box, text, type, end } = heldBox();
  try {
    await env.render(<Box saved="" />);
    await type("Fix");
    await end(0, false);
    await env.render(<Box saved="From a phone" />);
    expect(text()).toBe("Fix");
  } finally {
    await env.unmount();
    await env.cleanup();
  }
});
