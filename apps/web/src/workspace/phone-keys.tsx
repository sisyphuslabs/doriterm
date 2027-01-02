import type { HcConnection } from "@doriface/client";
import { useConnectionSettings } from "../connection/store.ts";
import { rememberedHostId } from "../terminal/known-host-os.ts";
import { machineOf } from "@doriface/protocol";
import { ExtraKeysBar, KeyboardButton, LeadBadge, Menu, MenuItem } from "@doriface/ui";
import { TextSelect } from "lucide-react";
import { type CSSProperties, type ReactNode, type RefObject, useCallback, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { activeEntries, specialEntries } from "../keybar/entries.ts";
import { toExtra } from "../keybar/render.tsx";
import { rowOf } from "../keybar/settings.ts";
import { keyBarStore, useKeyBarSettings } from "../keybar/store.ts";
import { trackFeatureUsed } from "../telemetry/track.ts";
import type { HostPlatform } from "../terminal/keys.ts";
import type { TerminalPort } from "../terminal/terminal-port.ts";
import { InputBox } from "./input-box.tsx";
import { isLead, type Session, terminalTitle } from "./model.ts";
import { sendDraft } from "./send-draft.ts";
import { useRideMotion } from "./use-ride-motion.ts";
import { useShown } from "./use-shown.ts";
import type { StickyKeys } from "./use-sticky-keys.ts";

/** The round button's corner: Read-only while a touch phone browses, the keyboard button on a mouse-only one. */
const CORNER =
  "absolute right-[max(1rem,calc(var(--safe-right)+0.5rem))] bottom-[max(1rem,calc(var(--safe-bottom)+0.5rem))] z-10";

export function useDraftKey(session: Session): string {
  const hostId = rememberedHostId(useConnectionSettings()) ?? "local";
  return JSON.stringify([hostId, session.address, session.pid]);
}

export interface PhoneKeysProps {
  readonly connection: HcConnection;
  readonly draftKey: string;
  readonly port: RefObject<TerminalPort | null>;
  /** The keys ride on the soft keyboard (or, mouse-only, were opened by hand). */
  readonly open: boolean;
  /**
   * With the keyboard down on a touch phone, the same keys panel sits under the terminal (#2499); this is the room it
   * keeps below itself (0px over the tabs bar, the round button's row without one). Null where it does not show.
   */
  readonly docked: string | null;
  /** Where the riding keys' bottom edge sits (keysBottom). */
  readonly bottom: string;
  readonly host: HostPlatform;
  readonly sticky: StickyKeys;
  readonly terminals: readonly Session[];
  readonly current: string;
  readonly onOpen: (address: string) => void;
  readonly onMenu: (open: boolean) => void;
  /** The arrow pad is open over the arrow key; the terminal keeps its own controls above it. */
  readonly pad: boolean;
  readonly onPad: (open: boolean) => void;
  /** Opens the packs panel: the bar's pack button, or Ctrl held down. */
  readonly onPacks: () => void;
  /**
   * Set where the bar opens without a soft keyboard (a mouse-only device, #287): the round button reads Show keys and
   * calls this with true, and the bar's last key reads Hide keys and calls it with false. Unset, the button raises the
   * soft keyboard and the bar's key puts it down.
   */
  readonly onKeys?: (shown: boolean) => void;
  /** The panel's height in px as it is drawn, riding or docked (taller while the input card is open); 0 once it is gone. */
  readonly onBarHeight?: (px: number) => void;
  /** The terminal is browsed read-only (browse-mode.ts); the keys are closed and the browse button reads pressed. */
  readonly browsing?: boolean;
  /**
   * Set on a touch device, where the session sheet turns browsing on (phone-session-extras.ts): while it is on, a round Read-only
   * button, pressed, at the corner turns it off.
   */
  readonly onBrowse?: (on: boolean) => void;
  /** The input card is open (#2778); the screen holds this, since the header gives its mic to the card while it is. */
  readonly card: boolean;
  readonly onCard: (open: boolean) => void;
  /** The mic, drawn in the open card just before Enter, where the Herdr app keeps it. */
  readonly mic?: ReactNode;
  /** The mic at the bar's end, before the keyboard's button (mockup P8), while the card is closed. */
  readonly barMic?: ReactNode;
  /** The row this device's design draws while the person's is still the default (a tablet's, #3319). */
  readonly deviceKeys?: readonly string[];
  /** Return and the sessions switch after the keys (default); a tablet's bar leaves them out (#3319). */
  readonly fixedSlots?: boolean;
}

/** Reports an element's border-box height as it changes, and 0 once it is gone. */
function useHeightReport(
  report: ((px: number) => void) | undefined,
): (element: HTMLDivElement | null) => (() => void) | undefined {
  return useCallback(
    (element: HTMLDivElement | null) => {
      if (element === null || report === undefined) return undefined;
      const observer = new ResizeObserver(() => report(element.getBoundingClientRect().height));
      // The border box: docked, the panel carries the home inset as padding and drops it as it rides, which changes no
      // content size, so a content-box watch kept the docked height and left a band over the keyboard (#3139).
      observer.observe(element, { box: "border-box" });
      report(element.getBoundingClientRect().height);
      return () => {
        observer.disconnect();
        report(0);
      };
    },
    [report],
  );
}

function hideKeyboard(): void {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
}

/**
 * The phone terminal's keys (after t3code's terminal screen): the active pack's keys, then the person's own from Settings
 * > Keyboard, then the controls that never move (the arrow pad, Switch session, Paste, and the fixed slots). With the soft
 * keyboard up the panel rides on it; with it down on a touch phone the same panel docks under the terminal, on the home
 * inset (on a mouse-only device a round Show keys button stands in for it).
 */
export function PhoneKeys(props: PhoneKeysProps) {
  const {
    port,
    open,
    docked,
    bottom,
    host,
    sticky,
    terminals,
    current,
    onOpen,
    onMenu,
    pad,
    onPad,
    onPacks,
    onKeys,
    onBarHeight,
    browsing = false,
    onBrowse,
    card,
    onCard,
    mic,
    barMic,
  } = props;
  const { draftKey } = props;
  const named = useShown(terminals);
  const reportHeight = useHeightReport(onBarHeight);
  const riding = useRef<HTMLDivElement | null>(null);
  useRideMotion(riding, `${open}:${bottom}:${docked}`);
  const barRef = useCallback(
    (element: HTMLDivElement | null) => {
      riding.current = element;
      const stopReporting = reportHeight(element);
      return () => {
        riding.current = null;
        stopReporting?.();
      };
    },
    [reportHeight],
  );
  // Set as the menu closes: the focus went somewhere on its own (the terminal took it, or a pick opens another session).
  const settled = useRef(false);
  // The same answer as a boolean prop: Base UI keeps a focus that moved elsewhere during the close only for a boolean
  // finalFocus, never for a function's answer (#2174).
  const [returnFocus, setReturnFocus] = useState(false);
  // The input card (#2778): closed until its toggle opens it, as in the Herdr app; the draft outlives it (input-box.tsx).
  const cardField = useRef<HTMLTextAreaElement | null>(null);
  const toggleCard = (): void => {
    if (card) return onCard(false);
    // iOS raises the keyboard only for a focus made while the tap is handled: the card is drawn now, inside this click,
    // and its field focused here, rather than by the field as it mounts after the click (Q, 2026-11-26).
    flushSync(() => onCard(true));
    cardField.current?.focus();
  };
  const settings = useKeyBarSettings();
  const own = specialEntries({ ...settings, keys: rowOf(settings, props.deviceKeys) }, host);
  const packed = activeEntries(settings);
  const entries = new Map([...own, ...packed].map((entry) => [entry.id, entry]));
  const press = (id: string): void => {
    const entry = entries.get(id);
    if (entry === undefined) return;
    trackFeatureUsed("keys_bar", "key_bar");
    if (entry.bytes === null) sticky.press(id);
    else sticky.send(entry.bytes);
  };
  // The field is let go as the press lands, a task before the click asks for the keyboard: on iOS a field a tap focused,
  // let go and taken back inside one click, raises nothing (#1940).
  const letGo = (button: HTMLButtonElement, pointerId: number): void => port.current?.letGo(button, pointerId);
  const raise = (): void => {
    onKeys?.(true);
    port.current?.focus();
  };
  const panel = (
    <ExtraKeysBar
      keyboardDown={!open}
      onShowKeyboard={raise}
      onShowKeyboardStart={letGo}
      keys={own.map(toExtra)}
      packKeys={packed.map(toExtra)}
      latched={[...sticky.latched]}
      onKey={press}
      onKeyHold={() => onPacks()}
      padOpen={pad}
      onPad={() => onPad(!pad)}
      onPadKey={sticky.press}
      // Moved and pinned per device, kept with this device's keys bar (#2616).
      padOffset={settings.pad}
      padLocked={settings.pad.locked}
      onPadMove={({ x, y }) => void keyBarStore.update((bar) => ({ ...bar, pad: { ...bar.pad, x, y } }))}
      onPadLock={(locked) => void keyBarStore.update((bar) => ({ ...bar, pad: { ...bar.pad, locked } }))}
      onPaste={sticky.paste}
      onReturn={() => sticky.press("enter")}
      inputBox={card}
      onInputBox={toggleCard}
      mic={card ? undefined : barMic}
      {...(props.fixedSlots === false ? { fixedSlots: false } : {})}
      {...(onKeys === undefined
        ? { onHideKeyboard: hideKeyboard }
        : { hideLabel: "Hide keys", onHideKeyboard: () => onKeys(false) })}
      renderSessions={(trigger) => (
        <Menu
          trigger={trigger}
          align="end"
          // The terminal takes the focus back itself, in the tap that closes the menu: a phone raises its keyboard only
          // for a focus made inside the tap, so the menu hands the focus to nothing (not its trigger) as it closes. A
          // pick of another session leaves the focus to that one (#1985); with no terminal field to take it, the trigger
          // gets it back (#1986).
          finalFocus={returnFocus}
          onOpenChange={(shown) => {
            if (shown) settled.current = false;
            else if (!settled.current) {
              const before = document.activeElement;
              port.current?.focus();
              settled.current = document.activeElement !== before;
            }
            setReturnFocus(!shown && !settled.current);
            onMenu(shown);
          }}
        >
          {named.map((entry) => (
            <MenuItem
              key={entry.address}
              aria-current={entry.address === current ? "true" : undefined}
              onClick={() => {
                if (entry.address !== current) settled.current = true;
                onOpen(entry.address);
              }}
            >
              {terminalTitle(entry)}
              {isLead(entry) ? <LeadBadge className="ml-2" /> : null}
              {machineOf(entry.address) === undefined ? null : (
                <span className="ml-2 text-xs text-muted-foreground">{machineOf(entry.address)}</span>
              )}
            </MenuItem>
          ))}
        </Menu>
      )}
    />
  );
  const visible = open || docked !== null;
  // One element in both places, so the Type field keeps its focus and draft as the keyboard comes and goes (#2499).
  const place: { className: string; style: CSSProperties } = open
    ? { className: "absolute right-(--safe-right) left-(--safe-left) z-10", style: { bottom } }
    : { className: "relative z-10 shrink-0", style: { paddingBottom: docked ?? undefined } };
  return (
    <>
      {visible ? (
        <div ref={barRef} className={place.className} style={place.style}>
          {card && !browsing ? (
            <div
              role="group"
              aria-label="Input card"
              className="motion-arrive [--arrive-duration:var(--duration-card)] [--arrive-ease:var(--ease-enter)] [--arrive-from:translateY(8px)]"
            >
              <InputBox
                key={draftKey}
                connection={props.connection}
                port={port}
                fieldRef={cardField}
                accessory={mic}
                className="w-full"
                draftKey={draftKey}
                onSend={(text, sent, cancel) =>
                  sendDraft(port.current, text, sent, () => cardField.current?.focus(), cancel)
                }
              />
            </div>
          ) : null}
          {panel}
        </div>
      ) : null}
      {browsing && onBrowse !== undefined ? (
        // Browsing closes the keys, so the way out has a slot of its own while it lasts, and none after (#2879).
        <KeyboardButton
          label="Read-only"
          icon={<TextSelect />}
          pressed
          onPress={() => onBrowse(false)}
          className={CORNER}
        />
      ) : null}
      {open || docked !== null || browsing ? null : (
        <KeyboardButton
          {...(onKeys === undefined ? {} : { label: "Show keys" })}
          onPressStart={letGo}
          onPress={raise}
          className={CORNER}
        />
      )}
    </>
  );
}
