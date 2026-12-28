import { MenuCaption, MenuItem, PointMenu, useCommittedRef } from "@doriface/ui";
import type { HcConnection } from "@doriface/client";
import type { WTerm } from "@wterm/react";
import { Copy, ExternalLink, FileText } from "lucide-react";
import { use, useEffect, useMemo, useRef, useState } from "react";
import { answersFromAnotherMachine } from "../approval/answerer.ts";
import { localhostOf } from "../browser/browser-route.ts";
import { machineName } from "../connection/attached-name.ts";
import { openTerminalLink } from "../desktop/bridge.ts";
import { trackFeatureUsed } from "../telemetry/track.ts";
import { desktopBrowser } from "../browser/browser-bridge.ts";
import { linkKind, linkTargetStore, usableTarget } from "../links/link-targets.ts";
import { isFile } from "../viewer/read-file.ts";
import { machineOf } from "../workspace/model.ts";
import { useMachinesContext } from "../roster/use-machines.ts";
import { LiveTerminalsContext } from "../roster/live-terminals.ts";
import { isBrowsing } from "./browse-mode.ts";
import { confirmed, FileChecks } from "./file-links.ts";
import { type CellAt, type CellSource, linkAt, showsOtherTarget, type TerminalLink } from "./links.ts";

/** The key that makes a click open a link, as in Ghostty: Cmd on a Mac, Ctrl elsewhere. */
const opensLinks = (event: MouseEvent | KeyboardEvent): boolean =>
  navigator.platform.startsWith("Mac") ? event.metaKey : event.ctrlKey;

/** The cell under a point, from the grid's own geometry: rows above the grid are the scrollback, row 0 the oldest kept. */
function cellAt(wt: WTerm, x: number, y: number): CellAt | null {
  const bridge = wt.bridge;
  const grid = wt.element.querySelector<HTMLElement>(".term-row:not(.term-scrollback-row)");
  if (bridge === null || grid === null) return null;
  const box = grid.getBoundingClientRect();
  const cellWidth = parseFloat(getComputedStyle(wt.element).getPropertyValue("--term-cell-width")) || 0;
  if (cellWidth <= 0 || box.height <= 0) return null;
  const col = Math.floor((x - box.left) / cellWidth);
  if (col < 0 || col >= wt.cols) return null;
  const row = bridge.getScrollbackCount() + Math.floor((y - box.top) / box.height);
  return { row, col };
}

/** The link under a point, or null; a pointer on the second half of a wide glyph reads the glyph's own cell. */
function linkUnder(wt: WTerm, x: number, y: number): TerminalLink | null {
  const bridge = wt.bridge;
  const at = cellAt(wt, x, y);
  if (bridge === null || at === null) return null;
  const core: CellSource = bridge;
  return linkAt(core, at) ?? (at.col > 0 ? linkAt(core, { row: at.row, col: at.col - 1 }) : null);
}

/** Where each run of a link is drawn, relative to the terminal's wrapper, to underline it. */
function underlines(wt: WTerm, link: TerminalLink): { left: number; top: number; width: number }[] {
  const bridge = wt.bridge;
  const grid = wt.element.querySelector<HTMLElement>(".term-row:not(.term-scrollback-row)");
  const wrapper = wt.element.parentElement;
  if (bridge === null || grid === null || wrapper === null) return [];
  const box = grid.getBoundingClientRect();
  const origin = wrapper.getBoundingClientRect();
  const cellWidth = parseFloat(getComputedStyle(wt.element).getPropertyValue("--term-cell-width")) || 0;
  const history = bridge.getScrollbackCount();
  return link.runs.map((run) => ({
    left: box.left - origin.left + run.start * cellWidth,
    top: box.top - origin.top + (run.row - history + 1) * box.height - 2,
    width: (run.end - run.start) * cellWidth,
  }));
}

interface Hover {
  readonly link: TerminalLink;
  readonly lines: readonly { readonly left: number; readonly top: number; readonly width: number }[];
}

interface Offer {
  readonly link: TerminalLink;
  readonly x: number;
  readonly y: number;
  /** Set for a tap: where the terminal ends, since the keys a phone draws below it must stay in reach. */
  readonly bottom?: number;
}

/** The machine a localhost link belongs to and its address there; null for this device's own, and for any other link. */
function elsewhere(
  link: TerminalLink,
  connection: HcConnection,
  machine: string | null,
): { page: string; on: string } | null {
  const page = link.href === null ? null : localhostOf(link.href);
  if (page === null || (machine === null && answersFromAnotherMachine(connection) !== true)) return null;
  return { page, on: machine ?? machineName(connection) };
}

/**
 * Terminal links (#296), detected on this device from the cells, so they work the same over the relay as on
 * loopback. Holding Cmd (Ctrl elsewhere) underlines the link under the pointer, and a click with it opens the link in a
 * new tab (the system browser in the desktop app). A tap on a link on a touch screen offers Open and Copy. A link
 * whose text is not its target, or one whose scheme may not open, shows its real target in that menu instead of
 * opening. Plain clicks, selection and mouse reporting to the program are untouched. A relative file path is a link
 * only once the core says a file is there, from the terminal's working folder as it reports it (#3205).
 */
export function TerminalLinks({
  wt,
  address,
  connection,
}: {
  readonly wt: WTerm;
  readonly address: string;
  readonly connection: HcConnection;
}) {
  const { openFile, openUrl } = useMachinesContext();
  const machine = machineOf(address) ?? null;
  const liveRef = useCommittedRef(use(LiveTerminalsContext));
  const checks = useMemo(() => new FileChecks((path) => isFile(connection, path, machine)), [connection, machine]);
  const [hover, setHover] = useState<Hover | null>(null);
  const [offer, setOffer] = useState<Offer | null>(null);
  const pointer = useRef<{ x: number; y: number; touch: boolean } | null>(null);
  // A tap ends with pointerleave before its click, so whether the press was a touch is kept apart from the hover.
  const pressedByTouch = useRef(false);

  useEffect(() => {
    const element = wt.element;
    const cwd = (): string | null => {
      const terminal = liveRef.current?.get(address);
      return terminal === undefined ? null : (terminal.foreground?.cwd ?? terminal.cwd);
    };
    const linkAtPoint = (x: number, y: number) => confirmed(linkUnder(wt, x, y), cwd(), checks);
    let hoverActive = false;
    let keyHeld = false;
    const show = (held: boolean): void => {
      keyHeld = held;
      if (!held && !hoverActive) return;
      const at = pointer.current;
      const found = held && at !== null && !at.touch ? linkAtPoint(at.x, at.y) : null;
      // A path still being checked is drawn once it is known to be a file, if the pointer is still held over it.
      if (found instanceof Promise) void found.then((link) => link !== null && keyHeld && show(true));
      const link = found instanceof Promise ? null : found;
      const nextActive = link !== null;
      if (nextActive !== hoverActive) {
        hoverActive = nextActive;
        element.classList.toggle("term-link-hover", nextActive);
      }
      if (link === null) {
        setHover((prev) => (prev === null ? null : null));
      } else {
        setHover({ link, lines: underlines(wt, link) });
      }
    };
    // Where a clicked link goes is the person's choice for its kind (Settings, Links); a link whose text is not its
    // target, or one that may not open, always shows its real target first. Shift with the click takes a web link to
    // the system's browser whatever the choice, so a browser pane default never hides it (#3201).
    const open = (link: TerminalLink, x: number, y: number, external: boolean): void => {
      const kind =
        link.path !== undefined ? "file" : link.href === null || showsOtherTarget(link) ? null : linkKind(link.href);
      const chosen =
        kind === null ? "ask" : usableTarget(kind, linkTargetStore.targets[kind], desktopBrowser() !== null);
      const target = external && kind === "web" ? "open" : chosen;
      if (target === "pane" || target === "open") trackFeatureUsed("link_open");
      if (target === "pane" && link.href !== null) openUrl(link.href, machine);
      else if (target === "open" && link.path !== undefined) openFile(link.path, machine, link.line);
      else if (target === "open" && link.href !== null && elsewhere(link, connection, machine) === null)
        openTerminalLink(link.href);
      else if (target === "copy") void navigator.clipboard?.writeText(link.target).catch(() => undefined);
      else setOffer({ link, x, y });
    };
    const onMove = (event: PointerEvent): void => {
      pointer.current = { x: event.clientX, y: event.clientY, touch: event.pointerType === "touch" };
      show(opensLinks(event));
    };
    const onKey = (event: KeyboardEvent): void => show(opensLinks(event));
    const onLeave = (): void => {
      pointer.current = null;
      show(false);
    };
    // A press that opens a link starts no selection and reaches neither the program nor wterm's own link handling.
    const onDown = (event: MouseEvent): void => {
      if (event.button !== 0 || !opensLinks(event) || linkAtPoint(event.clientX, event.clientY) === null) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const onClick = (event: MouseEvent): void => {
      const touch = pressedByTouch.current;
      if (!touch && !opensLinks(event)) return;
      const found = linkAtPoint(event.clientX, event.clientY);
      if (found === null) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const { clientX: x, clientY: y, shiftKey } = event;
      const act = (link: TerminalLink | null): void => {
        if (link === null) return;
        if (touch) setOffer({ link, x, y, bottom: wt.element.getBoundingClientRect().bottom });
        else open(link, x, y, shiftKey);
      };
      if (found instanceof Promise) void found.then(act);
      else act(found);
    };
    const onPointerDown = (event: PointerEvent): void => {
      pressedByTouch.current = event.pointerType === "touch";
      pointer.current = { x: event.clientX, y: event.clientY, touch: pressedByTouch.current };
    };
    const onScroll = (): void => show(false);
    // wterm draws an OSC 8 http(s) link as an anchor: a middle click would open it with no look at its real target.
    const onAux = (event: MouseEvent): void => {
      if (event.target instanceof Element && event.target.closest(".term-link") !== null) event.preventDefault();
    };
    element.addEventListener("pointermove", onMove);
    element.addEventListener("pointerdown", onPointerDown, { capture: true });
    element.addEventListener("pointerleave", onLeave);
    element.addEventListener("mousedown", onDown, { capture: true });
    element.addEventListener("click", onClick, { capture: true });
    element.addEventListener("scroll", onScroll, { passive: true });
    element.addEventListener("auxclick", onAux, { capture: true });
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    return () => {
      keyHeld = false;
      element.removeEventListener("pointermove", onMove);
      element.removeEventListener("pointerdown", onPointerDown, { capture: true });
      element.removeEventListener("pointerleave", onLeave);
      element.removeEventListener("mousedown", onDown, { capture: true });
      element.removeEventListener("click", onClick, { capture: true });
      element.removeEventListener("scroll", onScroll);
      element.removeEventListener("auxclick", onAux, { capture: true });
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      element.classList.remove("term-link-hover");
    };
  }, [wt, openFile, openUrl, machine, address, checks, connection, liveRef]);

  const link = offer?.link;
  const other = link === undefined ? null : elsewhere(link, connection, machine);
  const close = (): void => {
    setOffer(null);
    // A terminal browsed read-only keeps its keyboard away; a tap on a link there is still a read.
    if (!isBrowsing(wt.element)) wt.focus();
  };
  return (
    <>
      {hover === null
        ? null
        : hover.lines.map((line) => (
            <span
              key={`${line.left}:${line.top}`}
              aria-hidden
              data-link-underline
              // z-1: over the terminal's scroller, which is painted above the pane's other content (styles.css).
              className="pointer-events-none absolute z-1 h-px bg-current text-foreground"
              style={{ left: line.left, top: line.top, width: line.width }}
            />
          ))}
      {hover !== null && showsOtherTarget(hover.link) && hover.lines[0] !== undefined ? (
        <span
          role="tooltip"
          data-link-target
          className="pointer-events-none absolute z-20 max-w-[min(32rem,90%)] truncate rounded-md border border-border bg-popover px-2 py-1 font-mono text-xs text-popover-foreground shadow-overlay"
          style={{ left: hover.lines[0].left, top: hover.lines[0].top + 6 }}
        >
          {hover.link.target}
        </span>
      ) : null}
      <PointMenu
        at={offer === null ? null : { x: offer.x, y: offer.y }}
        onClose={close}
        label="Link"
        {...(offer?.bottom === undefined ? {} : { bottom: offer.bottom })}
      >
        {link === undefined ? null : (
          <>
            <MenuCaption>
              {other !== null
                ? `${other.page} is on ${other.on}`
                : link.href === null && link.path === undefined
                  ? `Does not open: ${link.target}`
                  : link.target}
            </MenuCaption>
            {link.path === undefined ? null : (
              <MenuItem
                icon={<FileText aria-hidden />}
                onClick={() => {
                  if (link.path !== undefined) openFile(link.path, machine, link.line);
                  close();
                }}
              >
                Open in viewer
              </MenuItem>
            )}
            {link.path !== undefined ? null : (
              <MenuItem
                icon={<ExternalLink aria-hidden />}
                disabled={link.href === null}
                onClick={() => {
                  if (link.href !== null) openTerminalLink(link.href);
                  close();
                }}
              >
                {other === null ? "Open link" : "Open on this device anyway"}
              </MenuItem>
            )}
            <MenuItem
              icon={<Copy aria-hidden />}
              onClick={() => {
                void navigator.clipboard?.writeText(link.target).catch(() => undefined);
                close();
              }}
            >
              Copy link
            </MenuItem>
          </>
        )}
      </PointMenu>
    </>
  );
}
