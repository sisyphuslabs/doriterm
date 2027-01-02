import { useCommittedRef, focusInPlace } from "@doriface/ui";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useMouseOnly } from "../terminal/keyboard-inset.ts";
import { HOLDS_KEYBOARD } from "../terminal/may-take-focus.ts";
import { useWidthTier } from "../device/width-tier.ts";
import { focusedInput } from "./focus-targets.ts";
import { type HeldInput, keyInit, replay, terminalInput } from "./type-ahead.ts";

/** Why input was not sent: the terminal did not start, its view did not mount in time, or it is gone. */
export type DropReason = "failed" | "slow" | "closed";

export interface TypeAhead {
  /** Takes the keyboard for a terminal being started, before its address is known; returns the hold. */
  readonly hold: () => number;
  /**
   * Hands the hold's input to the terminal at `address` once its view has mounted; the newest hold also gets focus,
   * except on a phone, where only the keys bar asks for the keyboard (#1375).
   */
  readonly deliver: (hold: number, address: string) => void;
  /** The terminal never came: focus goes back where it was, and input typed for it is reported as not sent. */
  readonly release: (hold: number) => void;
  /**
   * Whether the keyboard is still the terminal's at `address`: in the hold, on nothing, or in that terminal's own view.
   * False once the person has moved on (a menu, a dialog, another terminal), which a late answer must leave alone (#360).
   */
  readonly holds: (hold: number, address: string) => boolean;
  /**
   * Whether the person went to a pane since the hold was taken, other than the one of the terminal at `address`: they
   * moved the keyboard into it, typed into it where a hold leaves the keyboard alone, opened a panel (`wentToPanel`), or
   * asked for its terminal later than for this one.
   * A tab that opens now would hide that pane and take the keyboard along.
   */
  readonly left: (hold: number, address: string) => boolean;
  /** Notes a panel the person opened: a panel takes no keyboard, so no focus event records it as a pane they went to. */
  readonly wentToPanel: () => void;
  /**
   * The terminal in view is gone, and not by the person's doing: keeps the keyboard from the one that comes into view, until the person
   * clicks it or has not typed for {@link PAUSE_MS}. What they type meanwhile was meant for the closed one, so it goes
   * nowhere and is reported.
   */
  readonly pause: () => void;
  /** The element that holds the keyboard meanwhile; render it once, with `CATCHER_ATTRIBUTES`. */
  readonly catcher: React.RefObject<HTMLTextAreaElement | null>;
}

/** Marks the holding input, so an overlay's focus guard lets a terminal being started take the keyboard. */
export const TYPE_AHEAD_ATTRIBUTE = "data-type-ahead";

/** While no terminal is being started the holding input is out of the page: unfocusable and not announced. */
export const CATCHER_ATTRIBUTES = {
  [TYPE_AHEAD_ATTRIBUTE]: "",
  "aria-label": "New terminal starting: what you type goes to it",
  inert: true,
  "aria-hidden": true,
} as const;

/** What the holding input is called while it holds the keyboard, for a screen reader. */
const STARTING = CATCHER_ATTRIBUTES["aria-label"];
const CLOSED = "Terminal gone: what you type goes nowhere until you pause";

/** How long a started terminal's view may take to mount before its held input is given up. */
export const MOUNT_BUDGET_MS = 15_000;
/**
 * Long enough to stop at a thought in the middle of a command, or to see the notice: the rest of a command must not run in
 * the terminal that came into view (#5151).
 */
export const PAUSE_MS = 2_000;
const MODIFIERS = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock"]);

/** Whether the keyboard sits where a hold left it for the terminal at `address`. */
function keyboardStayed(catcher: HTMLTextAreaElement | null, address: string): boolean {
  const active = document.activeElement;
  if (active === null || active === document.body || active === catcher) return true;
  return active.closest(`[data-terminal="${CSS.escape(address)}"]`) !== null;
}

/** What a person does in a pane when they type there, whichever keyboard they have. */
const TYPING = ["keydown", "beforeinput", "paste"] as const;

/** The pane `target` is in, by its terminal's address; "" for a pane that shows something else, null outside any. */
function paneOf(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null;
  const address = target.closest("[data-terminal]")?.getAttribute("data-terminal");
  return address ?? (target.closest("[data-pane-kind]") === null ? null : "");
}

const awake = (input: HTMLTextAreaElement | null, on: boolean): void => {
  if (input === null) return;
  input.inert = !on;
  if (on) input.removeAttribute("aria-hidden");
  else input.setAttribute("aria-hidden", "true");
};

/** The view mounts once the feed lists the terminal. The hold ends this wait on delivery, timeout or unmount. */
function waitForInput(address: string, hand: (input: HTMLTextAreaElement) => void, slow: () => void): () => void {
  const watch = new MutationObserver(() => {
    const input = terminalInput(document, address);
    if (input !== null) hand(input);
  });
  const timer = setTimeout(slow, MOUNT_BUDGET_MS);
  watch.observe(document.body, { childList: true, subtree: true });
  return () => {
    watch.disconnect();
    clearTimeout(timer);
  };
}

export function useTypeAhead(dropped: (reason: DropReason) => void): TypeAhead {
  const narrow = useWidthTier() === "compact";
  const mouseOnly = useMouseOnly();
  // Below the desktop layout's width on a device with a soft keyboard, the hold waits for the terminal without taking
  // the keyboard, on the way in or on handover: opening a terminal would otherwise raise the keyboard over the output
  // before anyone asked for it (#1375). A mouse-only window of that width has no soft keyboard to raise (#287).
  const takesKeyboard = !narrow || mouseOnly;
  const taking = useCommittedRef(takesKeyboard);
  const catcher = useRef<HTMLTextAreaElement | null>(null);
  const held = useRef(new Map<number, HeldInput[]>());
  const before = useRef(new Map<number, Element | null>());
  const waits = useRef(new Map<number, () => void>());
  const next = useRef(0);
  const newest = useRef<number | null>(null);
  /** The panes the person went to (a panel as `""`), each with the newest hold at that time. */
  const went = useRef(new Map<string, number>());
  /** Set while the keyboard is kept from the terminal in view (`pause`): whether something was typed, and its timer. */
  const paused = useRef<{ typed: boolean; timer: ReturnType<typeof setTimeout> } | null>(null);
  const report = useCommittedRef(dropped);

  /** The pause is over: the person stopped typing (`handOver`), or moved the keyboard themselves. */
  const resume = useCallback(
    (handOver: boolean): void => {
      const was = paused.current;
      if (was === null) return;
      paused.current = null;
      clearTimeout(was.timer);
      catcher.current?.removeAttribute(HOLDS_KEYBOARD);
      if (newest.current === null) awake(catcher.current, false);
      if (handOver && document.activeElement === catcher.current) {
        catcher.current?.blur();
        focusInPlace(focusedInput());
      }
      if (was.typed) report.current("closed");
    },
    [report],
  );
  const pause = useCallback((): void => {
    const input = catcher.current;
    if (input === null || !taking.current) return;
    resume(false);
    // A terminal still starting keeps what was typed for it, but the person has left it: it has no claim to the rest.
    newest.current = null;
    input.setAttribute("aria-label", CLOSED);
    // No view takes the keyboard from it, not even one that was asked for (may-take-focus.ts).
    input.setAttribute(HOLDS_KEYBOARD, "");
    awake(input, true);
    paused.current = { typed: false, timer: setTimeout(() => resume(true), PAUSE_MS) };
    input.focus({ preventScroll: true });
  }, [resume, taking]);

  useEffect(() => {
    const input = catcher.current;
    if (input === null) return undefined;
    /** A key typed during a pause goes nowhere and makes it last longer. */
    const intoPause = (): boolean => {
      if (paused.current === null) return false;
      clearTimeout(paused.current.timer);
      paused.current = { typed: true, timer: setTimeout(() => resume(true), PAUSE_MS) };
      return true;
    };
    const into = (each: HeldInput): void => {
      if (intoPause()) return;
      if (newest.current !== null) held.current.get(newest.current)?.push(each);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      // A key the app already took (a second New tab, the palette) is not the terminal's.
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || MODIFIERS.has(event.key)) return;
      event.preventDefault();
      into({ kind: "key", init: keyInit(event) });
    };
    const onCompositionEnd = (event: CompositionEvent): void => {
      if (event.data !== "") into({ kind: "text", data: event.data });
      input.value = "";
    };
    const onPaste = (event: ClipboardEvent): void => {
      const text = event.clipboardData?.getData("text") ?? "";
      event.preventDefault();
      if (text !== "") into({ kind: "paste", text });
    };
    input.addEventListener("keydown", onKeyDown);
    input.addEventListener("compositionend", onCompositionEnd);
    input.addEventListener("paste", onPaste);
    // The window losing focus is no move of the keyboard: the page's own focus stays here.
    const onBlur = (): void => {
      if (document.hasFocus()) resume(false);
    };
    input.addEventListener("blur", onBlur);
    const pending = waits.current;
    return () => {
      input.removeEventListener("blur", onBlur);
      if (paused.current !== null) clearTimeout(paused.current.timer);
      input.removeEventListener("keydown", onKeyDown);
      input.removeEventListener("compositionend", onCompositionEnd);
      input.removeEventListener("paste", onPaste);
      for (const stop of pending.values()) stop();
      pending.clear();
    };
  }, [resume]);

  useEffect(() => {
    const note = ({ target }: Event): void => {
      const pane = paneOf(target);
      if (pane !== null) went.current.set(pane, next.current);
    };
    // A hold that takes the keyboard moves it out of every pane, so focus coming back into one is the person's. Without
    // that a view may focus itself, and only typing tells.
    const onFocusIn = (event: FocusEvent): void => {
      if (taking.current) note(event);
    };
    document.addEventListener("focusin", onFocusIn);
    for (const type of TYPING) document.addEventListener(type, note, true);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      for (const type of TYPING) document.removeEventListener(type, note, true);
    };
  }, [taking]);

  const hold = useCallback((): number => {
    next.current += 1;
    const id = next.current;
    held.current.set(id, []);
    before.current.set(id, document.activeElement);
    newest.current = id;
    if (taking.current) {
      resume(false);
      catcher.current?.setAttribute("aria-label", STARTING);
      awake(catcher.current, true);
      catcher.current?.focus({ preventScroll: true });
    }
    return id;
  }, [resume, taking]);

  const finish = useCallback((id: number): HeldInput[] => {
    const queue = held.current.get(id) ?? [];
    held.current.delete(id);
    before.current.delete(id);
    waits.current.get(id)?.();
    waits.current.delete(id);
    if (newest.current === id) {
      newest.current = null;
      awake(catcher.current, false);
    }
    return queue;
  }, []);

  const giveUp = useCallback(
    (id: number, reason: DropReason): void => {
      const was = before.current.get(id) ?? null;
      const focusHere = newest.current === id && document.activeElement === catcher.current;
      const queue = finish(id);
      // Asked for while an earlier terminal was starting: the keyboard was held for that one, which has its pane by now.
      const back = was === catcher.current ? focusedInput() : was;
      if (focusHere) {
        catcher.current?.blur();
        if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true });
      }
      if (queue.length > 0) report.current(reason);
    },
    [finish, report],
  );

  const release = useCallback((id: number): void => giveUp(id, "failed"), [giveUp]);

  const left = useCallback(
    (id: number, address: string): boolean => [...went.current].some(([pane, at]) => pane !== address && at >= id),
    [],
  );

  const deliver = useCallback(
    (id: number, address: string): void => {
      // In view now, though its own view may still have to take the keyboard: a terminal asked for earlier and answered
      // later must not take its place (#2891).
      if (!left(id, address)) went.current.set(address, id);
      const hand = (input: HTMLTextAreaElement): void => {
        // Read before finish, which puts the hold out of the page: a person who moved on keeps the keyboard there.
        const last = taking.current && newest.current === id && keyboardStayed(catcher.current, address);
        const queue = finish(id);
        if (last) input.focus({ preventScroll: true });
        replay(input, queue);
      };
      const now = terminalInput(document, address);
      if (now !== null) return hand(now);
      waits.current.set(
        id,
        waitForInput(address, hand, () => giveUp(id, "slow")),
      );
    },
    [finish, giveUp, left, taking],
  );

  const holds = useCallback(
    (id: number, address: string): boolean => newest.current === id && keyboardStayed(catcher.current, address),
    [],
  );

  const wentToPanel = useCallback((): void => {
    went.current.set("", next.current);
  }, []);

  return useMemo(
    () => ({ hold, deliver, release, holds, left, wentToPanel, pause, catcher }),
    [hold, deliver, release, holds, left, wentToPanel, pause],
  );
}
