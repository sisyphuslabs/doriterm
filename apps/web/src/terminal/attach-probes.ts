import type { WTerm } from "@wterm/react";
import { viewHistoryLines } from "./history-backfill.ts";
import { screenText } from "./screen-text.ts";

/** Tells the specs which terminal attached, and gives them its text. */
export function observeAttach(ready: WTerm, address: string): void {
  // A test hook, as crash-probe is: a spec sets window.__dorifaceAttachLog and reads which terminal re-attached when
  // a link came back (#639). Inert in the product, where nothing sets it.
  const attachLog: unknown = Reflect.get(globalThis, "__dorifaceAttachLog");
  if (Array.isArray(attachLog)) attachLog.push(address);
  // A test hook (#2810): a spec sets window.__dorifaceTerminalScreens to an object and reads each terminal's screen as
  // its last WebGL frame drew it (or the core's, before one), text WebGL drawing keeps out of the DOM. Inert in the
  // product, where nothing sets it.
  const screens: unknown = Reflect.get(globalThis, "__dorifaceTerminalScreens");
  if (typeof screens === "object" && screens !== null) {
    let drawn: string | null = null;
    ready.onGpuDrawn(() => {
      drawn = screenText(ready);
    });
    Reflect.set(screens, address, () => drawn ?? screenText(ready));
  }
  // A test hook as above (#2033): window.__dorifaceTerminalText, an object, gets each terminal's history and screen as
  // text, lines joined as hc's terminal.read joins them. Inert in the product.
  const texts: unknown = Reflect.get(globalThis, "__dorifaceTerminalText");
  if (typeof texts === "object" && texts !== null)
    Reflect.set(texts, address, () =>
      [...viewHistoryLines(ready, Number.POSITIVE_INFINITY), screenText(ready)].join("\n"),
    );
}
