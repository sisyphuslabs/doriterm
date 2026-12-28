import { ClipboardPaste, CornerDownLeft, Keyboard, KeyboardOff, List, Move, SquarePen } from "lucide-react";
import { type CSSProperties, type ReactElement, type ReactNode, type Ref, useRef } from "react";
import { cn } from "../lib/cn.ts";
import { DIRECTION_PAD_WIDTH_PX as PAD_WIDTH_PX, DirectionPad, type DirectionPadProps } from "./direction-pad.tsx";
import { DEFAULT_EXTRA_KEYS } from "./extra-keys-defaults.tsx";
import { KeyButton } from "./extra-key-button.tsx";
import { idleKey, keyTarget as key, latchedKey } from "./extra-key.ts";
import { keepFocus } from "../lib/keep-focus.ts";
import { KeyStrip } from "./key-strip.tsx";
import type { PadOffset } from "./pad-position.ts";

export { KeyboardButton, type KeyboardButtonProps } from "./keyboard-button.tsx";

export interface ExtraKey {
  readonly id: string;
  readonly label: ReactNode;
  /** Spoken name, e.g. "Escape". */
  readonly name: string;
  /** Sticky one-shot modifiers stay pressed for the next key, then let go. */
  readonly modifier?: boolean;
}

export interface ExtraKeysBarProps {
  /**
   * The person's keys, in their order. Unset falls back to `DEFAULT_EXTRA_KEYS`, the row this bar drew before keys
   * became configurable; a fresh phone passes its catalogue's own row, which differs (Alt sits fifth there, and the
   * swipe characters follow the fixed slots here as ordinary keys).
   */
  readonly keys?: readonly ExtraKey[];
  /** The active pack's keys, drawn before the person's own so picking a pack shows its keys at once. */
  readonly packKeys?: readonly ExtraKey[];
  /** Ids of modifiers currently latched. */
  readonly latched?: readonly string[];
  readonly onKey?: (id: string) => void;
  /** A key held down, by id. Ctrl's hold opens the packs panel. */
  readonly onKeyHold?: (id: string) => void;
  readonly padOpen?: boolean;
  readonly onPad?: () => void;
  /** An arrow of the open pad, by id (up, down, left, right). */
  readonly onPadKey?: (id: string) => void;
  /** Where the person moved the open pad, and whether it is pinned there (#2616); set with onPadMove to draw its grabber. */
  readonly padOffset?: PadOffset;
  readonly padLocked?: boolean;
  readonly onPadMove?: (offset: PadOffset) => void;
  readonly onPadLock?: (locked: boolean) => void;
  readonly onPaste?: () => void;
  /** The strip's Return: a terminal key that presses Return in the program, never a send of the card's draft. */
  readonly onReturn?: () => void;
  /** The input card is open; its toggle reads pressed. */
  readonly inputBox?: boolean;
  /** The input card's toggle, pinned first in Actions before the optional mic and keyboard button. Unset where there is no card to open. */
  readonly onInputBox?: () => void;
  readonly ref?: Ref<HTMLDivElement>;
  readonly onHideKeyboard?: () => void;
  /** The mic, pinned just before the keyboard's button: dictation starts from the bar's end (mockup P8). */
  readonly mic?: ReactNode;
  /** The hide button's name: Hide keyboard by default; Hide keys where the bar shows without a soft keyboard. */
  readonly hideLabel?: string;
  /**
   * The soft keyboard is down while the bar stays on screen (#2499): the slot that hides the keyboard reads Show keyboard
   * and raises it instead, and nothing else about the bar changes.
   */
  readonly keyboardDown?: boolean;
  readonly onShowKeyboard?: () => void;
  /** Show keyboard's press as it lands (a primary pointerdown), a task before `onShowKeyboard` (#2048). */
  readonly onShowKeyboardStart?: (button: HTMLButtonElement, pointerId: number) => void;
  /** Wraps the Switch session button, e.g. in the menu it opens. */
  readonly renderSessions?: (trigger: ReactElement) => ReactNode;
  /**
   * Return and the sessions switch, drawn after the person's keys (default). A touch tablet's bar leaves them out: its
   * whole row is in view and its sidebar switches sessions (the design photo, #3319).
   */
  readonly fixedSlots?: boolean;
  readonly className?: string;
  readonly style?: CSSProperties;
}

/** The arrow pad's key, as the keys list names it: drawn wherever the person put it, and at the strip's end if not. */
const PAD_KEY_ID = "arrows";
/** Paste's key, likewise: drawn where the person put it, and at the strip's end if not. */
const PASTE_KEY_ID = "paste";

/** Where the open pad sits over the bar, and where its tail points: centred over its key as drawn now, kept on the bar. */
function padPlace(anchor: HTMLElement | null, bar: HTMLElement | null): { left: number; tail: number } {
  // Not measured yet (a first or server render): the bar's start, tail at the pad's middle.
  if (anchor === null || bar === null) return { left: 0, tail: PAD_WIDTH_PX / 2 };
  const rect = anchor.getBoundingClientRect();
  const box = bar.getBoundingClientRect();
  const centre = rect.left + rect.width / 2 - box.left;
  const left = Math.max(0, Math.min(box.width - PAD_WIDTH_PX, centre - PAD_WIDTH_PX / 2));
  return { left, tail: centre - left };
}

function padBindings({ onPadKey, padOffset, padLocked, onPadMove, onPadLock }: ExtraKeysBarProps): DirectionPadProps {
  return {
    ...(onPadKey === undefined ? {} : { onKey: onPadKey }),
    ...(padOffset === undefined ? {} : { offset: padOffset }),
    ...(padLocked === undefined ? {} : { locked: padLocked }),
    ...(onPadMove === undefined ? {} : { onMove: onPadMove }),
    ...(onPadLock === undefined ? {} : { onLock: onPadLock }),
  };
}

function KeyBarActions(props: ExtraKeysBarProps) {
  const { inputBox = false, keyboardDown = false, onShowKeyboardStart } = props;
  return (
    <div role="group" aria-label="Actions" className="flex shrink-0 items-center px-1">
      {props.onInputBox === undefined ? null : (
        <button
          type="button"
          aria-label="Type in a field"
          aria-pressed={inputBox}
          onMouseDown={keepFocus}
          onClick={props.onInputBox}
          className={cn(key, inputBox ? latchedKey : idleKey)}
        >
          <SquarePen />
        </button>
      )}
      {props.mic}
      <button
        type="button"
        aria-label={keyboardDown ? "Show keyboard" : (props.hideLabel ?? "Hide keyboard")}
        onPointerDown={
          !keyboardDown || onShowKeyboardStart === undefined
            ? undefined
            : (event) => {
                if (event.button !== 0 || !event.isPrimary) return;
                onShowKeyboardStart(event.currentTarget, event.pointerId);
              }
        }
        onMouseDown={keepFocus}
        onClick={keyboardDown ? props.onShowKeyboard : props.onHideKeyboard}
        className={cn(key, idleKey)}
      >
        {keyboardDown ? <Keyboard /> : <KeyboardOff />}
      </button>
    </div>
  );
}

/**
 * The phone's terminal keys: one bar. Its right end is pinned and never scrolls - the input card's toggle and the
 * keyboard's - and everything else is one strip a swipe scrolls freely: the active pack's keys, the person's own (the
 * arrow pad's key among them), Return, Switch session and Paste. Every key is a 44 pt target, and pressing one leaves
 * the text focus (and so the keyboard) where it was. A latched modifier inverts to solid ink with a bar under its label,
 * so it reads as on in both themes. The arrow pad opens over its key as the key sits in the scrolled strip, and closes
 * as the strip scrolls.
 */
export function ExtraKeysBar(props: ExtraKeysBarProps) {
  const { keys = DEFAULT_EXTRA_KEYS, packKeys = [], latched = [], onKey, onKeyHold, padOpen = false } = props;
  const arrows = useRef<HTMLButtonElement | null>(null);
  const bar = useRef<HTMLDivElement | null>(null);
  const padKey = (
    <button
      key={PAD_KEY_ID}
      ref={arrows}
      type="button"
      aria-label="Arrow keys"
      aria-pressed={padOpen}
      onMouseDown={keepFocus}
      onClick={props.onPad}
      className={cn(key, padOpen ? latchedKey : idleKey)}
    >
      <Move />
    </button>
  );
  const pasteKey = (
    <button
      key={PASTE_KEY_ID}
      type="button"
      aria-label="Paste"
      onMouseDown={keepFocus}
      onClick={props.onPaste}
      className={cn(key, idleKey)}
    >
      <ClipboardPaste />
    </button>
  );
  const textKey = (entry: ExtraKey) =>
    entry.id === PAD_KEY_ID ? (
      padKey
    ) : entry.id === PASTE_KEY_ID ? (
      pasteKey
    ) : (
      <KeyButton
        key={entry.id}
        entry={entry}
        latched={latched.includes(entry.id)}
        onKey={onKey}
        onHold={entry.id === "ctrl" ? onKeyHold : undefined}
      />
    );
  const sessions = (
    <button type="button" aria-label="Switch session" onMouseDown={keepFocus} className={cn(key, idleKey)}>
      <List />
    </button>
  );
  const own = [...packKeys, ...keys];
  const place = padOpen ? padPlace(arrows.current, bar.current) : null;
  // A scroll closes the pad only once it has moved its key: a scroll that lands as the pad opens (a fling's tail, a
  // scroll-into-view before the tap) leaves the pad where it was drawn.
  const closeIfMoved = (): void => {
    if (place === null || props.padLocked) return;
    const now = padPlace(arrows.current, bar.current);
    if (Math.abs(now.left + now.tail - place.left - place.tail) > 4) props.onPad?.();
  };
  const setBar = (element: HTMLDivElement | null): void => {
    bar.current = element;
    if (typeof props.ref === "function") props.ref(element);
    else if (props.ref) props.ref.current = element;
  };
  return (
    <div
      ref={setBar}
      role="toolbar"
      aria-label="Terminal keys"
      style={props.style}
      className={cn("relative px-1.5 py-1", props.className)}
    >
      {place === null ? null : (
        <DirectionPad
          {...padBindings(props)}
          tail={place.tail}
          style={{ left: place.left, width: PAD_WIDTH_PX }}
          className="absolute bottom-full z-10"
        />
      )}
      <div className="flex h-[3.25rem] items-center rounded-full border border-border bg-chrome/95 pl-1 shadow-lg backdrop-blur-md">
        <div role="group" aria-label="Keys" className="flex min-w-0 flex-1">
          <KeyStrip onScroll={closeIfMoved}>
            {own.map(textKey)}
            {own.some((entry) => entry.id === PAD_KEY_ID) ? null : padKey}
            {props.fixedSlots === false ? null : (
              <>
                <button
                  type="button"
                  aria-label="Return"
                  onMouseDown={keepFocus}
                  onClick={props.onReturn}
                  className={cn(key, "text-ring active:bg-selected")}
                >
                  <CornerDownLeft />
                </button>
                {props.renderSessions === undefined ? sessions : props.renderSessions(sessions)}
              </>
            )}
            {own.some((entry) => entry.id === PASTE_KEY_ID) ? null : pasteKey}
          </KeyStrip>
        </div>
        <span aria-hidden className="h-6 w-px shrink-0 bg-border" />
        <KeyBarActions {...props} />
      </div>
    </div>
  );
}
