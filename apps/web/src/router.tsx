import { MOTION, reducedMotion } from "@doriface/ui";
import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  useRouterState,
} from "@tanstack/react-router";
import {
  lazy,
  type RefObject,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { connectionStore } from "./connection/store.ts";
import { CrashScreen } from "./crash/crash-screen.tsx";
import { TerminalsOnScreen } from "./device/keep-awake.ts";
import { ActionsPaused } from "./keys/dispatcher.ts";
import { keyboardIsIdle, mayTakeFocus } from "./terminal/may-take-focus.ts";
import { capturePairingLink } from "./pair/link-capture.ts";
import { SettingsDialog, SettingsInDialog, SettingsSheet, useSettingsSheet } from "./settings/settings-dialog.tsx";
import { useSettingsKeys } from "./settings/use-close-settings.ts";
import { WorkspaceRoute } from "./routes/workspace-route.tsx";
import { motionsOf } from "./workspace/motion-target.ts";
import { COVERED_SHADE, PARALLAX, type PeekBack, PeekContext } from "./workspace/push-stack.tsx";

// Off the initial graph (budget B10): the gate pulls in the telemetry runtime, SDK, and schema.
const ConsentGate = lazy(() =>
  import("./telemetry/consent-gate.tsx").then((module) => ({ default: module.TelemetryConsentGate })),
);

function TelemetryConsentGate() {
  return (
    <Suspense fallback={null}>
      <ConsentGate />
    </Suspense>
  );
}

/** Where the settings body was scrolled to when its frame was taken out of the page, and which element scrolled. */
interface KeptScroll {
  readonly viewport: HTMLElement;
  readonly top: number;
}

/**
 * Where Settings shows: the sheet or the dialog. Settings renders into one frame of its own, which moves here, so a
 * resize across the breakpoint moves it instead of mounting it again: the open section, a key recording and anything
 * else under way survive the switch (#859). Focus inside it is put back after the move, and so is the settings body's
 * scroll offset (#1161).
 */
function SettingsSlot({
  frame,
  refocus,
  scroll,
}: {
  readonly frame: HTMLElement;
  readonly refocus: RefObject<HTMLElement | null>;
  readonly scroll: RefObject<KeptScroll | null>;
}) {
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    slot.current?.append(frame);
    const kept = scroll.current;
    scroll.current = null;
    // Taking the frame out of the page drops the offset of whatever scrolls in it, so the reader's place is put back
    // before the frame is painted in its other home (#1161). A viewport from an earlier Settings is gone with it, and
    // a fresh one starts at the top as it always has.
    if (kept !== null && frame.contains(kept.viewport)) kept.viewport.scrollTop = kept.top;
    const held = refocus.current;
    refocus.current = null;
    if (held !== null && frame.contains(held) && document.activeElement !== held) held.focus({ preventScroll: true });
    return () => {
      const active = document.activeElement;
      refocus.current = active instanceof HTMLElement && frame.contains(active) ? active : null;
      // Read before the frame leaves the page: once it is out, its viewport has forgotten where it was (#1161).
      const viewport = frame.querySelector<HTMLElement>('[data-slot="settings-body"]');
      scroll.current = viewport === null ? null : { viewport, top: viewport.scrollTop };
    };
  }, [frame, refocus, scroll]);
  return <div ref={slot} className="contents" />;
}

/**
 * The phone's Settings sheet is pushed over the workspace (DESIGN.md 6, Push): the real screen it covers moves a third of
 * the way off and dims under it for the length of the push, so the sheet never slides over an emptied page, and is
 * hidden once the push lands (#879). It is the screen itself, not a copy of it (#3090). Returns whether it is still
 * showing under the push, and how to end the push's cover at once (an edge swipe that starts while it still plays). The
 * sheet comes first in the page, so the screen sinks below it for that time.
 */
function useCoveredBySheet(
  sheet: boolean,
  workspace: RefObject<HTMLDivElement | null>,
): { readonly covering: boolean; readonly endCover: () => void } {
  const [covering, setCovering] = useState(false);
  const cover = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    const screen = workspace.current?.firstElementChild;
    if (!sheet || !(screen instanceof HTMLElement) || reducedMotion()) return undefined;
    if (!document.documentElement.hasAttribute("data-ready")) return undefined;
    setCovering(true);
    const over = Object.assign(document.createElement("div"), { inert: true });
    over.style.cssText = "position:absolute;inset:0;background:#000;pointer-events:none;z-index:2147483647;";
    screen.append(over);
    const slide = screen.animate([{ transform: "none" }, { transform: `translateX(${-PARALLAX * 100}%)` }], {
      ...MOTION.push,
      fill: "forwards",
    });
    over.animate([{ opacity: 0 }, { opacity: COVERED_SHADE }], { ...MOTION.push, fill: "forwards" });
    const end = (): void => {
      // Once only: the cancel below settles `finished` a microtask on, after a swipe may have sunk the screen again.
      if (cover.current !== end) return;
      cover.current = null;
      slide.cancel();
      over.remove();
      setCovering(false);
    };
    cover.current = end;
    slide.finished.then(end, end);
    return end;
  }, [sheet, workspace]);
  const endCover = useCallback(() => cover.current?.(), []);
  return { covering, endCover };
}

const workspaceScreen = (workspace: RefObject<HTMLDivElement | null>): HTMLElement | null => {
  const screen = workspace.current?.firstElementChild;
  return screen instanceof HTMLElement ? screen : null;
};

/**
 * Sinks the workspace's screen below the phone's Settings sheet exactly while it is drawn under it (the push's cover, an
 * edge swipe's peek), in the same commit that shows or hides it: a screen raised again a frame before it is hidden paints
 * over Settings for that frame, since the sheet comes first in the page.
 */
function useSunkUnderSheet(workspace: RefObject<HTMLDivElement | null>, sunk: boolean): void {
  useLayoutEffect(() => {
    const screen = workspaceScreen(workspace);
    if (screen === null) return;
    if (sunk) {
      screen.style.position = "relative";
      screen.style.zIndex = "-1";
    } else {
      screen.style.removeProperty("position");
      screen.style.removeProperty("z-index");
    }
  }, [workspace, sunk]);
}

/**
 * An edge swipe on the phone's Settings sheet shows the real workspace under it, as the screen stack shows the screen
 * under a swiped screen (DESIGN.md 6, Edge swipe): it is drawn again while the finger holds the sheet and slides in after
 * it, sunk below the sheet as under the push. Returns whether it shows, and the peek the sheet's swipe takes.
 */
function useSheetPeek(
  sheet: boolean,
  workspace: RefObject<HTMLDivElement | null>,
  endCover: () => void,
): { readonly peeking: boolean; readonly peek: PeekBack } {
  const [peeking, setPeeking] = useState(false);
  const peek = useMemo<PeekBack>(
    () => ({
      show: () => {
        const screen = workspaceScreen(workspace);
        if (screen === null) return null;
        // A swipe that starts while the sheet still arrives: the push's slide would hold the screen off the finger.
        endCover();
        flushSync(() => setPeeking(true));
        return screen;
      },
      hide: () => {
        const screen = workspaceScreen(workspace);
        if (screen !== null) motionsOf(screen).stop();
        setPeeking(false);
      },
    }),
    [workspace, endCover],
  );
  // Settings left by the swipe: the workspace is in view again, and the swipe's slide of it plays on to its end.
  useLayoutEffect(() => () => setPeeking(false), [sheet]);
  return { peeking, peek };
}

/** Settings' keys, held here for as long as Settings shows, including while its screen's chunk still loads (#3101). */
function SettingsKeys() {
  useSettingsKeys();
  return null;
}

/**
 * The workspace stays mounted under Settings, inert, so leaving Settings shows its terminals as they were: no pane
 * attaches again and replays its history (seconds over the relay), the scroll stays where it was, and the keyboard goes
 * back to the focused pane's terminal, as it did when the workspace mounted again. On a wide, tall enough screen Settings
 * is a dialog over the workspace, which stays in view and keeps drawing; on a phone, or a screen too short for the dialog,
 * it is a full-screen sheet and the workspace under it is hidden.
 */
function Root() {
  const path = useRouterState({ select: (state) => state.location.pathname });
  const settings = path === "/settings";
  const asSheet = useSettingsSheet();
  const sheet = settings && asSheet;
  const workspace = useRef<HTMLDivElement>(null);
  const { covering, endCover } = useCoveredBySheet(sheet, workspace);
  const { peeking, peek } = useSheetPeek(sheet, workspace, endCover);
  useSunkUnderSheet(workspace, sheet && (covering || peeking));
  const [frame] = useState(() => Object.assign(document.createElement("div"), { className: "h-full" }));
  const refocus = useRef<HTMLElement | null>(null);
  const scroll = useRef<KeptScroll | null>(null);
  // What the slot kept is for a move between the sheet and the dialog, which mounts the slot again in the same commit.
  // Once Settings closes nothing reads it, and holding it would keep the closed Settings' whole tree alive (B12). The
  // frame leaves the closed slot too: it would otherwise hold the closed dialog's or sheet's shell as its parent until
  // the next open moves it.
  useLayoutEffect(() => {
    if (settings) return;
    scroll.current = null;
    refocus.current = null;
    frame.remove();
  }, [frame, settings]);
  useEffect(() => {
    if (path !== "/") return;
    // Back at the workspace while a reconnect waits out its back-off: try now, not up to 10 s on (#403).
    connectionStore.retryNow();
    const input = document.querySelector<HTMLElement>('[data-focused="true"] [data-terminal] textarea');
    const terminal = input?.closest<HTMLElement>("[data-terminal]");
    if (input && terminal && mayTakeFocus(terminal) && keyboardIsIdle(terminal)) input.focus({ preventScroll: true });
  }, [path]);
  if (path !== "/" && !settings) {
    return (
      <>
        <Outlet />
        <TelemetryConsentGate />
      </>
    );
  }
  return (
    <>
      <TelemetryConsentGate />
      {settings ? <SettingsKeys /> : null}
      {sheet ? (
        <PeekContext value={peek}>
          <SettingsSheet>
            <SettingsSlot frame={frame} refocus={refocus} scroll={scroll} />
          </SettingsSheet>
        </PeekContext>
      ) : null}
      {/* The view on screen is #root's first child: the desktop window waits for `#root > *` to paint, and the
          workspace kept under the phone's sheet is invisible, so it must not come first there. Under the sheet every
          element is hidden, not only the wrapper: visibility is inherited, so a part that reveals itself (a touch
          screen's row actions) would otherwise be drawn over Settings, which paints after it in no layer of its own
          (#879). */}
      {/* Under the dialog the workspace stays in view but out of reach: inert, and hidden from assistive tech, so only
          the dialog is read (aria-modal). */}
      <div
        data-workspace
        ref={workspace}
        className={sheet && !covering && !peeking ? "invisible contents [&_*]:invisible!" : "contents"}
        inert={settings}
        aria-hidden={settings || undefined}
      >
        <ActionsPaused.Provider value={settings}>
          <TerminalsOnScreen.Provider value={!sheet}>
            <WorkspaceRoute />
          </TerminalsOnScreen.Provider>
        </ActionsPaused.Provider>
      </div>
      {/* After the workspace, so the dialog paints over its layers at the same modal level; what Settings portals to
          the body comes after #root and paints over the dialog. */}
      {settings && !asSheet ? (
        <SettingsDialog>
          <SettingsSlot frame={frame} refocus={refocus} scroll={scroll} />
        </SettingsDialog>
      ) : null}
      {settings
        ? createPortal(
            <SettingsInDialog value={!asSheet}>
              <Outlet />
            </SettingsInDialog>,
            frame,
          )
        : null}
    </>
  );
}

/**
 * The screens a first paint never shows load as chunks of their own, so the workspace's first screen waits for none of
 * their code (#3091). A navigation to one waits for its chunk before it commits (the router loads a lazy component as
 * part of the route), so Settings never slides in empty. The service worker precaches every chunk of the build, so on
 * an installed app that wait reads from the local cache.
 */
const SCREENS = {
  pair: lazyRouteComponent(() => import("./routes/pair-route.tsx"), "PairRoute"),
  perf: lazyRouteComponent(() => import("./routes/perf-route.tsx"), "PerfRoute"),
  join: lazyRouteComponent(() => import("./pair/join-landing.tsx"), "JoinLanding"),
  settings: lazyRouteComponent(() => import("./routes/settings-route.tsx"), "SettingsRoute"),
};

const root = createRootRoute({ component: Root });
const routes = [
  createRoute({ getParentRoute: () => root, path: "/", component: () => null }),
  createRoute({ getParentRoute: () => root, path: "/pair", component: SCREENS.pair }),
  createRoute({ getParentRoute: () => root, path: "/perf", component: SCREENS.perf }),
  createRoute({ getParentRoute: () => root, path: "/join", component: SCREENS.join }),
  createRoute({ getParentRoute: () => root, path: "/settings", component: SCREENS.settings }),
];

// The router reads the URL once, here, and main.tsx renders and dials out only after this module has run: a pairing
// link leaves the address bar and the history first. A link opened later on the same page arrives as a hashchange.
capturePairingLink();
addEventListener("hashchange", () => capturePairingLink());

// A screen that throws while it renders shows the crash screen with Try again, instead of the router's bare fallback.
export const router = createRouter({
  routeTree: root.addChildren(routes),
  defaultErrorComponent: ({ error, reset }) => <CrashScreen error={error} onRetry={reset} />,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
