import type { BrowserEndpoint } from "@doriface/protocol/panels";
import { Button, EmptyState } from "@doriface/ui";
import { Globe, Unplug } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent, type RefObject } from "react";
import { openTerminalLink } from "../desktop/bridge.ts";
import { BrowserBar } from "./browser-bar.tsx";
import { addressToUrl, desktopBrowser, shownAddress, type PageState } from "./browser-bridge.ts";
import { browserRoute, paneBody } from "./browser-route.ts";
import { useAgentGrant, type PaneGrant } from "./use-agent-grant.ts";
import { isPaneResizing, onPaneResizing, usePaneResizing } from "../layout/pane-resizing.ts";
import { placementOf, ViewPlacer } from "./view-placement.ts";
import { usePageKeys } from "./use-page-keys.ts";
import { useBrowserKeys } from "./use-browser-keys.ts";
import { PageFindBar } from "./page-find-bar.tsx";
import { trackBrowserLoad } from "../telemetry/track.ts";

/** The page as it looked when a drag began, at the box width it was captured at. */
interface Still {
  readonly src: string;
  readonly width: number;
}

/**
 * A dialog, menu or popover open over the page, or a pane, tab or agent dragged over the panes with its drop preview: a
 * native view would draw over it, so the view steps aside.
 */
const overlayOpen = (): boolean =>
  document.querySelector(
    '[role="dialog"], [role="menu"], [role="listbox"], [data-slot="popover"], [data-pane-dragging]',
  ) !== null;

/**
 * Keeps the native view on the pane's box while the pane is shown and nothing overlays it; hides it otherwise. `placed`
 * turns true once the view exists on the window. While a divider drag resizes the pane the view steps aside behind a
 * still image of its page (`still`), and comes back once, on its final box, when the drag ends (#3395): its bounds
 * reach the screen a frame or more after the page's own layout, so a view that followed the drag trailed and shook.
 */
function useViewOverBox(
  id: string,
  url: string,
  shown: boolean,
): {
  readonly box: RefObject<HTMLDivElement | null>;
  readonly placed: boolean;
  readonly still: Still | null;
} {
  const box = useRef<HTMLDivElement>(null);
  const [placed, setPlaced] = useState(false);
  const [still, setStill] = useState<Still | null>(null);
  const resizing = usePaneResizing();
  // The view is created once at its first address; later ones go through `navigate`. A blank pane's first address is
  // the one typed into it.
  const first = useRef(url);
  if (first.current === "") first.current = url;
  const browser = useMemo(() => desktopBrowser(), []);
  useEffect(() => {
    const element = box.current;
    if (browser === null || element === null) return undefined;
    let live = true;
    // True once a drag's still image is up: until then the view keeps following the box rather than leave a blank card.
    let holding = false;
    const placer = new ViewPlacer(
      () => {
        const rect = element.getBoundingClientRect();
        const at = { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
        return placementOf({ shown, covered: overlayOpen(), held: holding, box: at });
      },
      (placement) => {
        if (placement.kind === "hide") void browser.hide(id);
        else void browser.show(id, first.current, placement.box).then(() => live && setPlaced(true));
      },
    );
    const place = (): void => placer.schedule();
    const drag = onPaneResizing(() => {
      if (!isPaneResizing()) {
        holding = false;
        return place();
      }
      const width = element.getBoundingClientRect().width;
      const snapshot = shown && browser.snapshot !== undefined ? browser.snapshot(id) : Promise.resolve(null);
      void snapshot.then(
        (src) => {
          if (!live) return undefined;
          setStill(src === null ? null : { src, width });
          // A drag that ended before the image came back keeps the view where it is.
          holding = src !== null && isPaneResizing();
          return place();
        },
        () => place(),
      );
    });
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
      live = false;
      placer.dispose();
      drag();
      resized.disconnect();
      overlays.disconnect();
      window.removeEventListener("resize", place);
      void browser.hide(id);
    };
  }, [browser, id, shown]);
  return { box, placed, still: resizing ? still : null };
}

/**
 * A web page as a pane (#3091, design screen 3). In the desktop app the page runs in a view of its own session laid
 * over the pane; a browser tab cannot show another site inside the app, so there the pane offers a new tab. `via` is
 * the machine whose localhost the page is: the address bar says so, and that page is never loaded from this computer
 * under its name (browser-route.ts). `onNavigated` keeps the address in the props; `onFocus` focuses the pane when its
 * page takes the focus, since a click in the native view never reaches the app's page (#3331).
 */
export function BrowserPane({
  id,
  url,
  via,
  zoom = null,
  shown,
  onNavigated,
  onFocus = () => {},
  onZoom = () => {},
  grant = null,
  onGranted = () => {},
}: {
  readonly id: string;
  readonly url: string;
  readonly via: string | null;
  /** The page zoom the pane's props carry (#3272), or null for 100%. */
  readonly zoom?: number | null;
  readonly shown: boolean;
  readonly onNavigated: (url: string) => void;
  readonly onFocus?: () => void;
  /** The page zoom a zoom key asks for (#3449), kept in the pane's props as `zoom`. */
  readonly onZoom?: (factor: number) => void;
  /** An agent's request to drive this page (#3207): the pane answers it; its frame says who drives it, as for any pane. */
  readonly grant?: PaneGrant | null;
  readonly onGranted?: (key: string, endpoint: BrowserEndpoint) => void;
}) {
  const browser = useMemo(() => desktopBrowser(), []);
  const [page, setPage] = useState<PageState | null>(null);
  const [typed, setTyped] = useState(() => shownAddress(url));
  const current = page?.url ?? url;
  const route = browserRoute(current, via);
  const body = paneBody(current, via, browser !== null);
  const loads = browser !== null && body.kind === "page";
  const { box, placed, still } = useViewOverBox(id, url, shown && loads);
  useAgentGrant(browser, id, grant, placed, onGranted);
  useEffect(() => {
    if (loads) void browser.command(id, { kind: "zoom", factor: zoom ?? 1 });
  }, [browser, id, loads, zoom]);
  useEffect(() => {
    if (browser === null) return undefined;
    // A load counts as it finishes (a count for the day, never its address).
    let loading = false;
    return browser.onState((state) => {
      if (state.id !== id) return;
      setPage(state);
      setTyped(shownAddress(state.url));
      if (!state.loading) onNavigated(state.url);
      if (loading && !state.loading) trackBrowserLoad();
      loading = state.loading;
    });
  }, [browser, id, onNavigated]);
  const focus = useRef(onFocus);
  focus.current = onFocus;
  useEffect(() => browser?.onFocus?.((focused) => (focused === id ? focus.current() : undefined)), [browser, id]);
  const keys = useBrowserKeys(browser, id, loads, zoom, onZoom);
  usePageKeys(loads ? browser : null, id, onFocus, keys.run);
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
      data-browser-keys=""
      onKeyDown={keys.onKeyDown}
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-card"
    >
      <BrowserBar
        address={typed}
        via={route.kind === "remote-loopback" ? route.machine : null}
        live={loads}
        loading={loading}
        canGoBack={page?.canGoBack === true}
        canGoForward={page?.canGoForward === true}
        focusAddress={url === ""}
        addressRef={keys.address}
        onAddress={setTyped}
        onSubmit={go}
        onCommand={(kind) => void browser?.command(id, { kind })}
      />
      {keys.find === null ? null : (
        <PageFindBar
          inputRef={keys.findInput}
          find={keys.find}
          onQueryChange={keys.search}
          onStep={keys.step}
          onClose={keys.closeFind}
        />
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
        <div ref={box} data-slot="browser-view" className="relative min-h-0 flex-1 overflow-hidden bg-card">
          {still === null ? null : (
            <img
              src={still.src}
              width={still.width}
              alt=""
              aria-hidden
              data-slot="browser-still"
              draggable={false}
              className="pointer-events-none absolute top-0 left-0 max-w-none select-none"
            />
          )}
        </div>
      )}
    </section>
  );
}
