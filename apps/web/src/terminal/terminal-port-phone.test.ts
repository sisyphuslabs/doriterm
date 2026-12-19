import { describe, expect, test } from "bun:test";
import { pressListeners, terminalField, withPortDocument } from "./terminal-port-fixture.ts";
import { isRegainingReport, portOf, regainingFocus } from "./terminal-port.ts";

withPortDocument();

/**
 * A phone terminal whose field may already have the focus in a mode, with a syllable composing in it. What reaches the
 * program is recorded as the view passes it on: a focus change of the field, as the view reports it and as the renderer
 * writes it (mode 1004), unless the port is only taking the field again.
 */
function phoneField(focused: boolean, inputMode: string, syllable: string) {
  const order: string[] = [];
  const { handle, field } = terminalField(focused, inputMode, syllable);
  const button = document.createElement("button");
  document.body.append(button);
  document.elementFromPoint = (x, y) => (x === 1 && y === 1 ? button : document.body);
  const listeners = pressListeners();
  const reported = (gained: boolean): void => {
    if (!regainingFocus(field)) order.push(`program:focus-${gained ? "in" : "out"}`);
    if (!isRegainingReport(handle, gained ? "\x1b[I" : "\x1b[O")) order.push(`program:${gained ? "^[[I" : "^[[O"}`);
    order.push(`${gained ? "focus" : "blur"}:${field.inputMode}`);
  };
  field.addEventListener("blur", () => reported(false));
  field.addEventListener("focus", () => reported(true));
  const send = (data: unknown): void => void order.push(`send:${String(data)}`);
  return {
    port: portOf(handle, send, () => undefined, true),
    handle,
    field,
    order,
    listeners,
    button,
  };
}

describe("Show keyboard on a phone terminal (#1519)", () => {
  test("a field already focused for typing is let go and taken again for the keyboard, unseen by the program, its syllable sent first", async () => {
    const { port, handle, field, order } = phoneField(true, "text", "한");
    port.focus();
    expect(order).toEqual(["send:한", "blur:text", "focus:text"]);
    expect(field.ownerDocument.activeElement).toBe(field);
    // The pass is over once the press is: a later move of the focus is the program's to hear.
    await Promise.resolve();
    expect(regainingFocus(field)).toBe(false);
    expect(isRegainingReport(handle, "\x1b[O")).toBe(false);
  });

  test("a field that asks for no keyboard is let go and taken again in text mode, still unseen by the program", () => {
    const { port, order } = phoneField(true, "none", "");
    port.focus();
    expect(order).toEqual(["blur:none", "focus:text"]);
  });

  test("a field without the focus takes it in text mode, and the program hears it", () => {
    const { port, order } = phoneField(false, "none", "");
    port.focus();
    expect(order).toEqual(["program:focus-in", "program:^[[I", "focus:text"]);
  });
});

describe("a press that lets the field go on its pointerdown and takes it on its click (#1940 with #1519)", () => {
  test("a tap: the program hears neither the pointerdown's blur nor the click's focus, and the hold ends after the click", async () => {
    const { port, handle, field, order, listeners, button } = phoneField(true, "none", "");
    port.letGo(button);
    expect(order).toEqual(["blur:none"]);
    // Between the press's pointerdown and its click the field is still the port's own, and no scroll ends the press:
    // the terminal scrolls itself while it follows output.
    await Promise.resolve();
    expect(regainingFocus(field)).toBe(true);
    expect(listeners().toSorted()).toEqual(["click", "contextmenu", "pointercancel", "pointerup"]);
    window.dispatchEvent(new PointerEvent("pointerup", { clientX: 1, clientY: 1 }));
    expect(regainingFocus(field)).toBe(true);
    port.focus();
    expect(order).toEqual(["blur:none", "focus:text"]);
    expect(listeners().length).toBe(0);
    await Promise.resolve();
    expect(regainingFocus(field)).toBe(false);
    expect(isRegainingReport(handle, "\x1b[I")).toBe(false);
  });

  test("a cancelled tap: the field gets its focus back in the mode it had, unseen by the program, and the hold ends", async () => {
    const { port, field, order, listeners, button } = phoneField(true, "none", "");
    port.letGo(button);
    window.dispatchEvent(new PointerEvent("pointercancel", {}));
    expect(order).toEqual(["blur:none", "focus:none"]);
    expect(field.ownerDocument.activeElement).toBe(field);
    expect(listeners().length).toBe(0);
    await Promise.resolve();
    expect(regainingFocus(field)).toBe(false);
    // A later click asks for the keyboard as a press with no hold does.
    port.focus();
    expect(order).toEqual(["blur:none", "focus:none", "blur:none", "focus:text"]);
  });

  test("a press that lifts off its button gives the field back at once, unseen by the program", async () => {
    const { port, field, order, listeners, button } = phoneField(true, "none", "");
    port.letGo(button);
    window.dispatchEvent(new PointerEvent("pointerup", { clientX: 40, clientY: 40 }));
    expect(order).toEqual(["blur:none", "focus:none"]);
    expect(listeners().length).toBe(0);
    await Promise.resolve();
    expect(regainingFocus(field)).toBe(false);
  });

  test("a click that lands on another element ends the hold the same way", async () => {
    const { port, field, order, listeners, button } = phoneField(true, "none", "");
    port.letGo(button);
    window.dispatchEvent(new MouseEvent("click", {}));
    expect(order).toEqual(["blur:none", "focus:none"]);
    expect(listeners().length).toBe(0);
    await Promise.resolve();
    expect(regainingFocus(field)).toBe(false);
  });

  test("a press that opens a context menu (a ctrl-click on macOS) never clicks, so it ends the hold the same way (#2048)", async () => {
    const { port, field, order, listeners, button } = phoneField(true, "none", "");
    port.letGo(button, 1);
    window.dispatchEvent(new MouseEvent("contextmenu", {}));
    expect(order).toEqual(["blur:none", "focus:none"]);
    expect(listeners().length).toBe(0);
    await Promise.resolve();
    expect(regainingFocus(field)).toBe(false);
  });

  test("a context menu from the press's own pointer (a ctrl-click in Chrome or Firefox) ends the hold (#2149)", async () => {
    const { port, field, order, listeners, button } = phoneField(true, "none", "");
    port.letGo(button, 1);
    window.dispatchEvent(new PointerEvent("contextmenu", { pointerId: 1 }));
    expect(order).toEqual(["blur:none", "focus:none"]);
    expect(listeners().length).toBe(0);
    await Promise.resolve();
    expect(regainingFocus(field)).toBe(false);
  });

  test("another pointer lifting or cancelled during the press is not its end: the hold stays until its own click (#2048)", async () => {
    const { port, field, order, listeners, button } = phoneField(true, "none", "");
    port.letGo(button, 1);
    window.dispatchEvent(new PointerEvent("pointerup", { clientX: 40, clientY: 40, pointerId: 2 }));
    window.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 2 }));
    // A second finger's long-press elsewhere opens its own context menu (#2099).
    window.dispatchEvent(new PointerEvent("contextmenu", { pointerId: 2 }));
    expect(order).toEqual(["blur:none"]);
    expect(listeners().toSorted()).toEqual(["click", "contextmenu", "pointercancel", "pointerup"]);
    await Promise.resolve();
    expect(regainingFocus(field)).toBe(true);
    // The press's own pointer lifting off its button still gives the field back.
    window.dispatchEvent(new PointerEvent("pointerup", { clientX: 40, clientY: 40, pointerId: 1 }));
    expect(order).toEqual(["blur:none", "focus:none"]);
    expect(listeners().length).toBe(0);
  });

  test("a port torn down mid-press, its pane gone, leaves no listener on the window and no field marked (#2048)", async () => {
    const { port, handle, field, order, listeners, button } = phoneField(true, "none", "");
    port.letGo(button, 1);
    field.remove();
    handle.current = null;
    port.dispose();
    expect(listeners().length).toBe(0);
    expect(order).toEqual(["blur:none"]);
    await Promise.resolve();
    expect(regainingFocus(field)).toBe(false);
  });

  test("a port replaced mid-press while its field stays gives the field its focus back, unseen by the program (#2048)", async () => {
    const { port, field, order, listeners, button } = phoneField(true, "none", "");
    port.letGo(button, 1);
    port.dispose();
    expect(order).toEqual(["blur:none", "focus:none"]);
    expect(field.ownerDocument.activeElement).toBe(field);
    expect(listeners().length).toBe(0);
    await Promise.resolve();
    expect(regainingFocus(field)).toBe(false);
  });

  test("a port torn down after its press ended leaves the field alone", () => {
    const { port, order, listeners, button } = phoneField(true, "none", "");
    port.letGo(button, 1);
    port.focus();
    port.dispose();
    expect(order).toEqual(["blur:none", "focus:text"]);
    expect(listeners().length).toBe(0);
  });
});
