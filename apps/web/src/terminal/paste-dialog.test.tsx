import { ConfirmDialog, DialogPanel } from "@doriface/ui";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import {
  countPasteLines,
  PASTE_PREVIEW_MAX_CHARS,
  PASTE_PREVIEW_MAX_LINES,
  PasteDialog,
  previewPaste,
} from "./paste-dialog.tsx";

describe("paste preview truncation", () => {
  test("short pastes and pastes up to the line and char caps render unchanged", () => {
    const exactLines = Array.from({ length: PASTE_PREVIEW_MAX_LINES }, (_, i) => `line ${i + 1}`).join("\n");
    expect(countPasteLines(exactLines)).toBe(PASTE_PREVIEW_MAX_LINES);
    expect(previewPaste(exactLines)).toBe(exactLines);
    const exactChars = "x".repeat(PASTE_PREVIEW_MAX_CHARS);
    expect(previewPaste(exactChars)).toBe(exactChars);
    expect(previewPaste(`${exactChars}y`)).toBe(`${exactChars}\n... (+1 more chars)`);
  });

  test("a cut right behind a line break shows no empty line and counts every line that is left out", () => {
    const begun = `${"x".repeat(PASTE_PREVIEW_MAX_CHARS - 1)}\n`;
    expect(previewPaste(`${begun}two\nthree`)).toBe(`${begun}... (+2 more lines)`);
  });

  test("pastes exceeding the line cap truncate cleanly with a remaining-lines notice for LF and CRLF", () => {
    const lf = Array.from({ length: PASTE_PREVIEW_MAX_LINES + 30 }, (_, i) => `row ${i + 1}`).join("\n");
    const lfPreview = previewPaste(lf);
    expect(lfPreview.endsWith("\n... (+30 more lines)")).toBe(true);
    expect(lfPreview).toContain(`row ${PASTE_PREVIEW_MAX_LINES}`);
    expect(lfPreview).not.toContain(`row ${PASTE_PREVIEW_MAX_LINES + 1}`);

    const crlf = Array.from({ length: PASTE_PREVIEW_MAX_LINES + 1 }, (_, i) => `row ${i + 1}`).join("\r\n");
    const crlfPreview = previewPaste(crlf);
    expect(crlfPreview.endsWith("\n... (+1 more line)")).toBe(true);
    expect(crlfPreview).not.toContain("\r\n... (+1 more line)");
  });

  test("pastes exceeding the char cap truncate without splitting surrogate pairs", () => {
    const emojiLine = `${"a".repeat(PASTE_PREVIEW_MAX_CHARS - 1)}🙂tail\nsecond`;
    const preview = previewPaste(emojiLine);
    expect(preview).toBe(`${"a".repeat(PASTE_PREVIEW_MAX_CHARS - 1)}\n... (+1 more line)`);

    const longLastLine = `first\n${"z".repeat(PASTE_PREVIEW_MAX_CHARS + 500)}`;
    const lastLinePreview = previewPaste(longLastLine);
    expect(lastLinePreview.length).toBeLessThan(PASTE_PREVIEW_MAX_CHARS + 64);
    expect(lastLinePreview).toContain("... (+506 more chars)");
  });
});

describe("PasteDialog", () => {
  beforeAll(() => {
    GlobalRegistrator.register();
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  });

  afterAll(async () => {
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
    await GlobalRegistrator.unregister();
  });

  test("renders truncated preview in <pre> while passing the full unmodified text to onPaste", async () => {
    const fullText = Array.from({ length: 200 }, (_, i) => `command_${i + 1}_${"x".repeat(80)}`).join("\n");
    const pasted: string[] = [];
    let cancelled = 0;
    const question = PasteDialog({
      paste: { text: fullText },
      onPaste: (text) => pasted.push(text),
      onCancel: () => {
        cancelled += 1;
      },
    });
    const dialog = ConfirmDialog(question.props);
    expect(dialog.props.open).toBe(true);
    expect(dialog.props.title).toBe("Paste 200 lines?");

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          <DialogPanel title={dialog.props.title} description={dialog.props.description} actions={dialog.props.actions}>
            {dialog.props.children}
          </DialogPanel>,
        );
      });
      const pre = container.querySelector("pre");
      expect(pre).not.toBeNull();
      expect(pre?.textContent?.length ?? 0).toBeLessThan(fullText.length);
      expect(pre?.textContent).toContain("... (+");
      expect(container.textContent).toContain("Paste 200 lines?");

      const pasteButton = [...container.querySelectorAll("button")].find((button) => button.textContent === "Paste");
      expect(pasteButton).not.toBeUndefined();
      await act(async () => {
        pasteButton?.click();
      });
      expect(pasted).toEqual([fullText]);

      const cancelButton = [...container.querySelectorAll("button")].find((button) => button.textContent === "Cancel");
      await act(async () => {
        cancelButton?.click();
      });
      expect(cancelled).toBe(1);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }

    const closed = PasteDialog({ paste: null, onPaste: () => undefined, onCancel: () => undefined });
    expect(closed.props.open).toBe(false);
  });
});
