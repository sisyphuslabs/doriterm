import { describe, expect, test } from "bun:test";
import type { TerminalHandle } from "@wterm/react";
import { askingForKeyboard, dispatchPaste, portOf, takeAfterPaste } from "./terminal-port.ts";

/** A terminal whose field still holds a composing syllable, recording what reaches the program in order. */
function composing(syllable: string) {
  const order: string[] = [];
  let preedit = syllable;
  const instance = {
    takeComposition: () => {
      const taken = preedit;
      preedit = "";
      return taken;
    },
  };
  const handle = { current: { instance } as unknown as TerminalHandle };
  const send = (data: unknown): void => void order.push(`send:${String(data)}`);
  const pasteFiles = (files: readonly File[]): void =>
    void order.push(`files:${files.map((file) => file.name).join(",")}`);
  return { port: portOf(handle, send, pasteFiles, false), order };
}

/** A terminal whose renderer field records the input mode it carried as it was let go. */
function withField(focused: boolean) {
  const order: string[] = [];
  const field = {
    inputMode: "",
    ownerDocument: { activeElement: null as unknown },
    blur: (): void => void order.push(`blur:${field.inputMode}`),
  };
  if (focused) field.ownerDocument.activeElement = field;
  const handle = {
    current: { instance: { element: { querySelector: () => field } } } as unknown as TerminalHandle,
  };
  return { handle, field, order };
}

/** The port over a field, with nothing to send to: what it does to the field is all that is read. */
const portOver = (handle: Parameters<typeof portOf>[0], softKeyboard: boolean) =>
  portOf(
    handle,
    () => undefined,
    () => undefined,
    softKeyboard,
  );

describe("the soft keyboard a focus may raise (#1375)", () => {
  test("on a surface that has one, the field is set to ask for the keyboard", () => {
    const { handle, field, order } = withField(false);
    askingForKeyboard(handle, true);
    expect(field.inputMode).toBe("text");
    expect(order).toEqual([]);
  });

  test("a field that already has the focus is let go first: a browser raises no keyboard for a focus it has", () => {
    const { handle, field, order } = withField(true);
    askingForKeyboard(handle, true);
    expect(order).toEqual(["blur:"]);
    expect(field.inputMode).toBe("text");
  });

  test("a surface with no soft keyboard to raise, and a terminal whose field is not there yet, are left alone", () => {
    const { handle, field, order } = withField(true);
    askingForKeyboard(handle, false);
    expect(field.inputMode).toBe("");
    expect(order).toEqual([]);
    expect(() => askingForKeyboard({ current: null }, true)).not.toThrow();
  });
});

describe("letting the field go ahead of a press that asks for the keyboard (#1940)", () => {
  test("a focused field is let go, in the mode it has: the press's own focus is then a fresh one", () => {
    const { handle, field, order } = withField(true);
    field.inputMode = "none";
    portOver(handle, true).letGo();
    expect(order).toEqual(["blur:none"]);
    expect(field.inputMode).toBe("none");
  });

  test("a field without the focus, and a surface with no soft keyboard, are left alone", () => {
    const unfocused = withField(false);
    portOver(unfocused.handle, true).letGo();
    expect(unfocused.order).toEqual([]);
    const mouse = withField(true);
    portOver(mouse.handle, false).letGo();
    expect(mouse.order).toEqual([]);
  });
});

describe("the terminal port", () => {
  test("pasting files sends a composing syllable first, so the syllable lands before the pasted path (#827)", () => {
    const { port, order } = composing("한");
    port.pasteFiles([new File([], "shot.png")]);
    expect(order).toEqual(["send:한", "files:shot.png"]);
  });

  test("with nothing composing, pasting files sends only the files", () => {
    const { port, order } = composing("");
    port.pasteFiles([new File([], "shot.png")]);
    expect(order).toEqual(["files:shot.png"]);
  });
});

describe("what waits on a paste (#2773)", () => {
  test("a paste nobody holds has reached the program as its dispatch ends, so what waits on it runs then", () => {
    const order: string[] = [];
    const target = new EventTarget();
    target.addEventListener("paste", () => void order.push("pasted"));
    dispatchPaste(target, new Event("paste"), () => void order.push("after"));
    expect(order).toEqual(["pasted", "after"]);
  });

  test("a listener that holds the paste takes what waits on it, to run once it lets the paste through", () => {
    const order: string[] = [];
    const target = new EventTarget();
    const held: ((() => void) | undefined)[] = [];
    target.addEventListener("paste", (event) => void held.push(takeAfterPaste(event)));
    dispatchPaste(target, new Event("paste"), () => void order.push("after"));
    expect(order).toEqual([]);
    expect(held).toHaveLength(1);
    held[0]?.();
    expect(order).toEqual(["after"]);
  });

  test("a paste with nothing waiting on it gives a holder nothing to run", () => {
    const target = new EventTarget();
    const taken: unknown[] = [];
    target.addEventListener("paste", (event) => void taken.push(takeAfterPaste(event)));
    dispatchPaste(target, new Event("paste"));
    expect(taken).toEqual([undefined]);
  });
});

test("staging a draft attachment leaves the terminal composition untouched", () => {
  const { port, order } = composing("한");
  port.pasteFiles([new File([], "notes.txt")], { staged: () => undefined, signal: new AbortController().signal });
  expect(order).toEqual(["files:notes.txt"]);
  port.commitComposition();
  expect(order.at(-1)).toBe("send:한");
});
