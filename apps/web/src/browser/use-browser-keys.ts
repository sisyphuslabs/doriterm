import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { currentPlatform, triggerFromEvent, type Platform } from "../keys/trigger.ts";
import type { DesktopBrowser, PageFound } from "./browser-bridge.ts";
import { browserKeyAt, steppedZoom, type BrowserKey } from "./browser-keys.ts";

type KeyEventLike = Parameters<typeof triggerFromEvent>[0];

/** The browser key a key pressed in a browser pane runs (#3449), or null (`browserKeyAt`). */
export function browserKeyOf(event: KeyEventLike, platform: Platform, editing: boolean): BrowserKey | null {
  const trigger = triggerFromEvent(event);
  return trigger === null ? null : browserKeyAt(trigger, platform, { inBrowserPane: true, editing });
}

const editing = (target: EventTarget | null): boolean =>
  target instanceof HTMLTextAreaElement ||
  (target instanceof HTMLInputElement && target.type !== "button") ||
  (target instanceof HTMLElement && target.isContentEditable);

/** A find in page while its bar is open: what is searched for, and what the page found. */
export interface PageFind {
  readonly query: string;
  readonly found: PageFound | null;
}

export interface BrowserKeys {
  /** Runs a browser key on this pane, from its own bar or from inside its page. */
  readonly run: (key: BrowserKey) => void;
  /** The pane's key handler, for keys pressed in its bar and its find bar. */
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  readonly address: RefObject<HTMLInputElement | null>;
  readonly findInput: RefObject<HTMLInputElement | null>;
  /** The open find bar, or null. */
  readonly find: PageFind | null;
  readonly search: (query: string) => void;
  readonly step: (forward: boolean) => void;
  readonly closeFind: () => void;
}

/**
 * A focused browser pane does what a browser does on its standard keys (#3449): ⌘L / Ctrl+L / Alt+D / F6 select the
 * address, ⌘R / Ctrl+R / F5 reload (with Shift, or Ctrl+F5, past the cache), ⌘[ ⌘] / Alt+←→ go back and forward, ⌘F /
 * Ctrl+F find in the page and ⌘G / F3 step through it, ⌘= ⌘- ⌘0 zoom the page. `live` is false where no page loads here
 * (a browser tab), where only the address key acts and the rest are left to the browser itself.
 */
export function useBrowserKeys(
  browser: DesktopBrowser | null,
  id: string,
  live: boolean,
  zoom: number | null,
  onZoom: (factor: number) => void,
): BrowserKeys {
  const address = useRef<HTMLInputElement>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const [find, setFind] = useState<PageFind | null>(null);
  // Each ⌘F asks for the find field once it is drawn: the bar it sits in may only now be opening.
  const [findAsked, setFindAsked] = useState(0);
  const page = live ? browser : null;
  useEffect(
    () =>
      page?.onFound?.((from, found) => {
        if (from === id) setFind((open) => (open === null ? null : { ...open, found }));
      }),
    [page, id],
  );
  // The keyboard leaves the page for the app's own page before a field there can take it.
  const toApp = (): Promise<void> => page?.command(id, { kind: "focus", on: "app" }) ?? Promise.resolve();
  const select = (field: RefObject<HTMLInputElement | null>): void =>
    void toApp().then(
      () => {
        field.current?.focus();
        return field.current?.select();
      },
      () => undefined,
    );
  useEffect(() => {
    if (findAsked > 0) select(findInput);
  }, [findAsked]); // eslint-disable-line react-hooks/exhaustive-deps
  const search = (query: string): void => {
    setFind({ query, found: null });
    void page?.command(id, { kind: "find", text: query, forward: true, next: false });
  };
  const step = (forward: boolean): void => {
    if (find === null || find.query === "") return select(findInput);
    void page?.command(id, { kind: "find", text: find.query, forward, next: true });
  };
  const closeFind = (): void => {
    setFind(null);
    void page?.command(id, { kind: "find-stop" });
    void page?.command(id, { kind: "focus", on: "page" });
  };
  const run = (key: BrowserKey): void => {
    if (key === "address") return select(address);
    if (page === null) return;
    if (key === "find") {
      setFind((open) => open ?? { query: "", found: null });
      return setFindAsked((asked) => asked + 1);
    }
    if (key === "find-next" || key === "find-previous") return step(key === "find-next");
    if (key === "zoom-in" || key === "zoom-out" || key === "zoom-reset") return onZoom(steppedZoom(zoom ?? 1, key));
    void page.command(id, { kind: key });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    const key = browserKeyOf(event, currentPlatform(), editing(event.target));
    if (key === null || (page === null && key !== "address")) return;
    event.preventDefault();
    run(key);
  };
  return { run, onKeyDown, address, findInput, find, search, step, closeFind };
}
