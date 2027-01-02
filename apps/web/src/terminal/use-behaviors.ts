import type { TerminalStream } from "@doriface/client";
import type { WTerm } from "@wterm/react";
import { useEffect, type RefObject } from "react";
import type { RendererOptions } from "../ghostty/render-options.ts";
import { isBrowsing } from "./browse-mode.ts";
import { copiedText } from "./copied-text.ts";
import { copySelectionText, pulseCopy } from "./copy-pulse.ts";
import { heldSelection } from "./held-selection.ts";
import { choosePaste, filesOf } from "./paste-files.ts";
import { pasteInto, takeAfterPaste } from "./terminal-port.ts";

export interface PendingPaste {
  readonly text: string;
  /** What waits on the paste (`TerminalPort.paste`'s `after`): run once the paste is let through, dropped with it. */
  readonly after?: (() => void) & { readonly cancel?: () => void };
}

function listenOn(element: HTMLElement, signal: AbortSignal) {
  return <K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (event: HTMLElementEventMap[K]) => void,
    capture = false,
  ) => element.addEventListener(type, listener, { signal, capture });
}

/**
 * One line without the line breaks it ends with: a drag is let go by accident easily, and nobody sees while dragging that
 * the line would run (#5500). Several lines are left as they are.
 */
const unsubmitted = (text: string): string => /^([^\r\n]*)[\r\n]*$/.exec(text)?.[1] ?? text;

/**
 * copy-on-select, mouse-hide-while-typing and clipboard-paste-protection on one terminal element, and files: a pasted
 * image or copied files, or files dropped on it, go to `onFiles` instead of reaching the terminal as text (#701). Text
 * dropped on it is pasted (#4486).
 */
export function useBehaviors(
  wt: WTerm | null,
  stream: RefObject<TerminalStream | null>,
  options: RendererOptions,
  onUnsafePaste: (paste: PendingPaste) => void,
  onFiles: (files: readonly File[]) => void,
): void {
  const { copyOnSelect, hideMouseWhileTyping, pasteProtection, trimCopy } = options;
  useEffect(() => {
    if (wt === null) return undefined;
    const element = wt.element;
    const abort = new AbortController();
    const on = listenOn(element, abort.signal);

    // Listened for before clipboard-paste-protection, so copied files' names never ask to be pasted as lines.
    on(
      "paste",
      (event) => {
        const text = event.clipboardData?.getData("text/plain") ?? "";
        const choice = choosePaste(text, filesOf(event.clipboardData));
        if (choice.kind === "text") return;
        event.preventDefault();
        event.stopImmediatePropagation();
        onFiles(choice.files);
      },
      true,
    );
    on("dragover", (event) => {
      const data = event.dataTransfer;
      if (data === null) return;
      // A terminal that is only read takes no text: a paste would write to its program.
      if (!data.types.includes("Files") && (!data.types.includes("text/plain") || isBrowsing(element))) return;
      event.preventDefault();
      data.dropEffect = "copy";
    });
    on("drop", (event) => {
      const files = filesOf(event.dataTransfer);
      if (files.length > 0) {
        event.preventDefault();
        onFiles(files);
        return;
      }
      const dropped = event.dataTransfer?.getData("text/plain") ?? "";
      if (dropped === "" || isBrowsing(element)) return;
      event.preventDefault();
      const text = wt.bridge?.bracketedPaste() === true ? dropped : unsubmitted(dropped);
      if (text === "") return;
      // As a clipboard paste, so it is bracketed where the program asks and clipboard-paste-protection sees it.
      pasteInto(element, text);
    });
    if (copyOnSelect) {
      // Select all is wterm's own; what the mouse selects is held by the view (use-drag-select.ts).
      const copySelected = (): void =>
        copySelectionText(element, wt.getSelectionText() ?? heldSelection(element)?.text ?? "", trimCopy);
      // A double or triple click is held from its press (use-drag-select.ts), and the browser may send no click
      // for it. One it left to wterm still has the browser's own word at the release: wterm selects the terminal's on the
      // click that follows, in a listener added before this one.
      // The release is heard on the window, where a drag that began here ends wherever the pointer is by then (#4486).
      let pressed = false;
      const { signal } = abort;
      const onPress = (event: MouseEvent): void => {
        if (event.button === 0) pressed = event.target instanceof Node && element.contains(event.target);
      };
      const onRelease = (event: MouseEvent): void => {
        if (event.button !== 0 || !pressed) return;
        pressed = false;
        if (event.detail < 2 || heldSelection(element) !== null) copySelected();
      };
      // Added as each release begins, so it runs last: after focus has gone back to the input and the drag
      // (use-drag-select.ts) has held its final range.
      const copyLast = (): void => {
        window.removeEventListener("mouseup", onRelease);
        window.addEventListener("mouseup", onRelease, { signal, once: true });
      };
      const forget = (): void => {
        pressed = false;
      };
      window.addEventListener("mousedown", onPress, { signal, capture: true });
      window.addEventListener("mouseup", copyLast, { signal, capture: true });
      window.addEventListener("blur", forget, { signal });
      on("click", (event) => {
        if (event.button === 0 && event.detail >= 2 && heldSelection(element) === null) copySelected();
      });
    }
    if (trimCopy) {
      // The browser's own Copy (Ctrl/Cmd+C on a selection) puts the same trimmed text there as the Copy action.
      on(
        "copy",
        (event) => {
          const text = wt.getSelectionText();
          if (text === null || text === "" || event.clipboardData === null) return;
          event.clipboardData.setData("text/plain", copiedText(text, true));
          event.preventDefault();
          event.stopImmediatePropagation();
          pulseCopy(element);
        },
        true,
      );
    }
    if (hideMouseWhileTyping) {
      on("keydown", () => element.classList.add("cursor-none"));
      on("mousemove", () => element.classList.remove("cursor-none"));
    }
    if (pasteProtection) {
      on(
        "paste",
        (event) => {
          const text = event.clipboardData?.getData("text/plain") ?? "";
          const bracketed = wt.bridge?.bracketedPaste() ?? false;
          if (bracketed || !/[\r\n]/.test(text.replace(/[\r\n]+$/, ""))) return;
          event.preventDefault();
          event.stopImmediatePropagation();
          const after = takeAfterPaste(event);
          onUnsafePaste(after === undefined ? { text } : { text, after });
        },
        true,
      );
    }
    return () => {
      abort.abort();
      element.classList.remove("cursor-none");
    };
  }, [wt, stream, copyOnSelect, hideMouseWhileTyping, pasteProtection, trimCopy, onUnsafePaste, onFiles]);
}
