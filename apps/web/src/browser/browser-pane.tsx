import type { BrowserEndpoint } from "@doriface/protocol/panels";
import { Button, EmptyState, useCommittedRef } from "@doriface/ui";
import { Globe, Unplug } from "lucide-react";
import { useEffect, useEffectEvent, useMemo, useRef, useState, type FormEvent, type RefObject } from "react";
import { type ForwardSupport, openTerminalLink, remoteForwardBridge } from "../desktop/bridge.ts";
import { LAYOUT_MOVE } from "../layout/layout-move.ts";
import { isPaneResizing, onPaneResizing, usePaneResizing } from "../layout/pane-resizing.ts";
import { useMachinesContext } from "../roster/use-machines.ts";
import { trackBrowserLoad } from "../telemetry/track.ts";
import { BrowserBar } from "./browser-bar.tsx";
import {
  addressToUrl,
  browsablePageUrl,
  desktopBrowser,
  shownAddress,
  type PageState,
  type PaneBox,
} from "./browser-bridge.ts";
import { browserRoute, forwardedUrl, paneBody, rewriteOrigin, type PaneBody } from "./browser-route.ts";
import { PageFindBar } from "./page-find-bar.tsx";
import { useAgentGrant, type PaneGrant } from "./use-agent-grant.ts";
import { useBrowserKeys } from "./use-browser-keys.ts";
import { usePageKeys } from "./use-page-keys.ts";
import { placementOf, ViewPlacer } from "./view-placement.ts";

/** The page as it looked when a drag began, at the box width it was captured at. */
interface Still {
  readonly src: string;
  readonly width: number;
}

interface Forwarded {
  readonly machine: string;
  readonly remoteOrigin: string;
  readonly localOrigin: string;
}

const MODAL_OVERLAY =
  'dialog[open][aria-modal="true"], [role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"], [data-pane-dragging]';

const FLOATING_OVERLAY =
  '[role="dialog"]:not([aria-modal="true"]), [role="menu"], [role="listbox"], [data-slot="popover"]';

function rectsOverlap(box: PaneBox, other: DOMRect): boolean {
  if (other.width <= 0 || other.height <= 0) return false;
  return (
    box.x < other.right && box.x + box.width > other.left && box.y < other.bottom && box.y + box.height > other.top
  );
}

/**
 * A modal dialog or pane drag always steps the native view aside. Non-modal floating overlays (toasts, menus,
 * listboxes, popovers) only hide the view when their box actually intersects this pane's box.
 */
export function overlayCovers(box: PaneBox): boolean {
  if (document.querySelector(MODAL_OVERLAY) !== null) return true;
  for (const node of document.querySelectorAll(FLOATING_OVERLAY)) {
    if (node.closest("[hidden]") !== null) continue;
    if (rectsOverlap(box, node.getBoundingClientRect())) return true;
  }
  return false;
}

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
  readonly shownOnce: RefObject<boolean>;
  readonly still: Still | null;
} {
  const box = useRef<HTMLDivElement>(null);
  const shownOnce = useRef(false);
  const [placed, setPlaced] = useState(false);
  const [still, setStill] = useState<Still | null>(null);
  const resizing = usePaneResizing();
  // The desktop app makes the view at the address of its first show and ignores later ones, which go through `navigate`.
  // So a show names the address on screen now: the pane may have begun at one it never loads (blank, or another
  // machine's localhost, which this computer would answer with its own).
  const address = useCommittedRef(url);
  const browser = useMemo(() => desktopBrowser(), []);
  useEffect(() => {
    shownOnce.current = false;
    setPlaced(false);
  }, [id]);
  useEffect(() => {
    const element = box.current;
    if (browser === null || element === null) return undefined;
    if (!shown) {
      setStill(null);
      void browser.hide(id);
      return undefined;
    }
    let live = true;
    // True once a drag's still image is up: until then the view keeps following the box rather than leave a blank card.
    let holding = false;
    const placer = new ViewPlacer(
      () => {
        const rect = element.getBoundingClientRect();
        const at = { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
        return placementOf({ shown, covered: overlayCovers(at), held: holding, box: at });
      },
      (placement) => {
        if (placement.kind === "hide") void browser.hide(id);
        else {
          shownOnce.current = true;
          void browser.show(id, address.current, placement.box).then(() => live && setPlaced(true));
        }
      },
    );
    const place = (): void => placer.schedule();
    const drag = onPaneResizing(() => {
      if (!isPaneResizing()) {
        holding = false;
        setStill(null);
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
    const move = LAYOUT_MOVE.subscribe(() => {
      if (!LAYOUT_MOVE.active()) place();
    });
    const resized = new ResizeObserver(place);
    resized.observe(element);
    const overlays = new MutationObserver(() => {
      if (!shown) return;
      place();
    });
    overlays.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["role", "hidden", "open", "aria-modal", "data-slot", "data-pane-dragging"],
    });
    const pane = element.closest("[data-pane]");
    let paneMoved: MutationObserver | null = null;
    if (pane !== null) {
      paneMoved = new MutationObserver(() => {
        if (!shown) return;
        place();
      });
      paneMoved.observe(pane, { attributes: true, attributeFilter: ["style", "hidden"] });
    }
    window.addEventListener("resize", place);
    place();
    return () => {
      live = false;
      placer.dispose();
      drag();
      move();
      resized.disconnect();
      overlays.disconnect();
      paneMoved?.disconnect();
      window.removeEventListener("resize", place);
      void browser.hide(id);
    };
  }, [address, browser, id, shown]);
  return { box, placed, shownOnce, still: resizing ? still : null };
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
  core,
  url,
  via: added,
  home = null,
  zoom = null,
  shown,
  onNavigated,
  onFocus = () => {},
  onZoom = () => {},
  grant = null,
  onGranted = () => {},
}: {
  readonly id: string;
  /** The permanent id of the core this page is connected to: the one that names `via`. */
  readonly core: string;
  readonly url: string;
  readonly via: string | null;
  /** The permanent id of the core whose own localhost the page is, from a link in one of its terminals. */
  readonly home?: string | null;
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
  const [forwarded, setForwarded] = useState<Forwarded | null>(null);
  const [forwardError, setForwardError] = useState<string | null>(null);
  const current = page?.url ?? url;
  const owner = useOwner(home);
  const via = added ?? (owner?.kind === "other" ? owner.name : null);
  const route = browserRoute(current, via);
  const loadUrl =
    forwarded !== null && forwarded.machine === via
      ? rewriteOrigin(current, forwarded.remoteOrigin, forwarded.localOrigin)
      : null;
  const body = loadUrl === null ? paneBody(current, via, browser !== null) : { kind: "page" as const };
  // Until it is known whose computer this is, a localhost page is neither loaded nor said to be out of reach.
  const waits = owner === null && browserRoute(current, "").kind === "remote-loopback";
  const loads = browser !== null && body.kind === "page" && !waits;
  const { box, placed, shownOnce, still } = useViewOverBox(id, loadUrl ?? current, shown && loads);
  useAgentGrant(browser, id, grant, placed, onGranted);
  const keys = useBrowserKeys(browser, id, loads, zoom, onZoom);
  const pageRef = useCommittedRef(page);
  const forwardedRef = useCommittedRef(forwarded);
  const viaRef = useCommittedRef(via);
  const placedRef = useCommittedRef(placed);
  const lastUrlRef = useRef(url);
  const mountedRef = useRef(true);
  const forwardSeqRef = useRef(0);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    if (url === lastUrlRef.current) return;
    lastUrlRef.current = url;
    if (url === pageRef.current?.url) return;
    setForwardError(null);
    const activeForward = forwardedRef.current;
    const parsed = URL.parse(url);
    const keepsForward =
      activeForward !== null &&
      activeForward.machine === viaRef.current &&
      parsed !== null &&
      parsed.origin === activeForward.remoteOrigin;
    const nextForward = keepsForward ? activeForward : null;
    if (activeForward !== null && !keepsForward) setForwarded(null);
    const rewritten =
      nextForward === null ? null : rewriteOrigin(url, nextForward.remoteOrigin, nextForward.localOrigin);
    const nextBody = rewritten === null ? paneBody(url, viaRef.current, browser !== null) : { kind: "page" as const };
    setTyped(shownAddress(url));
    if (nextBody.kind !== "page") {
      setPage(null);
      return;
    }
    setPage((prev) => (prev === null ? null : { ...prev, url }));
    if (browser !== null && (placedRef.current || shownOnce.current)) {
      void browser.command(id, { kind: "navigate", url: rewritten ?? url });
    }
  }, [browser, id, url, pageRef, forwardedRef, viaRef, placedRef, shownOnce]);
  useEffect(() => {
    if (loads) void browser.command(id, { kind: "zoom", factor: zoom ?? 1 });
  }, [browser, id, loads, zoom]);
  const navigated = useEffectEvent(onNavigated);
  useEffect(() => {
    if (browser === null) return undefined;
    // A load counts as it finishes (a count for the day, never its address).
    let loading = false;
    return browser.onState((state) => {
      if (state.id !== id) return;
      const valid = browsablePageUrl(state.url);
      const activeForward = forwardedRef.current;
      const remote =
        valid === null
          ? null
          : activeForward === null
            ? valid
            : (rewriteOrigin(valid, activeForward.localOrigin, activeForward.remoteOrigin) ?? valid);
      setPage((prev) => {
        const nextUrl = remote ?? prev?.url ?? lastUrlRef.current;
        if (nextUrl === "") return prev;
        return { ...state, url: nextUrl };
      });
      if (remote !== null) {
        if (document.activeElement !== keys.address.current) setTyped(shownAddress(remote));
        if (!state.loading) navigated(remote);
      }
      if (loading && !state.loading) trackBrowserLoad();
      loading = state.loading;
    });
  }, [browser, id, forwardedRef, keys.address]);
  const focus = useEffectEvent(onFocus);
  useEffect(() => browser?.onFocus?.((focused) => (focused === id ? focus() : undefined)), [browser, id]);
  usePageKeys(loads ? browser : null, id, onFocus, keys.run);
  useEffect(() => () => void browser?.close(id), [browser, id]);
  const go = (event: FormEvent): void => {
    event.preventDefault();
    const next = addressToUrl(typed);
    if (next === null) return;
    const forwardedTarget =
      forwarded !== null && forwarded.machine === via
        ? rewriteOrigin(next, forwarded.remoteOrigin, forwarded.localOrigin)
        : null;
    if (loads && forwardedTarget !== null) void browser.command(id, { kind: "navigate", url: forwardedTarget });
    else if (loads && browserRoute(next, via).kind === "direct")
      void browser.command(id, { kind: "navigate", url: next });
    else onNavigated(next);
  };
  const forwards = useForwards(body.kind === "needs-forward", core);
  const openForward = async (): Promise<void> => {
    if (body.kind !== "needs-forward") return;
    const bridge = remoteForwardBridge();
    if (bridge === null) return;
    const { machine, port } = body;
    const targetRemote = current;
    const remoteParsed = URL.parse(targetRemote);
    if (remoteParsed === null) return;
    const seq = ++forwardSeqRef.current;
    setForwardError(null);
    let answer: Awaited<ReturnType<typeof bridge.forward>>;
    try {
      answer = await bridge.forward(machine, port);
    } catch (error) {
      if (mountedRef.current && forwardSeqRef.current === seq) {
        setForwardError(error instanceof Error ? error.message : String(error));
      }
      return;
    }
    if ("refused" in answer) {
      if (mountedRef.current && forwardSeqRef.current === seq) {
        setForwardError(answer.refused || "Could not open mesh forward.");
      }
      return;
    }
    const target = forwardedUrl(targetRemote, machine, answer.localPort);
    const localParsed = target === null ? null : URL.parse(target);
    if (
      !mountedRef.current ||
      forwardSeqRef.current !== seq ||
      viaRef.current !== machine ||
      target === null ||
      localParsed === null
    ) {
      void bridge.close(machine, answer.localPort);
      return;
    }
    setForwarded({
      machine,
      remoteOrigin: remoteParsed.origin,
      localOrigin: localParsed.origin,
    });
    if (placedRef.current) await browser?.command(id, { kind: "navigate", url: target });
  };
  useEffect(() => {
    if (forwarded === null) return undefined;
    const bridge = remoteForwardBridge();
    if (bridge === null) return undefined;
    const localPort = Number(new URL(forwarded.localOrigin).port);
    return () => {
      void bridge.close(forwarded.machine, localPort);
    };
  }, [forwarded]);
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
      {waits ? (
        <div className="min-h-0 flex-1" />
      ) : body.kind !== "page" ? (
        <BrowserPlaceholder
          body={body}
          current={current}
          desktop={browser !== null}
          forwards={forwards}
          forwardError={forwardError}
          onForward={() => void openForward()}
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
              className="pointer-events-none absolute top-0 left-0 max-w-none"
            />
          )}
        </div>
      )}
    </section>
  );
}

type Owner = { readonly kind: "here" } | { readonly kind: "other"; readonly name: string };
const HERE: Owner = { kind: "here" };

/** Whether the core `home` runs on this computer, and else its machine's name; null until this computer has said. */
function useOwner(home: string | null): Owner | null {
  const { entries } = useMachinesContext();
  const [asked, setAsked] = useState<{ readonly home: string; readonly here: boolean } | null>(null);
  useEffect(() => {
    if (home === null) return undefined;
    let live = true;
    // undefined: a browser tab, or a shell that does not say which core is its own.
    const ask = async (): Promise<string | null | undefined> => remoteForwardBridge()?.computer();
    void ask()
      .catch(() => null)
      .then((core) => live && setAsked({ home, here: core === undefined || core === home }));
    return () => {
      live = false;
    };
  }, [home]);
  if (home === null) return HERE;
  if (asked?.home !== home) return null;
  return asked.here
    ? HERE
    : { kind: "other", name: entries.find((machine) => machine.core === home)?.name ?? "another computer" };
}

/** What the pane says instead of offering `Open through mesh`. */
const NO_FORWARD: Readonly<Record<Exclude<ForwardSupport, "yes">, string>> = {
  "not-yet": "Doriterm can't open another machine's localhost yet.",
  "no-answer": "Doriterm couldn't reach herdr-core on this computer, which would open this page.",
  "other-core": "Doriterm opens another machine's localhost only while it is connected to this computer.",
};

/** Whether `Open through mesh` can work here, asked for each pane that needs it, as the core can be updated meanwhile. */
function useForwards(needed: boolean, core: string): ForwardSupport | null {
  const [forwards, setForwards] = useState<ForwardSupport | null>(null);
  useEffect(() => {
    if (!needed) return undefined;
    let live = true;
    // A browser tab has no desktop app that could open a port.
    const ask = async (): Promise<ForwardSupport> => remoteForwardBridge()?.support(core) ?? "not-yet";
    void ask()
      .catch((): ForwardSupport => "no-answer")
      .then((support) => live && setForwards(support));
    return () => {
      live = false;
    };
  }, [core, needed]);
  return forwards;
}

function BrowserPlaceholder({
  body,
  current,
  desktop,
  forwards,
  forwardError,
  onForward,
}: {
  readonly body: Exclude<PaneBody, { kind: "page" }>;
  readonly current: string;
  readonly desktop: boolean;
  /** Whether another machine's port can be opened here; null until that is known. */
  readonly forwards: ForwardSupport | null;
  readonly forwardError: string | null;
  readonly onForward: () => void;
}) {
  if (body.kind === "needs-forward")
    return (
      <EmptyState
        icon={<Unplug aria-hidden />}
        title={`localhost:${body.port} on ${body.machine}`}
        // Nothing until it is known: neither a promise that is taken back nor a no that turns into a yes.
        {...(forwards === null
          ? {}
          : {
              description:
                forwards === "yes"
                  ? `Doriterm opens ${body.machine}'s localhost here through your encrypted mesh.`
                  : NO_FORWARD[forwards],
            })}
        actions={
          <>
            {forwards === "yes" ? (
              <Button variant="primary" onClick={onForward}>
                Open through mesh
              </Button>
            ) : null}
            <Button variant="secondary" onClick={() => void navigator.clipboard.writeText(current)}>
              Copy address
            </Button>
          </>
        }
      >
        {forwardError === null ? null : (
          <p role="alert" className="max-w-measure text-sm text-destructive">
            {forwardError}
          </p>
        )}
      </EmptyState>
    );
  if (body.kind === "blank")
    return (
      <EmptyState
        icon={<Globe aria-hidden />}
        title="Enter an address"
        description={
          !desktop
            ? "Pages open inside Doriterm in the desktop app; here one opens in a new tab."
            : "The page opens here."
        }
      />
    );
  return (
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
  );
}
