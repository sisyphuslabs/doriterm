import { expect, test } from "bun:test";
import { dirname, join } from "node:path";

/**
 * The installed (patched) @wterm/dom InputHandler on an Android tablet with a hardware keyboard, which Gboard types into
 * with composition events (#3714). Recorded on the device, Gboard keeps composing a syllable in a plain field, but ends
 * its composition at once when the page rewrites the text it composes in, so each jamo is committed alone. The input
 * method below follows that rule; the handler is built from its prototype around a stand-in field, as in
 * korean-key-order.test.ts.
 */
const input = join(dirname(Bun.resolveSync("@wterm/dom", import.meta.dir)), "input.js");
const { InputHandler } = (await import(input)) as { InputHandler: { prototype: object } };

interface Handler {
  handleKeyDown(event: object): void;
  handleKeyUp(event: object): void;
  handleInput(event: object): void;
  handleCompositionStart(): void;
  handleCompositionEnd(event: { data: string }): void;
  textarea: { value: string };
}

function touchHandler(sent: string[]): Handler {
  const style: Record<string, unknown> = {};
  style["setProperty"] = (name: string, value: string) => (style[name] = value);
  style["removeProperty"] = (name: string) => delete style[name];
  const fields = {
    composing: false,
    recentCompositionCommit: null,
    takenComposition: null,
    localSent: "",
    localPreedit: "",
    koreanKeyEdit: false,
    koreanKeyEditTimer: 0,
    unkeyedLetterTimer: 0,
    suppressNextTouchDeleteInput: false,
    focused: true,
    suppressedKeyUps: new Set<string>(),
    pressedModifiers: new Set<string>(),
    deliveredKeys: new Set<string>(),
    tabExitArmed: false,
    touchPrimary: true,
    element: { querySelector: () => null },
    textarea: { value: "\u200b", style, scrollLeft: 0, scrollWidth: 0, setSelectionRange: () => undefined },
    onData: (data: string) => sent.push(data),
    getBridge: () => null,
    getCellSize: () => ({ charWidth: 8, rowHeight: 16 }),
    prepareComposition: () => undefined,
  };
  return Object.assign(Object.create(InputHandler.prototype), fields);
}

const key = (code: string) => ({
  key: "Unidentified",
  keyCode: 229,
  code,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  repeat: false,
  isComposing: false,
  getModifierState: () => false,
  preventDefault: () => undefined,
  stopPropagation: () => undefined,
});

/** Gboard on a hardware keyboard: each jamo, and the text it shows while it keeps composing them (`shown`). */
function gboardTypes(handler: Handler, jamo: readonly string[], shown: readonly string[]): void {
  const field = handler.textarea;
  let composing = false;
  let preedit = "";
  jamo.forEach((letter, index) => {
    handler.handleKeyDown(key(`Key${index}`));
    let rewritten = false;
    if (composing) {
      field.value = field.value.slice(0, field.value.length - preedit.length);
      preedit = shown[index] ?? letter;
    } else {
      const before = field.value;
      handler.handleCompositionStart();
      rewritten = field.value !== before;
      composing = true;
      preedit = letter;
    }
    field.value += preedit;
    handler.handleInput({ inputType: "insertCompositionText", data: preedit, isComposing: true });
    handler.handleKeyUp(key(`Key${index}`));
    if (rewritten) {
      composing = false;
      handler.handleCompositionEnd({ data: preedit });
    }
  });
  if (composing) handler.handleCompositionEnd({ data: preedit });
}

test("a syllable Gboard composes on a hardware keyboard is sent whole, not jamo by jamo (#3714)", () => {
  const sent: string[] = [];
  const handler = touchHandler(sent);
  gboardTypes(handler, ["ㅎ", "ㅏ", "ㄴ", "ㄱ", "ㅡ", "ㄹ"], ["ㅎ", "하", "한", "한ㄱ", "한그", "한글"]);
  expect(sent.join("")).toBe("한글");
});
