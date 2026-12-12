import { useMachineName } from "../connection/attached-name.ts";
import type { HcConnection } from "@doriface/client";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { ApprovalOverlay } from "../approval/approval-overlay.tsx";
import { RegionBoundary } from "../crash/region-boundary.tsx";
import { useKeyBarSettings } from "../keybar/store.ts";
import { useMouseOnly, useSoftKeyboard } from "../terminal/keyboard-inset.ts";
import { useHostPlatform } from "../terminal/host-os.ts";
import { closesTab } from "../terminal/terminal-end.ts";
import type { TerminalPort } from "../terminal/terminal-port.ts";
import { TerminalView } from "../terminal/terminal-view.tsx";
import { DictateButton } from "../voice/dictate-button.tsx";
import { useDictation } from "../voice/use-dictation.ts";
import { VoiceDock } from "../voice/voice-dock.tsx";
import { KeepScreenOffline } from "./machine-offline.tsx";
import { machineOf, type Session, terminalTitle } from "./model.ts";
import { useShown } from "./use-shown.ts";
import { PackSheet } from "./pack-sheet.tsx";
import { PhoneHeader } from "./phone-header.tsx";
import { SplitButton } from "./phone-split-button.tsx";
import { PaneSwitcher } from "./phone-pane-switcher.tsx";
import { focusPair } from "./split-focus.ts";
import { SplitFocusView } from "./split-focus-view.tsx";
import { PhoneSessionExtrasContext } from "./phone-session-extras.ts";
import { PhoneTabsChip, useTabsPlace } from "./phone-tab-switcher.tsx";
import { KEYS_BAR_HEIGHT, keysBottom, PhoneKeys } from "./phone-keys.tsx";
import { keysPlacement } from "./phone-keys-placement.ts";
import { afterEnd } from "./session-actions.ts";
import { afterGrace } from "./use-dead-panes.ts";
import { useQuietKeyboard } from "./use-quiet-keyboard.ts";
import { useStickyKeys } from "./use-sticky-keys.ts";
import { useEdgeSwipeBack } from "./edge-swipe-back.ts";
import { takeTyping } from "./pending-typing.ts";

export interface PhoneTerminalProps {
  readonly connection: HcConnection;
  readonly terminal: Session;
  readonly terminals: readonly Session[];
  /** The terminals of the tab that shows this one, in its panes' order; one when that tab is not split. */
  readonly panes: readonly string[];
  /** Its tab's own name; null when the tab has none (or it is in no tab), so the terminal's title names it. */
  readonly tabTitle: string | null;
  /** The space its Back returns to, by name; null when Back goes to the agents list. */
  readonly backTo: string | null;
  readonly onOpen: (address: string) => void;
  readonly onBack: () => void;
  /**
   * This session ended and took its tab with it. It leaves the screen only when the phone is still on it: a close from
   * the Spaces sheet has already moved the phone to the tab in its place, and a late End must not drag it back up (#1478).
   */
  readonly onEnded: (address: string) => void;
  /** The sheet's tab controls: close the tab that shows an address, start a tab in a space (#1463). */
  readonly onCloseTab: (address: string) => void;
  readonly onNewInSpace: (space: string) => void;
  /** Whether the switch sheet is open over this terminal, and its opening and closing (the route holds it). */
  readonly sheet: boolean;
  readonly onSheet: (open: boolean) => void;
  /** Where this terminal registers its dictation for the shell's palette row and bound key; null while it takes none. */
  readonly dictate: RefObject<(() => void) | null>;
  /** Reached by a push: slides in from the trailing edge; false on a cold open or switch. */
  readonly arrive: boolean;
  /** Starts a new terminal in a pane under this one, in its tab. */
  readonly onSplit: (address: string) => void;
}

/** One session full screen on a phone, its terminal kept clear of the soft keyboard and the keys bar riding on it. */
export function PhoneTerminal(props: PhoneTerminalProps) {
  const attachedName = useMachineName(props.connection);
  const {
    connection,
    terminal,
    terminals,
    panes,
    tabTitle,
    backTo,
    onOpen,
    onBack,
    onEnded,
    onCloseTab,
    onNewInSpace,
    dictate,
  } = props;
  const { sheet, onSheet, arrive } = props;
  // Split focus (design proposal section 6): a split tab shows two of its panes at once, the open one in focus, until
  // one of them fills the screen; Back from there returns to the split.
  const [seen, setSeen] = useState<{ readonly open: string; readonly before: string | null }>({
    open: terminal.address,
    before: null,
  });
  if (seen.open !== terminal.address) setSeen({ open: terminal.address, before: seen.open });
  const [full, setFull] = useState(false);
  const pairAddresses = full ? null : focusPair(panes, terminal.address, seen.before);
  const pairSessions = pairAddresses?.map((address) => terminals.find((each) => each.address === address));
  const pair =
    pairSessions?.[0] === undefined || pairSessions[1] === undefined
      ? null
      : ([pairSessions[0], pairSessions[1]] as const);
  const back = (): void => (full && panes.length > 1 ? setFull(false) : onBack());
  const port = useRef<TerminalPort | null>(null);
  const onPort = useCallback((next: TerminalPort | null) => {
    port.current = next;
  }, []);

  const [scope, setScope] = useState<HTMLDivElement | null>(null);
  useEdgeSwipeBack(scope, back);
  const keyboard = useSoftKeyboard(scope);
  // A mouse-only device has no soft keyboard to ride on: its keys bar is opened and closed by hand (#287).
  const mouseOnly = useMouseOnly();
  useQuietKeyboard(port, scope, keyboard.up);
  const [keysShown, setKeysShown] = useState(false);
  // Read-only browsing (browse-mode.ts) belongs to the terminal it was turned on for: opening another ends it.
  const [browsingOn, setBrowsingOn] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  // Whether the keys rode on the keyboard as the session menu or the packs panel opened: either takes the focus, and with
  // it the keyboard, and the keys stay where they were under it.
  const [heldUp, setHeldUp] = useState(false);
  const [pad, setPad] = useState(false);
  // The input card (#2778) is held here: while it is open the mic sits in it, beside Enter, not in the header.
  const [card, setCard] = useState(false);
  // The keys bar as drawn, which grows while its field has a row of its own; the terminal keeps clear of all of it.
  const [barHeight, setBarHeight] = useState(0);
  const [packs, setPacks] = useState(false);
  const keyBar = useKeyBarSettings();
  // A rename moves the address, a restarted program changes the pid: either way the view attaches afresh.
  const viewKey = `${terminal.address}#${terminal.pid ?? ""}`;
  // The view that showed its program had already ended; the keys have nothing to send to under it.
  const [endedView, setEndedView] = useState<string | null>(null);
  const ended = endedView === viewKey;
  const [now = terminal] = useShown([terminal]);
  const title = terminalTitle(now);
  const machine = machineOf(terminal.address);
  const offline = terminal.offline === true && machine !== undefined;
  const browsing = browsingOn === terminal.address && !ended && !offline;
  const setBrowsing = (on: boolean): void => setBrowsingOn(on ? terminal.address : null);
  const host = useHostPlatform(connection, machine, offline);
  const sticky = useStickyKeys(port, host);
  const voice = useDictation();
  const mic = useRef<HTMLButtonElement>(null);
  const { toggle } = voice;
  // An ended view, an offline machine or a terminal browsed read-only has nothing to type into: no mic, no dictation
  // from the palette, and one under way ends.
  const untyped = offline || ended || browsing;
  useEffect(() => {
    dictate.current = untyped ? null : toggle;
    return () => {
      dictate.current = null;
    };
  }, [dictate, untyped, toggle]);
  useEffect(() => {
    if (untyped) voice.dictation.close();
  }, [untyped, voice.dictation]);
  const dictating = voice.state.kind !== "idle" && !untyped;
  const riding = keyboard.up || (mouseOnly && keysShown);
  const hold = (open: boolean): void => {
    if (open) setHeldUp(riding);
  };
  const held = (menu || packs) && heldUp;
  const placed = keysPlacement({ riding, held, mouseOnly, ended, dictating, browsing, offline, pad });
  const keysAt = keysBottom(keyboard.inset, keyboard.up);
  const { keysOpen, docked, jumpClearance: keysControls } = placed;
  // The session sheet's rows from this screen: Read-only for a touch terminal that takes typing (browse-mode.ts), and
  // the tabs switch for a terminal in a tab, which the sheet offers on a portrait phone, where the header keeps no room
  // for its chip.
  const place = useTabsPlace(terminals, terminal.address, tabTitle ?? title);
  const extras = {
    browse: mouseOnly || offline || ended ? null : { browsing, setBrowsing },
    tabs: place === null ? null : { ...place, openSwitch: () => onSheet(true) },
  };
  // The card is on screen only with its keys bar (not while dictation holds that place, nor with the bar put away): only
  // then does the header give it the mic, so one mic is always within reach.
  const cardShown = card && !dictating && !offline && !ended && (keysOpen || docked !== null);
  // With the keys bar on screen the mic sits at its end, before the keyboard's button (mockup P8); the header keeps it
  // only while the bar is away.
  const barShown = !ended && !offline && (keysOpen || docked !== null);

  // One terminal of the screen: the open one, or in a split the half out of focus, which takes no keys of its own.
  const view = (session: Session, focused: boolean) => {
    const sessionMachine = machineOf(session.address);
    const sessionKey = `${session.address}#${session.pid ?? ""}`;
    return (
      <RegionBoundary
        region={`pane:${session.address}`}
        title="This terminal could not be drawn"
        detail="The program keeps running on the host."
      >
        <KeepScreenOffline address={session.address} machine={sessionMachine} offline={session.offline === true} shown>
          {/* Under the output and over the keys, as in the mockup, so the card hides no line of the terminal. */}
          <ApprovalOverlay
            connection={connection}
            terminal={session}
            output={(below) => (
              <TerminalView
                key={sessionKey}
                connection={connection}
                address={session.address}
                pid={session.pid ?? null}
                live={session.state === "live"}
                focused={focused}
                // Opening a terminal, a session picked from the keys bar included, leaves the soft keyboard down:
                // only the keyboard button raises it (#1375).
                claimed={false}
                // A soft keyboard is the phone's to ask for, so opening a terminal leaves it down (#1375); a narrow
                // window driven by a mouse has none to raise, and keeps taking the focus as it starts (#287).
                softKeyboard={!mouseOnly}
                label={`${focused ? title : terminalTitle(session)} output`}
                {...(focused
                  ? {
                      transformInput: sticky.transform,
                      typesComposition: sticky.latched.size > 0,
                      browsing,
                      onPort: (next: TerminalPort | null) => {
                        onPort(next);
                        // A restored command waits for this terminal's view: typed once, without Return.
                        const restored = next === null ? undefined : takeTyping(session.address);
                        if (restored !== undefined) next?.send(restored);
                      },
                      onEnded: () => setEndedView(sessionKey),
                      ...(keysControls === null ? {} : { jumpClearance: keysControls }),
                    }
                  : {})}
                // An End of this session leaves the screen only once it has removed the terminal (see afterEnd), and
                // a program that ended in its first seconds stays for the just-born grace, so its failure shows
                // (afterGrace).
                onEnd={(address, end) =>
                  closesTab(end)
                    ? afterGrace(session.created_ms, () => afterEnd(address, () => onEnded(address)))
                    : undefined
                }
                // The header already has Back; this one closes the ended session.
                closeLabel="Close"
                below={below}
              />
            )}
          />
        </KeepScreenOffline>
      </RegionBoundary>
    );
  };

  return (
    // The clip keeps a push's first frames inside the screen (DESIGN.md 6). isolate: the keys float above the terminal
    // (z-10) but stay under a dialog and its backdrop, which portal to the body.
    <div className="h-dvh overflow-x-clip">
      <div
        ref={setScope}
        {...(arrive ? {} : { "data-arrived": "" })}
        className="motion-arrive relative isolate flex h-dvh min-h-0 flex-col bg-card pr-(--safe-right) pl-(--safe-left) motion-push"
      >
        {/* The header's session sheet carries the Read-only and Tabs rows (phone-session-extras.ts). */}
        <PhoneSessionExtrasContext value={extras}>
          <PhoneHeader
            terminal={terminal}
            terminals={terminals}
            host={attachedName}
            tabTitle={tabTitle}
            backTo={full && panes.length > 1 ? "Split" : backTo}
            onBack={back}
            onOpen={onOpen}
            connection={offline ? undefined : connection}
            panes={panes.length}
            split={
              <SplitButton
                split={panes.length > 1}
                full={full}
                onClick={() => (panes.length > 1 ? setFull((was) => !was) : props.onSplit(terminal.address))}
              />
            }
            action={
              <>
                {place === null ? null : (
                  <PhoneTabsChip
                    terminals={terminals}
                    place={place}
                    active={terminal.address}
                    onOpen={onOpen}
                    sheet={sheet}
                    onSheet={onSheet}
                    onNewInSpace={onNewInSpace}
                    onCloseTab={onCloseTab}
                  />
                )}
                {untyped || cardShown || barShown ? null : <DictateButton voice={voice} target={title} ref={mic} />}
              </>
            }
          />
        </PhoneSessionExtrasContext>
        {pair === null || panes.length > 2 ? (
          <PaneSwitcher panes={panes} open={terminal.address} onOpen={onOpen} />
        ) : null}
        {/* The page's one main landmark: the terminal, under its header (#1378). */}
        <main
          className="relative flex min-h-0 flex-1 flex-col"
          style={
            keysOpen
              ? {
                  paddingBottom: `calc(${keysAt} + ${barHeight > 0 ? `${barHeight}px` : KEYS_BAR_HEIGHT})`,
                }
              : undefined
          }
        >
          {/* The pane gutter (DESIGN.md: 8 px) between the header and the first row and at both edges, in the terminal's
              own colour, so the text never sits on the header or the screen's edge (Q's photo, IMG_2292). */}
          <div data-terminal-gutter className="flex min-h-0 flex-1 flex-col bg-term-bg px-2 pt-2">
            {pair === null ? (
              view(terminal, true)
            ) : (
              <SplitFocusView
                pair={pair}
                focused={terminal.address}
                ratioKey={panes.join(" ")}
                terminal={view}
                onFocus={onOpen}
                onExpand={(address) => {
                  setFull(true);
                  if (address !== terminal.address) onOpen(address);
                }}
              />
            )}
          </div>
          {browsing ? (
            <p
              role="status"
              className="pointer-events-none absolute top-2 right-4 z-10 rounded-full border border-border bg-chrome/90 px-2.5 py-1 text-xs font-medium text-muted-foreground shadow-lg backdrop-blur-md"
            >
              Read-only
            </p>
          ) : null}
        </main>
        {dictating ? (
          // Dictation takes the keys' place, riding on the soft keyboard when it is up; the transcript is typed past the
          // sticky modifiers, as written.
          <VoiceDock
            voice={voice}
            target={title}
            onType={(text) => {
              port.current?.send(text);
              port.current?.focus();
            }}
            // The mic is the card's again once the dock goes (the card comes back), else the header's: focused after
            // that render, so the focus never falls to the page with the one it would have reached.
            onClose={() => requestAnimationFrame(() => mic.current?.focus())}
            className="pb-[max(0.5rem,var(--safe-bottom))]"
            {...(keyboard.inset > 0 ? { style: { marginBottom: `${keyboard.inset}px` } } : {})}
          />
        ) : offline || ended ? null : (
          // Docked, the keys sit under the terminal on the home inset (#2499, #2879).
          <PhoneKeys
            port={port}
            open={keysOpen}
            docked={docked}
            bottom={keysAt}
            host={host}
            sticky={sticky}
            terminals={terminals}
            current={terminal.address}
            onOpen={onOpen}
            onMenu={(open) => {
              hold(open);
              setMenu(open);
            }}
            pad={pad}
            onPad={setPad}
            onBarHeight={setBarHeight}
            onPacks={() => {
              hold(true);
              setPacks(true);
            }}
            browsing={browsing}
            card={card}
            onCard={setCard}
            {...(untyped
              ? {}
              : {
                  mic: <DictateButton voice={voice} target={title} ref={mic} />,
                  barMic: <DictateButton voice={voice} target={title} ref={mic} className="text-foreground" />,
                })}
            {...(mouseOnly ? { onKeys: setKeysShown } : { onBrowse: setBrowsing })}
          />
        )}
        {offline || ended ? null : (
          <PackSheet
            open={packs}
            onOpenChange={(open) => {
              setPacks(open);
              if (!open) requestAnimationFrame(() => port.current?.focus());
            }}
            settings={keyBar}
          />
        )}
      </div>
    </div>
  );
}
