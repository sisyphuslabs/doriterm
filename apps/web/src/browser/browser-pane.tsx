import type { JsonObject } from "@doriface/protocol";
import { withWaits, type BrowserEndpoint } from "@doriface/protocol/panels";
import { Button, EmptyState, useCommittedRef } from "@doriface/ui";
import { Globe, Unplug } from "lucide-react";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react";
import { type ForwardSupport, openTerminalLink, remoteForwardBridge } from "../desktop/bridge.ts";
import { BrowserBar } from "./browser-bar.tsx";
import { addressToUrl, desktopBrowser, shownAddress, type PageState } from "./browser-bridge.ts";
import { browserRoute, forwardedUrl, localhostOf, paneBody, type PaneBody } from "./browser-route.ts";
import { APP_INSTANCE, useAgentGrant, type PaneGrant } from "./use-agent-grant.ts";
import { handedTurns, isEnded, keptClosed, pageOpened } from "./handed-turns.ts";
import { useValue } from "../storage/value-store.ts";
import { isPaneResizing, onPaneResizing, usePaneResizing } from "../layout/pane-resizing.ts";
import { placementOf, ViewPlacer } from "./view-placement.ts";
import { usePageKeys } from "./use-page-keys.ts";
import { useBrowserKeys } from "./use-browser-keys.ts";
import { PageFindBar } from "./page-find-bar.tsx";
import type { EditHold } from "./page-handover.tsx";
import { useMachinesContext } from "../roster/use-machines.ts";
import { trackBrowserLoad } from "../telemetry/track.ts";

/** A sign-in often ends on an address with a code in it, and the layout can be read by every agent. */
const withoutQuery = (url: string): string => {
  const page = URL.parse(url);
  return page === null ? url : page.origin + page.pathname;
};

const PageHandover = lazy(() => import("./page-handover.tsx"));

/** The page as it looked when a drag began, at the box width it was captured at. */
interface Still {
  readonly src: string;
  readonly width: number;
}

/**
 * A dialog, menu or popover open over the page, an agent's question (folded away it covers nothing), or a pane, tab or
 * agent dragged over the panes with its drop preview: a native view would draw over it, so the view steps aside.
 */
const overlayOpen = (): boolean =>
  document.querySelector(
    'dialog[open][aria-modal="true"],[role="dialog"], [role="menu"], [role="listbox"], [data-slot="popover"], [data-ask], [data-pane-dragging]',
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
  // The desktop app makes the view at the address of its first show and ignores later ones, which go through `navigate`.
  // So a show names the address on screen now: the pane may have begun at one it never loads (blank, or another
  // machine's localhost, which this computer would answer with its own).
  const address = useCommittedRef(url);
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
        else void browser.show(id, address.current, placement.box).then(() => live && setPlaced(true));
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
      attributeFilter: ["role", "hidden", "open", "aria-modal"],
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
  core,
  url,
  via: added,
  home = null,
  zoom = null,
  shown,
  onNavigated: saveAddress,
  onFocus = () => {},
  onZoom = () => {},
  grant = null,
  onGranted = () => {},
  given = null,
  editHold,
  onTurn,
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
  /** Keeps the page's address; with `home`, also whose localhost it is now: a core's id, or null for nobody's. */
  readonly onNavigated: (url: string, home?: string | null) => void;
  readonly onFocus?: () => void;
  /** The page zoom a zoom key asks for (#3449), kept in the pane's props as `zoom`. */
  readonly onZoom?: (factor: number) => void;
  /** An agent's request to drive this page (#3207): the pane answers it; its frame says who drives it, as for any pane. */
  readonly grant?: PaneGrant | null;
  readonly onGranted?: (key: string, endpoint: BrowserEndpoint) => void;
  /** An agent's hand-over of this page to the person, as the pane's hold carries it (#5510). */
  readonly given?: JsonObject | null;
  readonly editHold?: EditHold;
  /** Told whether the person has the page, for the pane's header. */
  readonly onTurn?: ((yours: boolean) => void) | undefined;
}) {
  const browser = useMemo(() => desktopBrowser(), []);
  // The desktop app keeps the turn: a hold written over or gone meanwhile does not end it, only the person's press does.
  const kept = useValue(handedTurns);
  const turn = kept.turns.find((each) => each.pane === id) ?? null;
  // Of several desktop apps that show this pane, only the one that served the agent has the page it hands over. An app
  // older than the hand-over cannot take one: the agent then hears that nobody was asked.
  const asked =
    given !== null &&
    (given["app"] === undefined || given["app"] === APP_INSTANCE) &&
    !isEnded(id, given["id"]) &&
    browser?.handOver !== undefined;
  const handed: JsonObject | null = turn !== null ? { ...turn } : asked ? given : null;
  const away = handed !== null;
  // Drawn on after Give back: the strip leaves by itself and then draws nothing.
  const [strip, setStrip] = useState(handed);
  if (handed !== null && handed["id"] !== strip?.["id"]) setStrip(handed);
  const yours = turn !== null;
  useLayoutEffect(() => onTurn?.(yours), [onTurn, yours]);
  const edit = useCommittedRef(editHold);
  useEffect(() => {
    if (browser === null) return undefined;
    return pageOpened(id, (change) => edit.current?.(change) ?? Promise.resolve());
  }, [browser, edit, id]);
  // Told again where another program wrote over it.
  const untold = grant !== null && grant.answeredBy === null && grant.waits !== true;
  const refused = untold && keptClosed(kept) ? grant.key : null;
  useEffect(() => {
    if (refused !== null) void edit.current?.((ui, address) => withWaits(ui, address, refused));
  }, [edit, refused]);
  // Any agent can read the layout, so where the person goes meanwhile is saved only once they give the page back.
  const unsaved = useRef<Parameters<typeof saveAddress> | null>(null);
  const onNavigated = useCallback(
    (...address: Parameters<typeof saveAddress>): void => {
      // The page the person ended on is told again whenever its view moves; the layout has it without its query.
      if (!away && address[0] !== unsaved.current?.[0]) saveAddress(...address);
      else if (address[0] !== "") unsaved.current = address;
    },
    [saveAddress, away],
  );
  const saveNow = useEffectEvent(() => {
    if (unsaved.current !== null) saveAddress(withoutQuery(unsaved.current[0]), unsaved.current[1]);
  });
  useEffect(() => {
    if (!yours) return undefined;
    return () => saveNow();
  }, [yours]);
  const [page, setPage] = useState<PageState | null>(null);
  const [typed, setTyped] = useState(() => shownAddress(url));
  const [forwarded, setForwarded] = useState<{ readonly remote: string; readonly local: string } | null>(null);
  const current = page?.url ?? url;
  const { owner, typedHere } = useOwner(home);
  const via = added ?? (owner?.kind === "other" ? owner.name : null);
  const route = browserRoute(current, via);
  const loadUrl = forwarded?.remote === current ? forwarded.local : null;
  const body = loadUrl === null ? paneBody(current, via, browser !== null) : { kind: "page" as const };
  // Until it is known whose computer this is, a localhost page is neither loaded nor said to be out of reach.
  const waits = owner === null && browserRoute(current, "").kind === "remote-loopback";
  const loads = browser !== null && body.kind === "page" && !waits;
  const { box, placed, still } = useViewOverBox(id, loadUrl ?? current, shown && loads);
  // The desktop app refuses this too, once it knows of the turn again after a restart.
  useAgentGrant(browser, id, away ? null : grant, placed, onGranted);
  useEffect(() => {
    if (loads) void browser.command(id, { kind: "zoom", factor: zoom ?? 1 });
  }, [browser, id, loads, zoom]);
  useEffect(() => {
    if (browser === null) return undefined;
    // A load counts as it finishes (a count for the day, never its address).
    let loading = false;
    return browser.onState((state) => {
      // The new view for the person has no address until its load begins; the pane keeps the one it is loading.
      if (state.id !== id || (state.loading && state.url === "")) return;
      const remote = forwarded?.local === state.url ? forwarded.remote : state.url;
      setPage({ ...state, url: remote });
      setTyped(shownAddress(remote));
      if (!state.loading) onNavigated(remote);
      if (loading && !state.loading) trackBrowserLoad();
      loading = state.loading;
    });
  }, [browser, forwarded, id, onNavigated]);
  const focus = useEffectEvent(onFocus);
  useEffect(() => browser?.onFocus?.((focused) => (focused === id ? focus() : undefined)), [browser, id]);
  const keys = useBrowserKeys(browser, id, loads, zoom, onZoom);
  usePageKeys(loads ? browser : null, id, onFocus, keys.run);
  useEffect(() => () => void browser?.close(id), [browser, id]);
  /** Counts what was submitted: an address that waited gives way to one submitted after it. */
  const submits = useRef(0);
  const go = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const next = addressToUrl(typed);
    if (next === null) return;
    const submitted = (submits.current += 1);
    // From a localhost another port is still its owner's; from any other page it is the computer's it is typed on. That
    // is known before the address is saved: another computer showing this pane would open its own meanwhile.
    const owned = home !== null || added !== null;
    const mine = localhostOf(next) !== null && !(owned && localhostOf(current) !== null);
    if (mine) {
      const here = await typedHere();
      if (submitted !== submits.current) return;
      if (here !== null || owned) onNavigated(next, here);
    }
    const direct = mine || browserRoute(next, via).kind === "direct";
    if (loads && direct) void browser.command(id, { kind: "navigate", url: next });
    else onNavigated(next);
  };
  const forwards = useForwards(body.kind === "needs-forward", core);
  const openForward = async (): Promise<void> => {
    if (body.kind !== "needs-forward") return;
    const bridge = remoteForwardBridge();
    if (bridge === null) return;
    const answer = await bridge.forward(body.machine, body.port);
    if ("refused" in answer) return;
    const target = forwardedUrl(current, body.machine, answer.localPort);
    if (target === null) return;
    setForwarded({ remote: current, local: target });
    await browser?.command(id, { kind: "navigate", url: target });
  };
  useEffect(() => {
    if (forwarded === null) return undefined;
    const bridge = remoteForwardBridge();
    if (bridge === null) return undefined;
    const remote = browserRoute(forwarded.remote, via);
    if (remote.kind !== "remote-loopback") return undefined;
    return () => {
      void bridge.close(remote.machine, Number(new URL(forwarded.local).port));
    };
  }, [forwarded, via]);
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
        onSubmit={(event) => void go(event)}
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
      {browser !== null && strip !== null && placed && editHold !== undefined ? (
        <Suspense>
          <PageHandover
            key={String(strip["id"])}
            browser={browser}
            id={id}
            given={handed ?? strip}
            asks={away}
            turn={yours}
            address={current}
            editHold={editHold}
          />
        </Suspense>
      ) : null}
      {waits ? (
        <div className="min-h-0 flex-1" />
      ) : body.kind !== "page" ? (
        <BrowserPlaceholder
          body={body}
          current={current}
          desktop={browser !== null}
          forwards={forwards}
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

/** How long a typed address waits for this computer's core to name itself; past it the address names no computer. */
const OWN_CORE_MS = 1_000;

type Owner = { readonly kind: "here" } | { readonly kind: "other"; readonly name: string };
const HERE: Owner = { kind: "here" };

/**
 * `owner`: whether the core `home` runs on this computer, and else its machine's name; null until this computer has
 * said. `typedHere`: this computer's core, for an address typed on it to name; null where none can be told (a browser
 * tab, no core running), so that address names no computer, as those saved before did (#5143).
 */
function useOwner(home: string | null): {
  readonly owner: Owner | null;
  readonly typedHere: () => Promise<string | null>;
} {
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
  const typedHere = async (): Promise<string | null> => {
    const asking = remoteForwardBridge()?.computer() ?? Promise.resolve(null);
    const late = Promise.withResolvers<null>();
    const timer = setTimeout(() => late.resolve(null), OWN_CORE_MS);
    const core = (await Promise.race([asking.catch(() => null), late.promise])) ?? null;
    clearTimeout(timer);
    // Answered already for the pane this address is about to be saved in, so its page is not taken down to ask again.
    if (core !== null) setAsked({ home: core, here: true });
    return core;
  };
  if (home === null) return { owner: HERE, typedHere };
  if (asked?.home !== home) return { owner: null, typedHere };
  const other = entries.find((machine) => machine.core === home)?.name ?? "another computer";
  return { owner: asked.here ? HERE : { kind: "other", name: other }, typedHere };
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
  onForward,
}: {
  readonly body: Exclude<PaneBody, { kind: "page" }>;
  readonly current: string;
  readonly desktop: boolean;
  /** Whether another machine's port can be opened here; null until that is known. */
  readonly forwards: ForwardSupport | null;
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
      />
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
