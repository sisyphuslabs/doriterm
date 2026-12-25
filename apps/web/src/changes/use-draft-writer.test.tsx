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

test("a draft saved earlier that shows late never takes back what was typed since", async () => {
  const env = mountQuietBusyEnv();
  const box = createRef<{ readonly text: string; readonly type: (text: string) => void }>();
  function Box({ saved }: { readonly saved: string }) {
    const [text, type] = useDraftMessage(saved, () => undefined);
    useImperativeHandle(box, () => ({ text, type }), [text, type]);
    return null;
  }
  try {
    await env.render(<Box saved="" />);
    await act(async () => box.current?.type("Fix"));
    await act(async () => box.current?.type("Fix the"));
    await env.render(<Box saved="Fix" />);
    expect(box.current?.text).toBe("Fix the");
    await env.render(<Box saved="Fix the" />);
    // Caught up: a draft written on another device shows again.
    await env.render(<Box saved="Fix the build" />);
    expect(box.current?.text).toBe("Fix the build");
  } finally {
    await env.unmount();
    await env.cleanup();
  }
});
