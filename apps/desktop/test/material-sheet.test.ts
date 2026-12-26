import { describe, expect, test } from "bun:test";
import { materialCss } from "../src/config/window-material.ts";
import { type MaterialPage, materialSheet } from "../src/main/material-sheet.ts";

interface PendingInsert {
  readonly css: string;
  /** Answers the insert: the sheet lands in the document on screen now. */
  land(): void;
}

/**
 * A window's page as Chromium keeps its inserted sheets: each document holds its own, a new document starts with none,
 * and a sheet lands in whichever document is on screen when its insert is answered, which each test decides with land().
 */
function fakePage() {
  let sheets = new Map<string, string>();
  let keys = 0;
  const asked: PendingInsert[] = [];
  const insertWaiters: ((insert: PendingInsert) => void)[] = [];
  const removeWaiters: (() => void)[] = [];
  const navigated: (() => void)[] = [];
  const domReady: (() => void)[] = [];
  const page: MaterialPage = {
    insertCSS: (css) =>
      new Promise<string>((resolve) => {
        const insert: PendingInsert = {
          css,
          land: () => {
            keys += 1;
            const key = `sheet-${keys}`;
            sheets.set(key, css);
            resolve(key);
          },
        };
        const waiter = insertWaiters.shift();
        if (waiter === undefined) asked.push(insert);
        else waiter(insert);
      }),
    removeInsertedCSS: async (key) => {
      sheets.delete(key);
      removeWaiters.shift()?.();
    },
    onNavigated: (listener) => {
      navigated.push(listener);
    },
    onDomReady: (listener) => {
      domReady.push(listener);
    },
  };
  return {
    page,
    sheets: () => [...sheets.values()],
    /** The next insert the material sheet asks for, still unanswered. */
    nextInsert: () =>
      new Promise<PendingInsert>((resolve) => {
        const insert = asked.shift();
        if (insert === undefined) insertWaiters.push(resolve);
        else resolve(insert);
      }),
    nextRemove: () => new Promise<void>((resolve) => removeWaiters.push(resolve)),
    /** The page commits to a new document, which starts without the old one's sheets. */
    navigate: () => {
      sheets = new Map();
      for (const listener of navigated) listener();
    },
    domReady: () => {
      for (const listener of domReady) listener();
    },
  };
}

describe("the window material sheet (#3459 U7)", () => {
  test("an opacity the page sends before its DOM is ready is the one its first sheet is built at", async () => {
    const fake = fakePage();
    const setOpacity = materialSheet(fake.page, 72);
    fake.navigate();
    setOpacity(40);
    const first = fake.nextInsert();
    fake.domReady();
    const insert = await first;
    insert.land();
    expect(insert.css).toBe(materialCss(40));
    expect(fake.sheets()).toEqual([materialCss(40)]);
  });

  test("an opacity the page sends after its DOM is ready replaces the sheet, which stays until the new one is in", async () => {
    const fake = fakePage();
    const setOpacity = materialSheet(fake.page, 72);
    fake.navigate();
    const first = fake.nextInsert();
    fake.domReady();
    (await first).land();
    const replacing = fake.nextInsert();
    setOpacity(40);
    const replacement = await replacing;
    expect(fake.sheets()).toEqual([materialCss(72)]);
    const removed = fake.nextRemove();
    replacement.land();
    await removed;
    expect(fake.sheets()).toEqual([materialCss(40)]);
  });

  test("full opacity takes the sheet out and puts none in, and a lower one puts it back (#4628)", async () => {
    const fake = fakePage();
    const setOpacity = materialSheet(fake.page, 72);
    fake.navigate();
    const first = fake.nextInsert();
    fake.domReady();
    (await first).land();
    const removed = fake.nextRemove();
    setOpacity(100);
    await removed;
    expect(fake.sheets()).toEqual([]);
    const back = fake.nextInsert();
    setOpacity(40);
    (await back).land();
    expect(fake.sheets()).toEqual([materialCss(40)]);
  });

  test("a page opened at full opacity gets no sheet (#4628)", async () => {
    const fake = fakePage();
    const setOpacity = materialSheet(fake.page, 100);
    fake.navigate();
    fake.domReady();
    const inserted = fake.nextInsert();
    setOpacity(40);
    const insert = await inserted;
    expect(insert.css).toBe(materialCss(40));
  });

  test("a sheet still going in as the page commits to a new document is taken out, and the new one gets the newest opacity", async () => {
    const fake = fakePage();
    const setOpacity = materialSheet(fake.page, 72);
    fake.navigate();
    const first = fake.nextInsert();
    fake.domReady();
    const late = await first;
    fake.navigate();
    setOpacity(40);
    late.land();
    const fresh = fake.nextInsert();
    fake.domReady();
    const insert = await fresh;
    expect(fake.sheets()).toEqual([]);
    insert.land();
    expect(insert.css).toBe(materialCss(40));
    expect(fake.sheets()).toEqual([materialCss(40)]);
  });
});
