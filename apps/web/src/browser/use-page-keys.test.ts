import { describe, expect, test } from "bun:test";
import { resolveKeymap } from "../keys/keymap.ts";
import { chordOfTrigger, normalizeTrigger, triggerFromEvent } from "../keys/trigger.ts";
import { appChords } from "./use-page-keys.ts";

describe("a page hands the app's keys to the app (#3356)", () => {
  test("a trigger's chord reads back as the same trigger", () => {
    for (const written of [
      "ctrl+shift+x",
      "alt+super+left",
      "ctrl+shift+o",
      "alt+h",
      "super+shift+p",
      "f5",
      "ctrl+=",
    ]) {
      const trigger = normalizeTrigger(written) ?? written;
      const chord = chordOfTrigger(trigger);
      expect(chord).not.toBeNull();
      if (chord === null) continue;
      const event = {
        code: chord.code,
        ctrlKey: chord.control,
        altKey: chord.alt,
        shiftKey: chord.shift,
        metaKey: chord.meta,
      };
      expect(triggerFromEvent(event)).toBe(trigger);
    }
  });

  test("the pane keys are handed over; the page keeps its zoom and text-selection keys", () => {
    for (const platform of ["mac", "other"] as const) {
      const keymap = resolveKeymap(platform, new Map());
      const handed = new Set(
        appChords(keymap).map((chord) =>
          triggerFromEvent({
            code: chord.code,
            ctrlKey: chord.control,
            altKey: chord.alt,
            shiftKey: chord.shift,
            metaKey: chord.meta,
          }),
        ),
      );
      const bound = (action: string) => [...keymap].filter(([, id]) => id === action).map(([trigger]) => trigger);
      for (const action of ["tab.close", "pane.close", "pane.split:right", "pane.zoom", "pane.go:left", "app.palette"])
        for (const trigger of bound(action)) expect(handed.has(trigger)).toBe(true);
      for (const action of ["app.zoom_in", "tab.move:left"])
        for (const trigger of bound(action)) expect(handed.has(trigger)).toBe(false);
    }
  });

  test("only chords with Ctrl, Alt or Cmd are handed over: typing never is", () => {
    for (const platform of ["mac", "other"] as const)
      for (const chord of appChords(resolveKeymap(platform, new Map())))
        expect(chord.control || chord.alt || chord.meta).toBe(true);
  });
});
