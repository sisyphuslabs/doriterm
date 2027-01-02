import type { WTerm } from "@wterm/react";
import type { WaitNotices } from "./clipboard-waits.ts";
import { isCopyKey } from "./copy-key.ts";
import { heldSelection } from "./held-selection.ts";

// Codex sends at most 100,000 bytes as base64. Never answer a query or clear the local clipboard.
const LIMIT = 100_000;
const PREFIX = "\x1b]52;";
const MAX_TARGETS = 16;
/** The clipboards xterm names: the clipboard, the primary and secondary selection, and the cut buffers. */
const TARGETS = /^[cpqs0-7]*$/u;
const MAX_FRAME = PREFIX.length + MAX_TARGETS + 1 + 4 * Math.ceil(LIMIT / 3);

function decode(frame: string): string | null {
  const payload = frame.slice(PREFIX.length);
  const semi = payload.indexOf(";");
  if (semi < 0) return null;
  const targets = payload.slice(0, semi);
  if (targets.length > MAX_TARGETS || !TARGETS.test(targets)) return null;
  const encoded = payload.slice(semi + 1);
  if (!encoded || /[^A-Za-z0-9+/=]/u.test(encoded)) return null;
  try {
    const text = atob(encoded);
    if (text.length > LIMIT) return null;
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      Uint8Array.from(text, (c) => c.charCodeAt(0)),
    );
  } catch {
    return null;
  }
}

/** One short-lived invitation on one live stream. A key never authorizes an earlier partial frame. */
export class RemoteCopy {
  private frame = "";
  private escape = false;
  private until = 0;
  private direct = false;

  request(direct: boolean): void {
    this.cancel();
    this.direct = direct;
    this.until = performance.now() + 2500;
  }

  cancel(): void {
    this.frame = "";
    this.escape = false;
    this.until = 0;
  }

  read(bytes: Uint8Array): { text: string; direct: boolean } | null {
    if (!this.until) return null;
    if (performance.now() >= this.until) {
      this.cancel();
      return null;
    }
    for (const byte of bytes) {
      if (byte === 7 || (byte === 92 && this.escape)) {
        const text = this.frame.length >= PREFIX.length ? decode(this.frame) : null;
        this.frame = "";
        this.escape = false;
        if (text !== null) {
          this.cancel();
          return { text, direct: this.direct };
        }
      } else if (byte === 27) {
        this.escape = true;
      } else {
        if (this.escape) this.frame = "\x1b";
        this.escape = false;
        if (!this.frame) continue;
        const at = this.frame.length;
        if (at >= MAX_FRAME || (at < PREFIX.length && byte !== PREFIX.charCodeAt(at))) this.frame = "";
        else this.frame += String.fromCharCode(byte);
      }
    }
    return null;
  }
}

/** Observe, never consume, the same gesture the renderer forwards to the application. */
export function remoteCopy(wt: WTerm, active: () => boolean, notices: WaitNotices) {
  const copy = new RemoteCopy();
  const element = wt.element;
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  const here = () => active() && document.hasFocus() && element.contains(document.activeElement);
  let anchor: MouseEvent | null = null;
  const cancel = (): void => {
    anchor = null;
    copy.cancel();
  };
  window.addEventListener("blur", cancel, options);
  element.addEventListener("focusout", cancel, options);
  element.addEventListener(
    "keydown",
    (event) => {
      if (!event.isTrusted || event.repeat || event.isComposing || !here()) return;
      cancel();
      if (event.altKey) return;
      const chord = (event.ctrlKey || event.metaKey) && isCopyKey(event);
      if (chord || (event.ctrlKey && event.key === "Insert")) {
        if (wt.getSelectionText() || heldSelection(element)) return;
        // In a shell plain Ctrl+C is normally an interrupt, not permission to overwrite the clipboard.
        copy.request(
          event.metaKey || event.shiftKey || event.key === "Insert" || Boolean(wt.bridge?.mouseTracking?.()),
        );
      }
      // `/copy` and similar commands are not proof of copy intent. Ask before writing.
      else if (event.key === "Enter") copy.request(false);
    },
    options,
  );
  element.addEventListener(
    "mousedown",
    (event) => {
      cancel();
      if (event.isTrusted && event.button === 0 && !event.shiftKey && !event.altKey && wt.bridge?.mouseTracking?.())
        anchor = event;
    },
    options,
  );
  window.addEventListener(
    "mouseup",
    (event) => {
      if (!anchor || event.button !== 0 || !event.isTrusted) return;
      const moved = anchor.clientX !== event.clientX || anchor.clientY !== event.clientY;
      anchor = null;
      if (here() && (moved || event.detail >= 2)) copy.request(true);
    },
    options,
  );

  return {
    close: () => controller.abort(),
    read(bytes: Uint8Array): void {
      const result = copy.read(bytes);
      if (!result || !here() || controller.signal.aborted) return;
      const write = async (): Promise<void> => navigator.clipboard.writeText(result.text);
      const offer = (): void => {
        if (!here() || controller.signal.aborted) return;
        const id = notices.add({
          title: "Copy terminal text to this device?",
          actionProps: {
            children: "Copy",
            onClick: () => {
              notices.close(id);
              void write().catch(() => notices.add({ type: "warning", title: "Clipboard access denied" }));
            },
          },
        });
      };
      if (result.direct) void write().catch(offer);
      else offer();
    },
  };
}
