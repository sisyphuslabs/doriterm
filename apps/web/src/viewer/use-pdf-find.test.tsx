import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { type PdfFind, usePdfFind } from "./use-pdf-find.ts";

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

function fakeDoc(pages: readonly string[]): { readonly doc: PDFDocumentProxy; readonly reads: () => number } {
  let count = 0;
  const doc = {
    numPages: pages.length,
    async getPage(number: number) {
      count += 1;
      const text = pages[number - 1] ?? "";
      return {
        async getTextContent() {
          return { items: [{ str: text }] };
        },
      };
    },
  } as unknown as PDFDocumentProxy;
  return { doc, reads: () => count };
}

test("usePdfFind clears stale cached text when doc changes while open or closed", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  let state: PdfFind | null = null;
  const jumped: number[] = [];

  function Harness({ doc }: { readonly doc: PDFDocumentProxy | null }) {
    state = usePdfFind(doc, (page) => jumped.push(page));
    return null;
  }

  const docA = fakeDoc(["alpha first", "alpha second"]);
  const docB = fakeDoc(["beta only"]);
  const docC = fakeDoc(["gamma target"]);

  const current = (): PdfFind => {
    if (state === null) throw new Error("hook did not render");
    return state;
  };

  try {
    await act(async () => root.render(<Harness doc={docA.doc} />));
    await act(async () => {
      current().setFinding(true);
      current().setQuery("alpha");
    });
    expect(current().matches).toHaveLength(2);
    expect(docA.reads()).toBe(2);

    // Move to second match before switching documents to confirm current index resets too.
    await act(async () => current().step(1));
    expect(current().current).toBe(1);
    expect(jumped).toEqual([2]);

    // Switching doc while Find is open drops docA matches and reads docB.
    await act(async () => root.render(<Harness doc={docB.doc} />));
    expect(current().matches).toEqual([]);
    expect(current().current).toBe(0);
    expect(docB.reads()).toBe(1);

    await act(async () => current().setQuery("beta"));
    expect(current().matches).toEqual([{ page: 1, index: 0, length: 4 }]);

    // Switching doc while Find is closed does not keep docB cached for the next Find session.
    await act(async () => current().setFinding(false));
    await act(async () => root.render(<Harness doc={docC.doc} />));
    expect(docC.reads()).toBe(0);

    await act(async () => {
      current().setFinding(true);
      current().setQuery("gamma");
    });
    expect(docC.reads()).toBe(1);
    expect(current().matches).toEqual([{ page: 1, index: 0, length: 5 }]);

    // Switching doc to null clears matches cleanly.
    await act(async () => root.render(<Harness doc={null} />));
    expect(current().matches).toEqual([]);
  } finally {
    await act(async () => root.unmount());
  }
});
