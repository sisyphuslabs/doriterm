import { useCallback, useEffect, useState } from "react";
import { guardedLocalStorage } from "../storage/guarded.ts";
import { keyboardHeight, LayoutKeyboard } from "./keyboard-inset.ts";

/** Persisted user preference for the tablet touch keybar ("auto" follows hardware keyboard detection). */
export type KeybarPreference = "auto" | "shown" | "hidden";

export const TABLET_KEYBAR_PREF_KEY = "doriface.tabletKeybar";

/**
 * A visualViewport shrink of at least this many CSS px indicates an on-screen soft keyboard rather than
 * a browser toolbar collapse or the narrow iPadOS hardware-keyboard shortcut bar (~55 px).
 */
export const SOFT_KEYBOARD_MIN_DELTA = 150;

/** Pointer + hover capability present when a trackpad or mouse is docked alongside a touch screen (e.g. Magic Keyboard). */
const FINE_HOVER_QUERY = "(any-pointer: fine) and (any-hover: hover)";

/** Keys emitted by soft keyboards/IME composition or side hardware buttons that never prove an attached keyboard. */
const NON_HARDWARE_KEYS = new Set(["Unidentified", "Process", "Dead"]);
const NON_HARDWARE_CODE_PREFIXES = ["AudioVolume", "Brightness", "Media"];

export interface KeyDownSignal {
  readonly key: string;
  readonly code: string;
  readonly isTrusted?: boolean;
}

export interface ExternalKeyboardSnapshot {
  readonly detected: boolean;
  readonly softKeyboardOpen: boolean;
  readonly preference: KeybarPreference;
  readonly showTouchKeybar: boolean;
}

export interface ExternalKeyboardState extends ExternalKeyboardSnapshot {
  readonly toggleKeybar: () => void;
  readonly setPreference: (next: KeybarPreference) => void;
}

export function loadKeybarPreference(storage: Pick<Storage, "getItem"> = guardedLocalStorage()): KeybarPreference {
  const raw = storage.getItem(TABLET_KEYBAR_PREF_KEY);
  return raw === "shown" || raw === "hidden" || raw === "auto" ? raw : "auto";
}

export function saveKeybarPreference(
  preference: KeybarPreference,
  storage: Pick<Storage, "setItem" | "removeItem"> = guardedLocalStorage(),
): void {
  if (preference === "auto") storage.removeItem(TABLET_KEYBAR_PREF_KEY);
  else storage.setItem(TABLET_KEYBAR_PREF_KEY, preference);
}

/** True when a keydown event came from a physical keystroke rather than IME/soft-keyboard noise. */
export function isHardwareKeyDown(signal: KeyDownSignal): boolean {
  if (signal.isTrusted === false) return false;
  if (signal.code === "" || NON_HARDWARE_KEYS.has(signal.key)) return false;
  return !NON_HARDWARE_CODE_PREFIXES.some((prefix) => signal.code.startsWith(prefix));
}

/**
 * True when focus on `target` can raise a soft keyboard: a text area, an input or editable content that does not opt
 * out with `inputmode="none"`, as `useSoftKeyboard` reads it. A tap on the page body or a button asks for none.
 */
export function raisesSoftKeyboard(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement) || target.inputMode === "none") return false;
  return target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement || target.isContentEditable;
}

/**
 * Pure, deterministic state machine that distinguishes an iPad/tablet with an attached external keyboard
 * (Persona A) from touch-only / soft-keyboard usage (Persona B), with a manual toggle fallback.
 */
export class ExternalKeyboardDetector {
  #fineHover: boolean;
  #softKeyboardOpen = false;
  #hardwareKeySeen = false;
  #preference: KeybarPreference;

  constructor(initial: { readonly fineHover?: boolean; readonly preference?: KeybarPreference } = {}) {
    this.#fineHover = initial.fineHover ?? false;
    this.#preference = initial.preference ?? "auto";
  }

  snapshot(): ExternalKeyboardSnapshot {
    const detected = !this.#softKeyboardOpen && (this.#fineHover || this.#hardwareKeySeen);
    const showTouchKeybar = this.#preference === "shown" ? true : this.#preference === "hidden" ? false : !detected;
    return {
      detected,
      softKeyboardOpen: this.#softKeyboardOpen,
      preference: this.#preference,
      showTouchKeybar,
    };
  }

  /** Updates `(any-pointer: fine) and (any-hover: hover)`. Undocking a trackpad clears prior key state. */
  setFineHover(fineHover: boolean): ExternalKeyboardSnapshot {
    if (this.#fineHover && !fineHover) this.#hardwareKeySeen = false;
    this.#fineHover = fineHover;
    return this.snapshot();
  }

  /** Updates soft-keyboard visibility from visualViewport height delta / layout resize. */
  setSoftKeyboardOpen(open: boolean): ExternalKeyboardSnapshot {
    this.#softKeyboardOpen = open;
    if (open) this.#hardwareKeySeen = false;
    return this.snapshot();
  }

  /** Records a DOM keydown event. Real hardware keys while no soft keyboard is open mark external keyboard active. */
  onKeyDown(signal: KeyDownSignal): ExternalKeyboardSnapshot {
    if (!this.#softKeyboardOpen && isHardwareKeyDown(signal)) {
      this.#hardwareKeySeen = true;
    }
    return this.snapshot();
  }

  setPreference(next: KeybarPreference): ExternalKeyboardSnapshot {
    this.#preference = next;
    return this.snapshot();
  }

  /** Flips effective touch-keybar visibility immediately while keeping auto-return clean. */
  toggleKeybar(): ExternalKeyboardSnapshot {
    const current = this.snapshot();
    if (current.showTouchKeybar) {
      this.#preference = current.detected ? "auto" : "hidden";
    } else {
      this.#preference = current.detected ? "shown" : "auto";
    }
    return this.snapshot();
  }
}

const sameSnapshot = (a: ExternalKeyboardSnapshot, b: ExternalKeyboardSnapshot): boolean =>
  a.detected === b.detected &&
  a.softKeyboardOpen === b.softKeyboardOpen &&
  a.preference === b.preference &&
  a.showTouchKeybar === b.showTouchKeybar;

const DESKTOP_STATE: ExternalKeyboardState = {
  detected: true,
  softKeyboardOpen: false,
  preference: "auto",
  showTouchKeybar: false,
  toggleKeybar: () => undefined,
  setPreference: () => undefined,
};

/**
 * Tracks whether a coarse-pointer tablet has an external keyboard attached, auto-hiding the touch keybar
 * when active and exposing a manual toggle fallback. Attaches no listeners when `enabled` is false (desktop).
 */
export function useExternalKeyboard(enabled: boolean): ExternalKeyboardState {
  const [detector] = useState(
    () =>
      new ExternalKeyboardDetector({
        fineHover: typeof window !== "undefined" && window.matchMedia(FINE_HOVER_QUERY).matches,
        preference: loadKeybarPreference(),
      }),
  );
  const [state, setState] = useState<ExternalKeyboardSnapshot>(() => detector.snapshot());

  const commit = useCallback((next: ExternalKeyboardSnapshot) => {
    setState((prev) => (sameSnapshot(prev, next) ? prev : next));
  }, []);

  useEffect(() => {
    if (!enabled) return undefined;
    const abort = new AbortController();
    const layoutKb = new LayoutKeyboard();
    const media = window.matchMedia(FINE_HOVER_QUERY);
    const viewport = window.visualViewport;

    const syncMedia = (): void => commit(detector.setFineHover(media.matches));
    const askSoftKeyboard = (target: EventTarget | null): void => {
      if (raisesSoftKeyboard(target)) layoutKb.ask(performance.now());
    };
    const syncViewport = (): void => {
      const layoutHeight = document.documentElement.clientHeight;
      const delta = viewport === null ? 0 : keyboardHeight(layoutHeight, viewport);
      const layoutOpen = layoutKb.measure(window.innerWidth, layoutHeight, performance.now());
      commit(detector.setSoftKeyboardOpen(delta >= SOFT_KEYBOARD_MIN_DELTA || layoutOpen));
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      commit(detector.onKeyDown({ key: event.key, code: event.code, isTrusted: event.isTrusted }));
    };

    media.addEventListener("change", syncMedia, { signal: abort.signal });
    // A tap in a focused field asks for the keyboard; a tap that moves the focus into a field asks once it lands there.
    window.addEventListener("pointerdown", () => askSoftKeyboard(document.activeElement), {
      capture: true,
      passive: true,
      signal: abort.signal,
    });
    document.addEventListener(
      "focusin",
      (event) => {
        if (navigator.userActivation?.isActive !== false) askSoftKeyboard(event.target);
      },
      { signal: abort.signal },
    );
    window.addEventListener("resize", syncViewport, { signal: abort.signal });
    window.addEventListener("scroll", syncViewport, { passive: true, signal: abort.signal });
    viewport?.addEventListener("resize", syncViewport, { signal: abort.signal });
    viewport?.addEventListener("scroll", syncViewport, { signal: abort.signal });
    window.addEventListener("keydown", onKeyDown, { capture: true, passive: true, signal: abort.signal });

    syncMedia();
    syncViewport();
    return () => abort.abort();
  }, [enabled, detector, commit]);

  const setPreference = useCallback(
    (next: KeybarPreference) => {
      saveKeybarPreference(next);
      commit(detector.setPreference(next));
    },
    [detector, commit],
  );

  const toggleKeybar = useCallback(() => {
    const next = detector.toggleKeybar();
    saveKeybarPreference(next.preference);
    commit(next);
  }, [detector, commit]);

  if (!enabled) return DESKTOP_STATE;
  return { ...state, toggleKeybar, setPreference };
}
