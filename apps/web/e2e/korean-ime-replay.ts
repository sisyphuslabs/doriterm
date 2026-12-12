import type { Locator } from "@playwright/test";
import type { RecordedStep } from "./korean-ime-recorded.ts";

/** Fires the recorded events at the terminal's field in order, making each edit where the browser made it. */
export async function replay(field: Locator, steps: readonly RecordedStep[]): Promise<void> {
  await field.evaluate((element, recorded) => {
    if (!(element instanceof HTMLTextAreaElement)) throw new Error("not a text field");
    const box = element;
    let compositionStart = 0;
    let compositionLength = 0;
    for (const [index, step] of recorded.entries()) {
      if (step.kind === "keydown" || step.kind === "keyup") {
        const { key, code, keyCode, composing } = step;
        const uncancelled = box.dispatchEvent(
          new KeyboardEvent(step.kind, {
            bubbles: true,
            cancelable: true,
            key,
            code,
            keyCode,
            isComposing: composing,
          }),
        );
        // The recording was taken against code that cancelled this key, so it holds no edit after it; a keydown the page
        // now leaves to the field inserts its character, as the browser does.
        const next = recorded[index + 1];
        if (
          step.kind === "keydown" &&
          uncancelled &&
          keyCode !== 229 &&
          !composing &&
          Array.from(key).length === 1 &&
          next?.kind !== "edit"
        ) {
          box.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, inputType: "insertText", data: key }));
          box.setRangeText(key, box.selectionStart, box.selectionEnd, "end");
          box.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: key }));
        }
      } else if (step.kind === "compositionstart") {
        compositionStart = box.selectionStart;
        compositionLength = 0;
        box.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
      } else if (step.kind === "compositionupdate" || step.kind === "compositionend") {
        box.dispatchEvent(new CompositionEvent(step.kind, { bubbles: true, data: step.data }));
      } else if (step.kind === "edit") {
        const { inputType, data, composing } = step;
        box.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, inputType, data, isComposing: composing }));
        if (inputType === "insertCompositionText") {
          box.setRangeText(data, compositionStart, compositionStart + compositionLength, "end");
          compositionLength = data.length;
        } else {
          const end = Math.min(step.to, box.value.length);
          box.setRangeText(data, Math.min(step.from, end), end, "end");
        }
        box.dispatchEvent(new InputEvent("input", { bubbles: true, inputType, data, isComposing: composing }));
      }
    }
  }, steps);
}
