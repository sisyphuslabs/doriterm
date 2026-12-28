import type { Terminal } from "@doriface/protocol";
import { IconButton, MOTION, SidebarFooter, SidebarFooterItem, cn } from "@doriface/ui";
import { Link } from "@tanstack/react-router";
import { reachableMachines } from "../devices/devices-model.ts";
import { useCutOff } from "../roster/line-wait.ts";
import { MonitorSmartphone, PanelLeftOpen, Plus, Search, Settings } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { useAppearance } from "../appearance/appearance.ts";
import { RegionBoundary } from "../crash/region-boundary.tsx";
import { useActionKeys } from "../keys/use-action-keys.ts";
import { usePendingUpdate } from "../update/update-store.ts";
import { SidebarLists } from "./agent-lists.tsx";
import { DEFAULT_SIDEBAR_WIDTH, MIN_SIDEBAR_WIDTH, SIDEBAR_BRAND_RESERVE, SIDEBAR_ICON_RESERVE } from "./layout.ts";
import { useSidebarSize } from "./layout-store.ts";
import { RovingLists } from "./roving-lists.tsx";
import { SidebarEdge } from "./sidebar-edge.tsx";
import { SidebarFilterField } from "./sidebar-filter-field.tsx";
import { useSidebarFilter } from "./sidebar-filter-store.ts";
import { RAIL_STEP } from "./sidebar-split.tsx";
import { BRAND_BUTTON, BrandLogo } from "./titlebar-brand.tsx";
import { useMachinesContext } from "../roster/use-machines.ts";
import { type LeaveMotion, useLeaveMotion } from "./leave-motion.ts";
import { setSidebarMoving } from "./sidebar-moving.ts";
import { SIDEBAR_BRAND_HIDE_KEYFRAMES } from "./use-sidebar-slide.ts";
import { currentWidthTier, useWidthTier } from "../layout/width-tier.ts";

/** Hidden by its toggle on a wide screen (no sidebar left, not a tier change): slides out beneath the titlebar shield (#3586). */
const hiddenByToggle = (): boolean =>
  currentWidthTier() === "wide" && document.querySelector('aside[aria-label="Workspace"]') === null;
const SLIDE_OUT: LeaveMotion = {
  keyframes: [{ transform: "none" }, { transform: "translateX(-100%)" }],
  timing: () => MOTION.layout,
  zIndex: 5,
  tag: "sidebar",
  onPlay: (ghost, timing) => {
    ghost
      .querySelector<HTMLElement>("[data-sidebar-brand]")
      ?.animate(SIDEBAR_BRAND_HIDE_KEYFRAMES, { duration: timing.duration, easing: "linear", fill: "forwards" });
  },
};

export interface SidebarProps {
  readonly target?: string | undefined;
  readonly terminals: readonly Terminal[];
  readonly active: string | null;
  readonly onOpen: (address: string) => void;
  readonly onPalette: () => void;
  /** Overrides the stored rail preference when given. */
  readonly rail?: boolean;
  /** Called by the rail's Expand sidebar item instead of clearing the stored rail preference. */
  readonly onExpand?: () => void;
  /** Renders as a fixed-width overlay drawer: never a rail and without a resize edge. */
  readonly drawer?: boolean;
}

/** Until it is measured, the rail's width on the web (--sidebar-rail-width, 2.75rem). */
const RAIL_PX = 44;

export function Sidebar({
  target,
  terminals,
  active,
  onOpen,
  onPalette,
  rail: railProp,
  onExpand,
  drawer = false,
}: SidebarProps) {
  const paletteKeys = useActionKeys("app.palette");
  const { showWordmark } = useAppearance();
  const filter = useSidebarFilter();
  const [{ sidebarWidth, rail: storedRail }, setSize] = useSidebarSize();
  const rail = drawer ? false : (railProp ?? storedRail);
  // The rail has no room for the field: its rows are not filtered either.
  const query = rail ? "" : filter.query;
  const { aside, style, className, railPx, setDragging } = useSidebarGeometry({
    drawer,
    rail,
    sidebarWidth,
    showWordmark,
  });
  return (
    <aside
      id={target}
      ref={aside}
      aria-label="Workspace"
      data-rail={rail || undefined}
      // The docked sidebar is where the desktop's system material shows (#3459 U7); the drawer floats over content.
      data-window-material={drawer ? undefined : true}
      style={style}
      className={className}
    >
      <div
        data-titlebar
        className={cn(
          "flex h-(--tabbar-height) shrink-0 items-center gap-1",
          // The shell's sidebar toggle sits at the start of this row (#415); the app icon and title follow it.
          rail ? "justify-center" : "pr-2 pl-(--titlebar-leading)",
        )}
      >
        {rail ? null : (
          <div data-sidebar-brand className="flex min-w-0 flex-1 items-center gap-1">
            {/* herdr-app's titlebar: a 16 px app icon, then the name 11 px after it, 14 px semibold. */}
            <div className="flex min-w-0 flex-1 items-center gap-2.75">
              <BrandLogo />
              {showWordmark ? (
                <span className="shrink-0 whitespace-nowrap text-base font-semibold text-sidebar-foreground">
                  Doriterm
                </span>
              ) : null}
            </div>
            <IconButton
              label="Command palette"
              {...(paletteKeys === undefined ? {} : { keys: paletteKeys })}
              icon={<Search />}
              onClick={onPalette}
              className={BRAND_BUTTON}
            />
          </div>
        )}
      </div>
      {rail ? null : <SidebarFilterField />}
      <RegionBoundary
        region="sidebar"
        title="The sidebar could not be drawn"
        detail="Your terminals keep running and take input."
      >
        <RovingLists className="flex min-h-0 flex-1 flex-col">
          <SidebarLists terminals={terminals} active={active} onOpen={onOpen} rail={rail} query={query} />
        </RovingLists>
      </RegionBoundary>
      <WorkspaceFooter rail={rail} onExpand={onExpand ?? (() => setSize({ rail: false }))} />
      {drawer || railProp !== undefined ? null : (
        <SidebarEdge
          width={sidebarWidth}
          rail={rail}
          railWidth={railPx}
          showWordmark={showWordmark}
          onChange={setSize}
          onDragging={setDragging}
        />
      )}
    </aside>
  );
}

function useSidebarGeometry({
  drawer,
  rail,
  sidebarWidth,
  showWordmark,
}: {
  readonly drawer: boolean;
  readonly rail: boolean;
  readonly sidebarWidth: number;
  readonly showWordmark: boolean;
}) {
  const [dragging, setDragging] = useState(false);
  // A window resize plays no motion: the rail a tier change brings (an iPad's Split View, a window's edge) takes its width
  // at once, so the terminal beside it refits once instead of following the width a frame at a time (#3459 P1). The
  // person's own toggle still slides.
  const tier = useWidthTier();
  const [drawnTier, setDrawnTier] = useState(tier);
  const tierChanging = drawnTier !== tier;
  const aside = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!tierChanging) return;
    // React can run this effect before the browser resolves the new width. Commit the transition-free style first,
    // or restoring width transitions here can animate the rail back to full width and refit the PTY on every frame.
    if (aside.current !== null) void getComputedStyle(aside.current).transitionProperty;
    setDrawnTier(tier);
  }, [tier, tierChanging]);
  useLeaveMotion(aside, SLIDE_OUT, () => !drawer && hiddenByToggle());
  useRailMotion(aside, rail, !drawer && !dragging && !tierChanging);
  const [railPx, setRailPx] = useState(RAIL_PX);
  useLayoutEffect(() => {
    if (rail && aside.current !== null) setRailPx(Math.round(aside.current.getBoundingClientRect().width));
  }, [rail]);
  // A width the person dragged to wins over --sidebar-width; the default leaves the token in charge.
  // Keep enough width past the macOS traffic-light + toggle safe zone so the wordmark never clips (#3586).
  const brandReserve = showWordmark ? SIDEBAR_BRAND_RESERVE : SIDEBAR_ICON_RESERVE;
  const style: CSSProperties | undefined =
    drawer || rail
      ? undefined
      : {
          minWidth: `max(${MIN_SIDEBAR_WIDTH}px, calc(var(--titlebar-leading) + ${brandReserve}px))`,
          ...(sidebarWidth === DEFAULT_SIDEBAR_WIDTH ? {} : { width: `${sidebarWidth}px` }),
        };
  const className = cn(
    "motion-arrive relative flex shrink-0 flex-col border-r border-sidebar-border bg-sidebar [--arrive-from:none]",
    drawer
      ? "h-full w-(--sidebar-drawer-width)"
      : rail
        ? cn("w-(--sidebar-rail-width)", RAIL_STEP)
        : "w-(--sidebar-width)",
    // One transition list: the arrival's opacity and transform (motion-arrive) and, unless a drag or a tier change is
    // under way, the width.
    dragging || tierChanging
      ? "transition-[opacity,transform] duration-(--duration-standard) ease-out"
      : "transition-[width,opacity,transform] duration-(--duration-standard) ease-out",
    "motion-reduce:transition-none motion-reduce:duration-0",
  );
  return { aside, railPx, style, className, setDragging };
}

// A rapid reversal cancels the previous width transition after its replacement has started.
// Only the transition that pinned the terminal grid may release it (#3586).
function useRailMotion(aside: RefObject<HTMLElement | null>, rail: boolean, enabled: boolean) {
  const previous = useRef(rail);
  useLayoutEffect(() => {
    const changed = previous.current !== rail;
    previous.current = rail;
    if (!changed || !enabled) return;
    const width = aside.current
      ?.getAnimations()
      .find((animation) => animation instanceof CSSTransition && animation.transitionProperty === "width");
    if (!width) return;
    setSidebarMoving(width, true);
    const release = () => setSidebarMoving(width, false);
    width.addEventListener("finish", release);
    width.addEventListener("cancel", release);
    return () => {
      width.removeEventListener("finish", release);
      width.removeEventListener("cancel", release);
      release();
    };
  }, [aside, rail, enabled]);
}

function WorkspaceFooter({ rail, onExpand }: { readonly rail: boolean; readonly onExpand: () => void }) {
  const machines = useMachinesContext();
  const cutOff = useCutOff();
  const update = usePendingUpdate();
  return (
    <SidebarFooter rail={rail}>
      {rail ? (
        <SidebarFooterItem rail icon={<PanelLeftOpen aria-hidden />} label="Expand sidebar" onClick={onExpand} />
      ) : null}
      <SidebarFooterItem
        rail={rail}
        icon={<MonitorSmartphone aria-hidden />}
        label="Devices"
        {...(machines.machinesListed ? { count: reachableMachines(machines.entries, cutOff) } : {})}
        {...(machines.openDevices === undefined ? { disabled: true } : { onClick: machines.openDevices })}
      />
      <SidebarFooterItem
        rail={rail}
        icon={<Settings aria-hidden />}
        label="Settings"
        {...(update === null ? {} : { dot: "update ready" })}
        render={<Link to="/settings" />}
      />
      <SidebarFooterItem
        rail={rail}
        icon={<Plus aria-hidden />}
        label="Connect a device"
        onClick={() => machines.openConnect()}
      />
    </SidebarFooter>
  );
}
