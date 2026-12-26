import { materialCss } from "../config/window-material.ts";

/** The part of the window's page the material sheet needs: putting a sheet in and taking one out, and its documents. */
export interface MaterialPage {
  insertCSS(css: string): Promise<string>;
  removeInsertedCSS(key: string): Promise<void>;
  /** Each document the page commits to: the one before goes, and its sheets with it. */
  onNavigated(listener: () => void): void;
  /** Each document's DOM, ready for a sheet. */
  onDomReady(listener: () => void): void;
}

/**
 * Keeps the material sheet (materialCss) at the opacity Settings last set, in the document on screen and in each one
 * after it, and returns the setter. One change to the sheets runs at a time and is built from the newest opacity as it
 * runs, so an opacity the page sends while its document still loads shows once that DOM is ready, whichever of the two
 * arrives first. A sheet still going in as the page commits to a new document is taken out again: it may have landed in
 * the new one, which gets its own at dom-ready. The new sheet goes in before the old one comes out, so no frame is
 * painted without one. At full opacity there is no sheet: the material cannot show, so the page keeps its own surfaces.
 */
export function materialSheet(page: MaterialPage, opacity: number): (opacity: number) => void {
  let current = opacity;
  let committedDocuments = 0;
  let domReady = false;
  let shown: { readonly key: string; readonly document: number; readonly css: string } | undefined;
  let queue = Promise.resolve();
  const show = async (): Promise<void> => {
    if (!domReady) return;
    const target = committedDocuments;
    const css = materialCss(current);
    const old = shown?.document === target ? shown : undefined;
    if ((old?.css ?? "") === css) return;
    const key = css === "" ? undefined : await page.insertCSS(css);
    if (committedDocuments !== target) {
      if (key !== undefined) await page.removeInsertedCSS(key);
      return;
    }
    shown = key === undefined ? undefined : { key, document: target, css };
    if (old !== undefined) await page.removeInsertedCSS(old.key);
  };
  const sync = (): void => {
    queue = queue.then(show).catch((error: unknown) => {
      console.error(`could not let the window material through: ${String(error)}`);
    });
  };
  page.onNavigated(() => {
    committedDocuments += 1;
    domReady = false;
  });
  page.onDomReady(() => {
    domReady = true;
    sync();
  });
  return (next) => {
    current = next;
    sync();
  };
}
