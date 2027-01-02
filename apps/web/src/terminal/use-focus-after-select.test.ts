import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { WTerm } from "@wterm/react";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { heldSelection, holdSelection, releaseSelection } from "./held-selection.ts";
import { keepPressSelection, useFocusAfterSelect } from "./use-focus-after-select.ts";

const terminal = (): Element => ({ id: "terminal" }) as unknown as Element;

/** The document selection after `wt.focus()`: the input has the keyboard, and the selection holds no range. */
function documentSelection() {
  const calls: string[] = [];
  const selection = {
    removeAllRanges: () => void calls.push("removeAllRanges"),
    addRange: () => void calls.push("addRange"),
  } as unknown as Selection;
  return { calls, selection };
}

const dragged = { collapsed: false, toString: () => "계속진행" } as unknown as Range;
const clicked = { collapsed: true, toString: () => "" } as unknown as Range;

describe("a press that selected terminal text holds it without the document's selection (#592)", () => {
  test("the dragged range is held by the terminal, not put back into the document", () => {
    const element = terminal();
    const { calls, selection } = documentSelection();
    keepPressSelection(selection, element, dragged);
    expect(calls).toEqual(["removeAllRanges"]);
    expect(heldSelection(element)?.text).toBe("계속진행");
  });

  test("a press that selected nothing holds nothing", () => {
    const element = terminal();
    const { calls, selection } = documentSelection();
    keepPressSelection(selection, element, null);
    expect(heldSelection(element)).toBeNull();
    expect(calls).toEqual([]);
  });

  test("a click's collapsed range holds nothing and leaves the input's caret alone", () => {
    const element = terminal();
    const { calls, selection } = documentSelection();
    keepPressSelection(selection, element, clicked);
    expect(heldSelection(element)).toBeNull();
    expect(calls).toEqual([]);
  });

  test("a later press lets go of what an earlier one held", () => {
    const element = terminal();
    keepPressSelection(documentSelection().selection, element, dragged);
    keepPressSelection(documentSelection().selection, element, null);
    expect(heldSelection(element)).toBeNull();
  });
});

async function mountTerminal(text: string) {
  const host = document.createElement("div");
  const termEl = document.createElement("div");
  const termInput = document.createElement("textarea");
  termEl.append(termInput);
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  const dialogInput = document.createElement("input");
  dialog.append(dialogInput);
  host.append(termEl, dialog);
  document.body.append(host);

  const wt = { element: termEl, focus: () => termInput.focus() } as unknown as WTerm;
  function Harness() {
    useFocusAfterSelect(wt, false);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Harness)));
  holdSelection(termEl, { collapsed: false, toString: () => text } as unknown as Range);

  return {
    termEl,
    termInput,
    dialogInput,
    cleanup: async () => {
      releaseSelection(termEl);
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

describe("useFocusAfterSelect copy handling", () => {
  beforeAll(() => {
    GlobalRegistrator.register();
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  });

  afterAll(async () => {
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
    await GlobalRegistrator.unregister();
  });

  test("Korean IME Cmd/Ctrl+C copies via physical code KeyC instead of dropping selection or sending SIGINT", async () => {
    const { termEl, termInput, cleanup } = await mountTerminal("selected text");
    const written: string[] = [];
    const realClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (value: string) => void written.push(value) },
    });
    try {
      termInput.focus();
      for (const key of ["ㅊ", "Process"]) {
        const event = new KeyboardEvent("keydown", {
          key,
          code: "KeyC",
          metaKey: true,
          bubbles: true,
          cancelable: true,
        });
        let reachedTerminal = false;
        const onBubble = (): void => {
          reachedTerminal = true;
        };
        termInput.addEventListener("keydown", onBubble);
        termInput.dispatchEvent(event);
        termInput.removeEventListener("keydown", onBubble);
        expect(event.defaultPrevented).toBe(true);
        expect(reachedTerminal).toBe(false);
        expect(heldSelection(termEl)?.text).toBe("selected text");
      }
      expect(written).toEqual(["selected text", "selected text"]);

      // Synthetic event with empty code still matches logical key "c".
      const synthetic = new KeyboardEvent("keydown", {
        key: "c",
        code: "",
        metaKey: true,
        bubbles: true,
        cancelable: true,
      });
      termInput.dispatchEvent(synthetic);
      expect(synthetic.defaultPrevented).toBe(true);
      expect(written).toEqual(["selected text", "selected text", "selected text"]);
    } finally {
      if (realClipboard !== undefined) Object.defineProperty(navigator, "clipboard", realClipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
      await cleanup();
    }
  });

  test("Dvorak Cmd+C copies via logical key while Dvorak Cmd+J on physical KeyC does not copy", async () => {
    const { termEl, termInput, cleanup } = await mountTerminal("dvorak text");
    const written: string[] = [];
    const realClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (value: string) => void written.push(value) },
    });
    try {
      termInput.focus();

      // Dvorak Cmd+C reports logical key "c" on physical code "KeyI".
      const dvorakCopy = new KeyboardEvent("keydown", {
        key: "c",
        code: "KeyI",
        metaKey: true,
        bubbles: true,
        cancelable: true,
      });
      let copyReachedTerminal = false;
      const onCopyBubble = (): void => {
        copyReachedTerminal = true;
      };
      termInput.addEventListener("keydown", onCopyBubble);
      termInput.dispatchEvent(dvorakCopy);
      termInput.removeEventListener("keydown", onCopyBubble);
      expect(dvorakCopy.defaultPrevented).toBe(true);
      expect(copyReachedTerminal).toBe(false);
      expect(heldSelection(termEl)?.text).toBe("dvorak text");
      expect(written).toEqual(["dvorak text"]);

      // Dvorak Cmd+J sits on physical code "KeyC" with Latin key "j" and must not copy.
      const dvorakJ = new KeyboardEvent("keydown", {
        key: "j",
        code: "KeyC",
        metaKey: true,
        bubbles: true,
        cancelable: true,
      });
      let jReachedTerminal = false;
      const onJBubble = (): void => {
        jReachedTerminal = true;
      };
      termInput.addEventListener("keydown", onJBubble);
      termInput.dispatchEvent(dvorakJ);
      termInput.removeEventListener("keydown", onJBubble);
      expect(dvorakJ.defaultPrevented).toBe(false);
      expect(jReachedTerminal).toBe(true);
      expect(written).toEqual(["dvorak text"]);
      expect(heldSelection(termEl)).toBeNull();
    } finally {
      if (realClipboard !== undefined) Object.defineProperty(navigator, "clipboard", realClipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
      await cleanup();
    }
  });

  test("Cmd/Ctrl+C inside an open dialog is not hijacked by a background terminal's held selection", async () => {
    const { termEl, dialogInput, cleanup } = await mountTerminal("background terminal text");
    const written: string[] = [];
    const realClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (value: string) => void written.push(value) },
    });
    try {
      dialogInput.focus();
      const keyEvent = new KeyboardEvent("keydown", {
        key: "c",
        code: "KeyC",
        metaKey: true,
        bubbles: true,
        cancelable: true,
      });
      let reachedDialog = false;
      dialogInput.addEventListener("keydown", () => {
        reachedDialog = true;
      });
      dialogInput.dispatchEvent(keyEvent);
      expect(keyEvent.defaultPrevented).toBe(false);
      expect(reachedDialog).toBe(true);
      expect(written).toEqual([]);
      expect(heldSelection(termEl)?.text).toBe("background terminal text");

      // A native copy event while focus is in the dialog is also left alone.
      const clipboardData = {
        data: new Map<string, string>(),
        setData(type: string, value: string) {
          this.data.set(type, value);
        },
      };
      const copyEvent = Object.assign(new Event("copy", { bubbles: true, cancelable: true }), { clipboardData });
      dialogInput.dispatchEvent(copyEvent);
      expect(copyEvent.defaultPrevented).toBe(false);
      expect(clipboardData.data.size).toBe(0);
    } finally {
      if (realClipboard !== undefined) Object.defineProperty(navigator, "clipboard", realClipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
      await cleanup();
    }
  });

  test("HTTP LAN origin without navigator.clipboard copies via execCommand fallback and copy handler", async () => {
    const { termEl, termInput, cleanup } = await mountTerminal("lan terminal text");
    const realClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const realExecCommand = Object.getOwnPropertyDescriptor(document, "execCommand");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    const copiedData: string[] = [];
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: (command: string) => {
        if (command !== "copy") return false;
        const clipboardData = {
          setData: (_type: string, value: string) => {
            copiedData.push(value);
          },
        };
        const copyEvent = Object.assign(new Event("copy", { bubbles: true, cancelable: true }), { clipboardData });
        document.dispatchEvent(copyEvent);
        return copyEvent.defaultPrevented;
      },
    });
    try {
      termInput.focus();
      const event = new KeyboardEvent("keydown", {
        key: "c",
        code: "KeyC",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      termInput.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      expect(copiedData).toEqual(["lan terminal text"]);
      expect(heldSelection(termEl)?.text).toBe("lan terminal text");
    } finally {
      if (realClipboard !== undefined) Object.defineProperty(navigator, "clipboard", realClipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
      if (realExecCommand !== undefined) Object.defineProperty(document, "execCommand", realExecCommand);
      else Reflect.deleteProperty(document, "execCommand");
      await cleanup();
    }
  });

  test("HTTP LAN fallback uses offscreen textarea without dropping selection when direct execCommand returns false", async () => {
    const { termEl, termInput, cleanup } = await mountTerminal("safari lan text");
    const realClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const realExecCommand = Object.getOwnPropertyDescriptor(document, "execCommand");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    let execCalls = 0;
    let copiedFromTextarea = "";
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: (command: string) => {
        if (command !== "copy") return false;
        execCalls += 1;
        if (execCalls === 1) return false;
        const active = document.activeElement;
        if (active instanceof HTMLTextAreaElement) copiedFromTextarea = active.value;
        return true;
      },
    });
    try {
      termInput.focus();
      const event = new KeyboardEvent("keydown", {
        key: "c",
        code: "KeyC",
        metaKey: true,
        bubbles: true,
        cancelable: true,
      });
      termInput.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      expect(execCalls).toBe(2);
      expect(copiedFromTextarea).toBe("safari lan text");
      expect(document.activeElement).toBe(termInput);
      expect(heldSelection(termEl)?.text).toBe("safari lan text");
    } finally {
      if (realClipboard !== undefined) Object.defineProperty(navigator, "clipboard", realClipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
      if (realExecCommand !== undefined) Object.defineProperty(document, "execCommand", realExecCommand);
      else Reflect.deleteProperty(document, "execCommand");
      await cleanup();
    }
  });

  test("a browser that throws on the first copy gets the text from the field, and the next copy is left alone", async () => {
    const { termInput, dialogInput, cleanup } = await mountTerminal("throwing text");
    const realClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const realExecCommand = Object.getOwnPropertyDescriptor(document, "execCommand");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    let calls = 0;
    let copied = "";
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: () => {
        calls += 1;
        if (calls === 1) throw new Error("not allowed here");
        if (document.activeElement instanceof HTMLTextAreaElement) copied = document.activeElement.value;
        return true;
      },
    });
    try {
      termInput.focus();
      const key = { key: "c", code: "KeyC", metaKey: true, bubbles: true, cancelable: true };
      termInput.dispatchEvent(new KeyboardEvent("keydown", key));
      expect(copied).toBe("throwing text");

      dialogInput.focus();
      const clipboardData = { setData: () => undefined };
      const next = Object.assign(new Event("copy", { bubbles: true, cancelable: true }), { clipboardData });
      dialogInput.dispatchEvent(next);
      expect(next.defaultPrevented).toBe(false);
    } finally {
      if (realClipboard !== undefined) Object.defineProperty(navigator, "clipboard", realClipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
      if (realExecCommand !== undefined) Object.defineProperty(document, "execCommand", realExecCommand);
      else Reflect.deleteProperty(document, "execCommand");
      await cleanup();
    }
  });
});
