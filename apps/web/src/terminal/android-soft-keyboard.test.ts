import { expect, test } from "bun:test";
import { type Handler, key, touchHandler } from "./android-ime-harness.ts";

/**
 * Android on-screen keyboards in the PWA (#3948): each key press must reach the program once.
 *
 * Event sequences replayed here (the handler listens to keydown, compositionstart/end, input and keyup; beforeinput,
 * which Chrome fires before each input with the same inputType, reaches no listener of it):
 * - Samsung Keyboard commits each letter, digit and symbol as keydown 229, beforeinput/input insertText, keyup 229
 *   (on-device trace, Chrome 158 on Android 16, stablyai/orca#50460).
 * - When a word ends (space, digit, Enter) it composes the word it already committed letter by letter once more:
 *   compositionstart, insertCompositionText with that word, compositionend (on-device trace, stablyai/orca#50462). Chrome
 *   turns that commitText into compositionupdate, beforeinput insertCompositionText and compositionend
 *   (InputMethodController::ReplaceComposition in Blink's input_method_controller.cc).
 * - Gboard with suggestions composes the word from its first letter and ends it with compositionend; with none it
 *   commits each letter as insertText and composes nothing again.
 * - Enter is a real keydown (keyCode 13).
 * The handler never reads what the program echoes (its bridge here has no cursor), so a no-echo password prompt and an
 * echoing shell take the same path.
 */

interface Field {
  readonly handler: Handler;
  readonly sent: string[];
  presses: number;
}

function field(): Field {
  const sent: string[] = [];
  return { handler: touchHandler(sent), sent, presses: 0 };
}

/** A character the keyboard commits as it is typed: keydown 229, input insertText, keyup 229. */
function commit(f: Field, text: string): void {
  const code = `Key${f.presses++}`;
  f.handler.handleKeyDown(key(code));
  f.handler.textarea.value += text;
  f.handler.handleInput({ inputType: "insertText", data: text, isComposing: false });
  f.handler.handleKeyUp(key(code));
}

/** A composition the keyboard runs through `updates` and ends with `ending` (the last update unless it says otherwise). */
function compose(f: Field, updates: readonly string[], ending = updates.at(-1) ?? ""): void {
  const value = f.handler.textarea;
  const before = value.value;
  f.handler.handleCompositionStart();
  const base = value.value === before ? before : value.value;
  for (const text of updates) {
    value.value = base + text;
    f.handler.handleInput({ inputType: "insertCompositionText", data: text, isComposing: true });
  }
  f.handler.handleCompositionEnd({ data: ending });
}

function enter(f: Field): void {
  f.handler.handleKeyDown(key("Enter", { key: "Enter", keyCode: 13 }));
  f.handler.handleKeyUp(key("Enter", { key: "Enter", keyCode: 13 }));
}

/** Samsung Keyboard typing `text`: letters committed one by one, the word composed again where it ends. */
function samsungTypes(f: Field, text: string): void {
  let word = "";
  for (const ch of text) {
    if (/\p{L}/u.test(ch)) {
      commit(f, ch);
      word += ch;
      continue;
    }
    if (word !== "") compose(f, [word]);
    word = "";
    commit(f, ch);
  }
  if (word !== "") compose(f, [word]);
}

test("Samsung Keyboard sends each character of a password once (#3948)", () => {
  const f = field();
  samsungTypes(f, "1q2w3e4r");
  enter(f);
  expect(f.sent.join("")).toBe("1q2w3e4r\r");
});

/** The first key after focus, which Samsung Keyboard sends as a key event (keydown keyCode 49) and also as text. */
function keyedDigit(f: Field, digit: string, text: (f: Field) => void): void {
  const named = { key: digit, keyCode: 48 + Number(digit) };
  f.handler.handleKeyDown(key(`Digit${digit}`, named));
  text(f);
  f.handler.handleKeyUp(key(`Digit${digit}`, named));
}

test("a first key Samsung Keyboard sends both as a key and as inserted text reaches the password once (#3948)", () => {
  const f = field();
  keyedDigit(f, "1", (g) => {
    g.handler.textarea.value += "1";
    g.handler.handleInput({ inputType: "insertText", data: "1", isComposing: false });
  });
  samsungTypes(f, "q2w3e4r");
  enter(f);
  expect(f.sent.join("")).toBe("1q2w3e4r\r");
});

test("a first key Samsung Keyboard sends both as a key and as a composition reaches the password once (#3948)", () => {
  const f = field();
  keyedDigit(f, "1", (g) => compose(g, ["1"]));
  samsungTypes(f, "q2w3e4r");
  enter(f);
  expect(f.sent.join("")).toBe("1q2w3e4r\r");
});

/** The first key's text held in a composition until the next key ends it (Samsung Keyboard with prediction). */
function heldFirstKey(f: Field, digit: string, ending: (f: Field) => string): void {
  const named = { key: digit, keyCode: 48 + Number(digit) };
  f.handler.handleKeyDown(key(`Digit${digit}`, named));
  f.handler.handleCompositionStart();
  f.handler.textarea.value += digit;
  f.handler.handleInput({ inputType: "insertCompositionText", data: digit, isComposing: true });
  f.handler.handleKeyUp(key(`Digit${digit}`, named));
  const code = `Key${f.presses++}`;
  f.handler.handleKeyDown(key(code)); // the next key, keyCode 229, while the first key's text still composes
  f.handler.handleCompositionEnd({ data: ending(f) });
  f.handler.handleKeyUp(key(code));
}

test("a first key whose text composes until the next key reaches a no-echo password once (#3948)", () => {
  const f = field();
  heldFirstKey(f, "1", (g) => {
    const ending = "1";
    g.handler.textarea.value += "q";
    g.handler.handleInput({ inputType: "insertText", data: "q", isComposing: false });
    return ending;
  });
  samsungTypes(f, "2w3e4r");
  enter(f);
  expect(f.sent.join("")).toBe("1q2w3e4r\r");
});

test("a first key composed together with the next letter sends only the letter after it (#3948)", () => {
  const f = field();
  heldFirstKey(f, "1", () => "1q");
  samsungTypes(f, "2w3e4r");
  enter(f);
  expect(f.sent.join("")).toBe("1q2w3e4r\r");
});

test("a key typed again after its own press still reaches the program (#3948)", () => {
  const f = field();
  keyedDigit(f, "1", () => undefined);
  commit(f, "1");
  expect(f.sent.join("")).toBe("11");
});

test("Samsung Keyboard sends each word once when space ends it (#3948)", () => {
  const f = field();
  samsungTypes(f, "echo hello ");
  expect(f.sent.join("")).toBe("echo hello ");
});

test("a word Samsung Keyboard corrects as it composes it again takes back only what changed (#3948)", () => {
  const f = field();
  for (const ch of "teh") commit(f, ch);
  compose(f, ["teh", "the"]);
  commit(f, " ");
  expect(f.sent.join("")).toBe("teh\x7f\x7fhe ");
});

test("letters typed into the composed-again word are sent once, after what was sent (#3948)", () => {
  const f = field();
  for (const ch of "ab") commit(f, ch);
  compose(f, ["ab", "abc"]);
  expect(f.sent.join("")).toBe("abc");
});

test("a letter Backspace took back stays out of the word composed again (#3948)", () => {
  const f = field();
  for (const ch of "abc") commit(f, ch);
  f.handler.handleKeyDown(key("Key9"));
  f.handler.handleInput({ inputType: "deleteContentBackward", data: null, isComposing: false });
  f.handler.handleKeyUp(key("Key9"));
  compose(f, ["ab"]);
  expect(f.sent.join("")).toBe("abc\x7f");
});

test("Gboard with suggestions sends a composed word once (#3948)", () => {
  const f = field();
  compose(f, ["h", "he", "hel", "hell", "hello"]);
  commit(f, " ");
  expect(f.sent.join("")).toBe("hello ");
});

test("Gboard without suggestions sends each letter once (#3948)", () => {
  const f = field();
  for (const ch of "1q2w") commit(f, ch);
  enter(f);
  expect(f.sent.join("")).toBe("1q2w\r");
});

test("a new composition after committed letters is sent whole, not taken for the word composed again (#3948)", () => {
  const f = field();
  for (const ch of "ab") commit(f, ch);
  compose(f, ["a", "ab"]);
  compose(f, ["か"]);
  expect(f.sent.join("")).toBe("ababか");
});

test("a number the keyboard composes again with the next letter is sent once, whatever stands in front of it (#5466)", () => {
  const typed = [
    ["404", ["404ㄱ", "404가"]],
    [" 404", ["404ㄱ", "404가"]],
    ["11시 404", ["404ㄱ", "404가"]],
    ["(404", ["404ㄱ", "404가"]],
    ["-11", ["11ㅅ", "11시"]],
    ["src/1", ["1a"]],
    ["3.14", ["14a"]],
    ["3.14", ["3.14a"]],
    ["a -1", ["-1a"]],
  ] as const;
  const arrived = typed.map(([keys, updates]) => {
    const f = field();
    for (const ch of keys) commit(f, ch);
    compose(f, updates);
    return f.sent.join("");
  });
  expect(arrived).toEqual(["404가", " 404가", "11시 404가", "(404가", "-11시", "src/1a", "3.14a", "3.14a", "a -1a"]);
});

test("a new composition that only looks like the middle of what was typed is sent whole (#5466)", () => {
  const f = field();
  for (const ch of "a 1234") commit(f, ch);
  compose(f, ["34a"]);
  expect(f.sent.join("")).toBe("a 123434a");
});
