import { expect, test } from "bun:test";
import { fileName, formatSize, looksBinary, viewerKind, viewerKindOfMod, VIEWER_MODS } from "./viewer-kind.ts";

test("a file opens in the viewer its extension names; anything else is text", () => {
  expect(["a/hero.PNG", "spec.pdf", "src/deploy.ts", "Makefile", ".env"].map(viewerKind)).toEqual([
    "image",
    "pdf",
    "text",
    "text",
    "text",
  ]);
  expect(viewerKindOfMod(VIEWER_MODS.pdf)).toBe("pdf");
  expect(viewerKindOfMod("doriterm.devices")).toBeNull();
  expect(fileName("/home/me/notes.md")).toBe("notes.md");
});

test("binary is judged by a NUL in the first 8 KiB, and sizes read in B, KB and MB", () => {
  expect(looksBinary(new Uint8Array([104, 105]))).toBe(false);
  expect(looksBinary(new Uint8Array([104, 0, 105]))).toBe(true);
  expect([512, 2048, 3 * 1024 * 1024].map(formatSize)).toEqual(["512 B", "2.0 KB", "3.0 MB"]);
});
