import type { BrowserEndpoint } from "@doriface/protocol/panels";
import { Badge, Button, EmptyState, IconButton, cn, inputClass } from "@doriface/ui";
import { ChevronLeft, ChevronRight, Globe, RotateCw, Unplug, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent, type RefObject } from "react";
import { openTerminalLink } from "../desktop/bridge.ts";
import { addressToUrl, desktopBrowser, shownAddress, type PageState } from "./browser-bridge.ts";
import { browserRoute, paneBody } from "./browser-route.ts";
import { useAgentGrant, type PaneGrant } from "./use-agent-grant.ts";

/** A dialog, menu or popover open over the page: a native view would draw over it, so the view steps aside. */
const overlayOpen = (): boolean =>
  document.querySelector('[role="dialog"], [role="menu"], [role="listbox"], [data-slot="popover"]') !== null;

/**
 * Keeps the native view on the pane's box while the pane is shown and nothing overlays it; hides it otherwise. `placed`
 * turns true once the view exists on the window.
 */
function useViewOverBox(
  id: string,
  url: string,
  shown: boolean,
): { readonly box: RefObject<HTMLDivElement | null>; readonly placed: boolean } {
  const box = useRef<HTMLDivElement>(null);
  const [placed, setPlaced] = useState(false);
  // The view is created once at its first address; later ones go through `navigate`. A blank pane's first address is
  // the one typed into it.
  const first = useRef(url);
  if (first.current === "") first.current = url;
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
          void browser
            .show(id, first.current, { x: rect.left, y: rect.top, width: rect.width, height: rect.height })
            .then(() => setPlaced(true));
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
  return { box, placed };
}

/**
 * A web page as a pane (#3091, design screen 3). In the desktop app the page runs in a view of its own session laid
 * over the pane; a browser tab cannot show another site inside the app, so there the pane offers a new tab. `via` is
 * the machine whose localhost the page is: the address bar says so, and that page is never loaded from this computer
 * under its name (browser-route.ts). `onNavigated` keeps the address in the props.
 */
export function BrowserPane({
  id,
  url,
  via,
  zoom = null,
  shown,
  onNavigated,
  onClose,
  grant = null,
  onGranted = () => {},
  onTakeBack = () => {},
}: {
  readonly id: string;
  readonly url: string;
  readonly via: string | null;
  /** The page zoom the pane's props carry (#3272), or null for 100%. */
  readonly zoom?: number | null;
  readonly shown: boolean;
  readonly onNavigated: (url: string) => void;
  readonly onClose: () => void;
  /** An agent's request to drive this page (#3207): the pane says who drives it and offers Take back. */
  readonly grant?: PaneGrant | null;
  readonly onGranted?: (key: string, endpoint: BrowserEndpoint) => void;
  readonly onTakeBack?: () => void;
}) {
  const browser = useMemo(() => desktopBrowser(), []);
  const [page, setPage] = useState<PageState | null>(null);
  const [typed, setTyped] = useState(() => shownAddress(url));
  const current = page?.url ?? url;
  const route = browserRoute(current, via);
  const body = paneBody(current, via, browser !== null);
  const loads = browser !== null && body.kind === "page";
  const { box, placed } = useViewOverBox(id, url, shown && loads);
  useAgentGrant(browser, id, grant, placed, onGranted);
  useEffect(() => {
    if (loads) void browser.command(id, { kind: "zoom", factor: zoom ?? 1 });
  }, [browser, id, loads, zoom]);
  useEffect(() => {
    if (browser === null) return undefined;
    return browser.onState((state) => {
      if (state.id !== id) return;
      setPage(state);
      setTyped(shownAddress(state.url));
      if (!state.loading) onNavigated(state.url);
    });
  }, [browser, id, onNavigated]);
  useEffect(() => () => void browser?.close(id), [browser, id]);
  const go = (event: FormEvent): void => {
    event.preventDefault();
    const next = addressToUrl(typed);
    if (next === null) return;
    if (loads && browserRoute(next, via).kind === "direct") void browser.command(id, { kind: "navigate", url: next });
    else onNavigated(next);
  };
  const loading = page?.loading === true;
  return (
    <section
      aria-label={`${page?.title || shownAddress(current) || "New page"} browser`}
      data-slot="browser"
      data-agent={grant === null ? undefined : "driving"}
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-card data-agent:border-2 data-agent:border-status-working"
    >
      <form onSubmit={go} className="flex h-9 shrink-0 items-center gap-1 border-b border-border px-1.5">
        <IconButton
          label="Back"
          icon={<ChevronLeft />}
          disabled={!loads || page?.canGoBack !== true}
          onClick={() => void browser?.command(id, { kind: "back" })}
        />
        <IconButton
          label="Forward"
          icon={<ChevronRight />}
          disabled={!loads || page?.canGoForward !== true}
          onClick={() => void browser?.command(id, { kind: "forward" })}
        />
        <IconButton
          label={loading ? "Stop" : "Reload"}
          icon={loading ? <X /> : <RotateCw />}
          disabled={!loads}
          onClick={() => void browser?.command(id, { kind: loading ? "stop" : "reload" })}
        />
        <label
          data-slot="browser-address"
          className={cn(
            inputClass,
            "ml-1 flex h-(--control-sm) flex-1 cursor-text items-center gap-2 px-2.5 text-sm has-focus-visible:border-ring",
          )}
        >
          <input
            aria-label="Address"
            placeholder="Enter an address"
            // Open browser makes a pane with no address: the keyboard goes straight to it.
            autoFocus={url === ""}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-foreground outline-none"
          />
          {route.kind === "remote-loopback" ? (
            <span className="shrink-0 text-xs text-muted-foreground">via {route.machine}</span>
          ) : null}
        </label>
        <IconButton label="Close browser" icon={<X />} onClick={onClose} className="ml-1" />
      </form>
      {grant === null ? null : (
        <div
          role="status"
          data-slot="browser-agent"
          className="flex h-9 shrink-0 items-center gap-2 border-b border-border px-2 text-sm"
        >
          <Badge tone="working">Agent</Badge>
          <span className="min-w-0 flex-1 truncate">{`${grant.driver} is driving this page`}</span>
          <Button size="sm" onClick={onTakeBack}>
            Take back
          </Button>
        </div>
      )}
      {body.kind === "needs-forward" ? (
        <EmptyState
          icon={<Unplug aria-hidden />}
          title="Needs a newer core"
          description={`Showing ${body.machine}'s localhost:${body.port} here needs herdr-core with port forwarding on ${body.machine}.`}
          actions={
            <Button variant="secondary" onClick={() => void navigator.clipboard.writeText(current)}>
              Copy address
            </Button>
          }
        />
      ) : body.kind === "blank" ? (
        <EmptyState
          icon={<Globe aria-hidden />}
          title="Enter an address"
          description={
            browser === null
              ? "Pages open inside Doriterm in the desktop app; here one opens in a new tab."
              : "The page opens here."
          }
        />
      ) : body.kind === "new-tab" ? (
        <EmptyState
          icon={<Globe aria-hidden />}
          title="Pages open inside Doriterm in the desktop app"
          description={`${shownAddress(current)} opens in a new tab here.`}
          actions={
            <Button variant="primary" onClick={() => openTerminalLink(current)}>
              Open in new tab
            </Button>
          }
        />
      ) : (
        <div ref={box} data-slot="browser-view" className="min-h-0 flex-1 bg-card" />
      )}
    </section>
  );
}
