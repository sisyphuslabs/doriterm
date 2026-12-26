import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { describe, expect, test } from "bun:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { resolveKeymap } from "../keys/keymap.ts";
import { chordOfTrigger, normalizeTrigger, triggerFromEvent, type CodeChord } from "../keys/trigger.ts";
import type { BrowserCommand, DesktopBrowser } from "./browser-bridge.ts";
import { appChords, usePageKeys } from "./use-page-keys.ts";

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

  test("non-browser app shortcuts request focus back to the app before dispatching synthetic keydown", async () => {
    GlobalRegistrator.register();
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
    const events: string[] = [];
    const focusGate = Promise.withResolvers<void>();
    let listener: ((id: string, chord: CodeChord) => void) | undefined;
    const browser: DesktopBrowser = {
      show: async () => undefined,
      hide: async () => undefined,
      close: async () => undefined,
      command: async (_id, cmd: BrowserCommand) => {
        if (cmd.kind === "focus") {
          events.push(`focus:${cmd.on}`);
          await focusGate.promise;
        }
      },
      onState: () => () => undefined,
      setKeys: async () => undefined,
      onKey: (cb) => {
        listener = cb;
        return () => {
          listener = undefined;
        };
      },
    };
    const keydowns: string[] = [];
    const onKeyDown = (event: KeyboardEvent): void => {
      events.push(`keydown:${event.code}`);
      keydowns.push(event.code);
    };
    window.addEventListener("keydown", onKeyDown);
    function Host() {
      usePageKeys(
        browser,
        "p1",
        () => void events.push("pane-focus"),
        (key) => void events.push(`browser:${key}`),
      );
      return null;
    }
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    try {
      await act(async () => root.render(createElement(Host)));
      listener?.("p1", { code: "KeyP", control: false, alt: false, shift: true, meta: true });
      // Synthetic keydown has not fired until focus:app resolves.
      expect(events).toEqual(["pane-focus", "focus:app"]);
      await act(async () => {
        focusGate.resolve();
        await Promise.resolve();
        await new Promise(requestAnimationFrame);
      });
      expect(events).toEqual(["pane-focus", "focus:app", "keydown:KeyP"]);
      expect(keydowns).toEqual(["KeyP"]);
    } finally {
      window.removeEventListener("keydown", onKeyDown);
      await act(async () => root.unmount());
      host.remove();
      Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
      await GlobalRegistrator.unregister();
    }
  });
});
