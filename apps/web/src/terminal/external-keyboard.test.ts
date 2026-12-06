import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  ExternalKeyboardDetector,
  isHardwareKeyDown,
  loadKeybarPreference,
  raisesSoftKeyboard,
  saveKeybarPreference,
  TABLET_KEYBAR_PREF_KEY,
} from "./external-keyboard.ts";

class FakeElement extends EventTarget {
  readonly inputMode: string;
  readonly isContentEditable: boolean;
  constructor(init: { readonly inputMode?: string; readonly isContentEditable?: boolean } = {}) {
    super();
    this.inputMode = init.inputMode ?? "";
    this.isContentEditable = init.isContentEditable ?? false;
  }
}
class FakeTextArea extends FakeElement {}
class FakeInput extends FakeElement {}

describe("raisesSoftKeyboard", () => {
  const fakes = { HTMLElement: FakeElement, HTMLTextAreaElement: FakeTextArea, HTMLInputElement: FakeInput };
  const saved = new Map<string, PropertyDescriptor | undefined>();
  beforeAll(() => {
    for (const [name, value] of Object.entries(fakes)) {
      saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    }
  });
  afterAll(() => {
    for (const [name, descriptor] of saved) {
      if (descriptor === undefined) Reflect.deleteProperty(globalThis, name);
      else Object.defineProperty(globalThis, name, descriptor);
    }
  });

  test("text areas, inputs and editable content ask for the soft keyboard", () => {
    expect(raisesSoftKeyboard(new FakeTextArea())).toBe(true);
    expect(raisesSoftKeyboard(new FakeInput({ inputMode: "text" }))).toBe(true);
    expect(raisesSoftKeyboard(new FakeElement({ isContentEditable: true }))).toBe(true);
  });

  test("the page body, a button, a non-element or no focus asks for none", () => {
    expect(raisesSoftKeyboard(new FakeElement())).toBe(false);
    expect(raisesSoftKeyboard(new EventTarget())).toBe(false);
    expect(raisesSoftKeyboard(null)).toBe(false);
  });

  test('a field that opts out with inputmode="none" asks for none', () => {
    expect(raisesSoftKeyboard(new FakeTextArea({ inputMode: "none" }))).toBe(false);
    expect(raisesSoftKeyboard(new FakeInput({ inputMode: "none" }))).toBe(false);
    expect(raisesSoftKeyboard(new FakeElement({ isContentEditable: true, inputMode: "none" }))).toBe(false);
  });
});

describe("isHardwareKeyDown", () => {
  test("accepts real physical keys and rejects soft-keyboard/IME/volume noise", () => {
    expect(isHardwareKeyDown({ key: "a", code: "KeyA", isTrusted: true })).toBe(true);
    expect(isHardwareKeyDown({ key: "Enter", code: "Enter", isTrusted: true })).toBe(true);
    expect(isHardwareKeyDown({ key: "Escape", code: "Escape", isTrusted: true })).toBe(true);
    expect(isHardwareKeyDown({ key: "Unidentified", code: "KeyA", isTrusted: true })).toBe(false);
    expect(isHardwareKeyDown({ key: "Process", code: "KeyA", isTrusted: true })).toBe(false);
    expect(isHardwareKeyDown({ key: "a", code: "", isTrusted: true })).toBe(false);
    expect(isHardwareKeyDown({ key: "a", code: "KeyA", isTrusted: false })).toBe(false);
    expect(isHardwareKeyDown({ key: "AudioVolumeUp", code: "AudioVolumeUp", isTrusted: true })).toBe(false);
  });
});

describe("ExternalKeyboardDetector (Persona A vs Persona B)", () => {
  test("Persona B (touch-only): shows touch keybar by default and keeps it visible when soft keyboard opens", () => {
    const detector = new ExternalKeyboardDetector({ fineHover: false });
    expect(detector.snapshot()).toEqual({
      detected: false,
      softKeyboardOpen: false,
      preference: "auto",
      showTouchKeybar: true,
    });

    // Opening the soft keyboard keeps touch keybar visible and ignores keydowns while soft keyboard is open.
    detector.setSoftKeyboardOpen(true);
    const afterSoftKey = detector.onKeyDown({ key: "a", code: "KeyA", isTrusted: true });
    expect(afterSoftKey.detected).toBe(false);
    expect(afterSoftKey.showTouchKeybar).toBe(true);
  });

  test("Persona A (Magic Keyboard with trackpad): fine+hover hides touch keybar immediately; undocking restores it", () => {
    const detector = new ExternalKeyboardDetector({ fineHover: true });
    expect(detector.snapshot().detected).toBe(true);
    expect(detector.snapshot().showTouchKeybar).toBe(false);

    // Undocking from Magic Keyboard immediately brings back touch keybar in auto mode.
    const undocked = detector.setFineHover(false);
    expect(undocked.detected).toBe(false);
    expect(undocked.showTouchKeybar).toBe(true);
  });

  test("Persona A (Bluetooth keyboard without trackpad): real keydown hides keybar; soft keyboard opening restores it", () => {
    const detector = new ExternalKeyboardDetector({ fineHover: false });
    expect(detector.snapshot().showTouchKeybar).toBe(true);

    // Hardware keystroke without soft keyboard hides touch keybar.
    const typed = detector.onKeyDown({ key: "l", code: "KeyL", isTrusted: true });
    expect(typed.detected).toBe(true);
    expect(typed.showTouchKeybar).toBe(false);

    // Later detaching Bluetooth keyboard and opening soft keyboard clears hardware state and restores keybar.
    const soft = detector.setSoftKeyboardOpen(true);
    expect(soft.detected).toBe(false);
    expect(soft.showTouchKeybar).toBe(true);

    // Closing soft keyboard stays in touch mode until a new hardware key arrives.
    const closed = detector.setSoftKeyboardOpen(false);
    expect(closed.detected).toBe(false);
    expect(closed.showTouchKeybar).toBe(true);
  });

  test("manual toggle fallback flips visibility immediately in both touch and external-keyboard modes", () => {
    const detector = new ExternalKeyboardDetector({ fineHover: true });
    expect(detector.snapshot().showTouchKeybar).toBe(false);

    // User forces touch keybar shown even with external keyboard attached.
    const shown = detector.toggleKeybar();
    expect(shown.preference).toBe("shown");
    expect(shown.showTouchKeybar).toBe(true);

    // Toggling again returns to auto (hidden because external keyboard is detected).
    const hiddenAgain = detector.toggleKeybar();
    expect(hiddenAgain.preference).toBe("auto");
    expect(hiddenAgain.showTouchKeybar).toBe(false);

    // On touch-only, toggling hides manually, and toggling again returns to auto (shown).
    detector.setFineHover(false);
    expect(detector.snapshot().showTouchKeybar).toBe(true);
    expect(detector.toggleKeybar()).toMatchObject({ preference: "hidden", showTouchKeybar: false });
    expect(detector.toggleKeybar()).toMatchObject({ preference: "auto", showTouchKeybar: true });
  });
});

describe("keybar preference storage", () => {
  test("reads, persists, and clears auto preference cleanly", () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
    };
    expect(loadKeybarPreference(storage)).toBe("auto");
    saveKeybarPreference("shown", storage);
    expect(map.get(TABLET_KEYBAR_PREF_KEY)).toBe("shown");
    expect(loadKeybarPreference(storage)).toBe("shown");
    saveKeybarPreference("auto", storage);
    expect(map.has(TABLET_KEYBAR_PREF_KEY)).toBe(false);
    expect(loadKeybarPreference(storage)).toBe("auto");
  });
});
