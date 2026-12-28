import { TransitionOrigin } from "@doriface/ui";
import { createRootRoute, createRoute, createRouter, lazyRouteComponent, Outlet } from "@tanstack/react-router";
import { type RefObject, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useBootSettled } from "./connection/boot-state.ts";
import { connectionStore } from "./connection/store.ts";
import { CrashScreen } from "./crash/crash-screen.tsx";
import { TerminalsOnScreen } from "./device/keep-awake.ts";
import { ActionsPaused } from "./keys/dispatcher.ts";
import { keyboardIsIdle, mayTakeFocus } from "./terminal/may-take-focus.ts";
import { capturePairingLink, restorePairingLink } from "./pair/link-capture.ts";
import { SettingsDialog, SettingsSheet } from "./settings/settings-dialog.tsx";
import { SettingsInDialog, useSettingsSheet } from "./settings/settings-presentation.ts";
import { useSettingsKeys } from "./settings/use-close-settings.ts";
import { preloadable } from "./routes/preloadable.tsx";
import { WorkspaceRoute } from "./routes/workspace-route.tsx";
import { guardedSessionStorage } from "./storage/guarded.ts";
import { firstQuestion } from "./telemetry/first-question.ts";
import { LoadingStatus } from "./terminal/loading-status.tsx";
import { RouteStack } from "./workspace/push-stack.tsx";
import { Background, usePresentation } from "./transitions/presentation.ts";
import { SourceView, useTransitionSources } from "./transitions/source.ts";

/** The question about diagnostics. Off the initial graph (budget B10): it pulls in the telemetry runtime, SDK and schema. */
export const consentGate = preloadable(() =>
  import("./telemetry/consent-gate.tsx").then((module) => module.consentGateOnceRead()),
);

function TelemetryConsentGate() {
  return (
    <Suspense fallback={null}>
      <consentGate.Component />
    </Suspense>
  );
}

/** A device with no machine that was never asked draws nothing before the question about diagnostics can come with it. */
function StartUp() {
  return useBootSettled(firstQuestion) ? (
    <Root />
  ) : (
    <LoadingStatus label="Starting Doriterm" text="Starting Doriterm…" className="h-dvh bg-background" />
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
  const { path, workspace } = usePresentation();
  const { active, source } = useTransitionSources();
  const settings = path === "/settings";
  const asSheet = useSettingsSheet();
  const sheet = settings && asSheet;
  // Moving the live frame between hosts is not another entry.
  const presented = useRef(false);
  const arrived = presented.current;
  useLayoutEffect(() => {
    presented.current = settings;
  }, [settings]);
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
        <TransitionOrigin value={source}>
          <Outlet />
        </TransitionOrigin>
        <TelemetryConsentGate />
      </>
    );
  }
  return (
    <TransitionOrigin value={source}>
      <TelemetryConsentGate />
      {settings ? <SettingsKeys /> : null}
      <RouteStack
        compact={workspace.compact}
        dialog={settings && !asSheet}
        sheet={
          sheet ? (
            <SettingsSheet arrived={arrived}>
              <SettingsSlot frame={frame} refocus={refocus} scroll={scroll} />
            </SettingsSheet>
          ) : null
        }
      >
        <Background value={workspace}>
          <ActionsPaused.Provider value={settings}>
            <TerminalsOnScreen.Provider value={!sheet}>
              <SourceView value={active}>
                <WorkspaceRoute />
              </SourceView>
            </TerminalsOnScreen.Provider>
          </ActionsPaused.Provider>
        </Background>
      </RouteStack>
      {/* After the workspace, so the dialog paints over its layers at the same modal level; what Settings portals to
          the body comes after #root and paints over the dialog. */}
      {settings && !asSheet ? (
        <SettingsDialog arrived={arrived}>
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
    </TransitionOrigin>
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

const root = createRootRoute({ component: StartUp });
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
restorePairingLink(guardedSessionStorage());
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
