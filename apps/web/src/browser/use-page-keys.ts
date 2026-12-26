import { useCommittedRef } from "@doriface/ui";
import { useEffect, useMemo } from "react";
import { actionFor } from "../keys/actions.ts";
import { resolveKeymap } from "../keys/keymap.ts";
import { useOverrides } from "../keys/keymap-store.ts";
import { TEXT_FIELD_KEEPS } from "../keys/text-field-keys.ts";
import { type CodeChord, chordOfTrigger, currentPlatform } from "../keys/trigger.ts";
import type { DesktopBrowser } from "./browser-bridge.ts";
import { browserChords, type BrowserKey } from "./browser-keys.ts";
import { browserKeyOf } from "./use-browser-keys.ts";

/** Keys a page keeps: they select text in its fields (tab moves) or zoom the page, as in any browser. */
const PAGE_KEEPS: ReadonlySet<string> = new Set([...TEXT_FIELD_KEEPS, "app.zoom_in", "app.zoom_out", "app.zoom_reset"]);

/**
 * The chords of every key the keymap binds to an app action a page does not keep, each with Ctrl, Alt or Cmd held (a key
 * typed with no modifier or with Shift alone is the page's text): what a page hands to the app.
 */
export function appChords(keymap: ReadonlyMap<string, string>): readonly CodeChord[] {
  return [...keymap].flatMap(([trigger, id]) => {
    const chord = actionFor(id)?.scope === "app" && !PAGE_KEEPS.has(id) ? chordOfTrigger(trigger) : null;
    return chord === null || !(chord.control || chord.alt || chord.meta) ? [] : [chord];
  });
}

/**
 * While pane `id`'s page holds the keyboard, the app's own keys still act on the pane, as from every pane (#3356): the
 * desktop app hands them to the app's page, which focuses the pane and runs the key there. The key is sent once the
 * focus has been drawn, so it acts on this pane. A browser's own key (⌘L, F5, ⌘F, #3449) is handed over too and runs
 * on this pane (`runKey`), ahead of an app action bound to the same chord.
 */
export function usePageKeys(
  browser: DesktopBrowser | null,
  id: string,
  focus: () => void,
  runKey: (key: BrowserKey) => void,
): void {
  const overrides = useOverrides();
  const chords = useMemo(() => {
    const platform = currentPlatform();
    return [...appChords(resolveKeymap(platform, overrides)), ...browserChords(platform)];
  }, [overrides]);
  useEffect(() => void browser?.setKeys?.(chords), [browser, chords]);
  const latest = useCommittedRef({ focus, runKey });
  useEffect(() => {
    if (browser === null) return undefined;
    let live = true;
    const stop = browser.onKey?.((from, chord) => {
      if (from !== id) return;
      latest.current.focus();
      const event = {
        code: chord.code,
        ctrlKey: chord.control,
        altKey: chord.alt,
        shiftKey: chord.shift,
        metaKey: chord.meta,
      };
      const key = browserKeyOf(event, currentPlatform(), false);
      if (key !== null) return latest.current.runKey(key);
      const dispatch = (): void => {
        if (!live) return;
        window.dispatchEvent(
          new KeyboardEvent("keydown", {
            code: chord.code,
            ctrlKey: chord.control,
            altKey: chord.alt,
            shiftKey: chord.shift,
            metaKey: chord.meta,
            bubbles: true,
            cancelable: true,
          }),
        );
      };
      void browser.command(id, { kind: "focus", on: "app" }).then(
        () => requestAnimationFrame(dispatch),
        () => requestAnimationFrame(dispatch),
      );
    });
    return () => {
      live = false;
      stop?.();
    };
  }, [browser, id, latest]);
}
