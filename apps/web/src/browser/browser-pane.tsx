import { Button, EmptyState, IconButton, Input } from "@doriface/ui";
import { ArrowLeft, ArrowRight, ExternalLink, Globe, RotateCw, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent, type RefObject } from "react";
import { openTerminalLink } from "../desktop/bridge.ts";
import { addressToUrl, desktopBrowser, type PageState } from "./browser-bridge.ts";

/** A dialog, menu or popover open over the page: a native view would draw over it, so the view steps aside. */
const overlayOpen = (): boolean =>
  document.querySelector('[role="dialog"], [role="menu"], [role="listbox"], [data-slot="popover"]') !== null;

/** Keeps the native view on the pane's box while the pane is shown and nothing overlays it; hides it otherwise. */
function useViewOverBox(id: string, url: string, shown: boolean): RefObject<HTMLDivElement | null> {
  const box = useRef<HTMLDivElement>(null);
  // The view is created once at its first address; later ones go through `navigate`.
  const first = useRef(url);
  const browser = useMemo(() => desktopBrowser(), []);
  useEffect(() => {
    const element = box.current;
    if (browser === null || element === null) return undefined;
    let frame = 0;
    const place = (): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const rect = element.getBoundingClientRect();
        if (!shown || overlayOpen() || rect.width === 0 || rect.height === 0) void browser.hide(id);
        else
          void browser.show(id, first.current, { x: rect.left, y: rect.top, width: rect.width, height: rect.height });
      });
    };
    const resized = new ResizeObserver(place);
    resized.observe(element);
    const overlays = new MutationObserver(place);
    overlays.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["role", "hidden"],
    });
    window.addEventListener("resize", place);
    place();
    return () => {
      cancelAnimationFrame(frame);
      resized.disconnect();
      overlays.disconnect();
      window.removeEventListener("resize", place);
      void browser.hide(id);
    };
  }, [browser, id, shown]);
  return box;
}

/**
 * A web page as a pane (#3091). In the desktop app the page runs in a view of its own session laid over the pane; a
 * browser tab cannot show another site inside the app, so there the pane offers to open it in a new tab (design,
 * screen 3). `onNavigated` keeps the address in the pane's props, so the layout reopens it where it was.
 */
export function BrowserPane({
  id,
  url,
  shown,
  onNavigated,
  onClose,
}: {
  readonly id: string;
  readonly url: string;
  readonly shown: boolean;
  readonly onNavigated: (url: string) => void;
  readonly onClose: () => void;
}) {
  const browser = useMemo(() => desktopBrowser(), []);
  const [page, setPage] = useState<PageState | null>(null);
  const [typed, setTyped] = useState(url);
  const box = useViewOverBox(id, url, shown);
  useEffect(() => {
    if (browser === null) return undefined;
    return browser.onState((state) => {
      if (state.id !== id) return;
      setPage(state);
      setTyped(state.url);
      if (!state.loading) onNavigated(state.url);
    });
  }, [browser, id, onNavigated]);
  useEffect(() => () => void browser?.close(id), [browser, id]);
  const current = page?.url ?? url;
  const go = (event: FormEvent): void => {
    event.preventDefault();
    const next = addressToUrl(typed);
    if (next !== null && browser !== null) void browser.command(id, { kind: "navigate", url: next });
    else if (next !== null) onNavigated(next);
  };
  return (
    <section
      aria-label={`${page?.title || current} browser`}
      data-slot="browser"
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-card"
    >
      <form onSubmit={go} className="flex h-10 shrink-0 items-center gap-1 border-b border-border px-2">
        <IconButton
          label="Back"
          icon={<ArrowLeft />}
          disabled={page?.canGoBack !== true}
          onClick={() => void browser?.command(id, { kind: "back" })}
        />
        <IconButton
          label="Forward"
          icon={<ArrowRight />}
          disabled={page?.canGoForward !== true}
          onClick={() => void browser?.command(id, { kind: "forward" })}
        />
        <IconButton
          label="Reload"
          icon={<RotateCw />}
          disabled={browser === null}
          onClick={() => void browser?.command(id, { kind: "reload" })}
        />
        <Input
          aria-label="Address"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          className="h-(--control-sm) min-w-0 flex-1 font-mono text-sm"
        />
        <IconButton
          label={browser === null ? "Open in new tab" : "Open in system browser"}
          icon={<ExternalLink />}
          onClick={() => openTerminalLink(current)}
        />
        <IconButton label="Close browser" icon={<X />} onClick={onClose} />
      </form>
      {browser === null ? (
        <EmptyState
          icon={<Globe aria-hidden />}
          title="Pages open inside Doriterm in the desktop app"
          description={`${current} opens in a new tab here.`}
          actions={
            <Button variant="primary" onClick={() => openTerminalLink(current)}>
              Open in new tab
            </Button>
          }
        />
      ) : (
        <div ref={box} data-slot="browser-view" className="min-h-0 flex-1 bg-white" />
      )}
    </section>
  );
}
