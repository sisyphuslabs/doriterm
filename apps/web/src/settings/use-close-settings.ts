import { useCanGoBack, useNavigate, useRouter } from "@tanstack/react-router";
import { useCallback, useEffect } from "react";
import { useActionHandler } from "../keys/dispatcher.ts";
import { stepTerminalFont } from "../workspace/terminal-text-size.ts";

/**
 * Whatever owns the keyboard while it is open: dialogs, menus, lists and a shortcut being recorded. Settings' own dialog
 * (the desktop layout) and its sheet (a phone's) are not among them: they are what Escape closes.
 */
const LAYERS =
  '[role="dialog"]:not([data-settings-dialog], [data-settings-sheet]), [role="alertdialog"], [role="menu"], [role="listbox"], [data-captures-keys]';
const TEXT_INPUTS: ReadonlySet<string> = new Set(["text", "search", "url", "email", "number", "password", "tel"]);

const layerOpen = (): boolean => document.querySelector(LAYERS) !== null;

/**
 * Empties a search field the way typing would, so a controlled field's owner hears it: React tracks the value it set, so
 * the value is written through the prototype's setter and an `input` event follows.
 */
function clearSearch(field: HTMLInputElement): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, "");
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * Whether a focused text field takes this Escape instead of Settings: a search with text is cleared, and any other text
 * field gives up focus first. The search is cleared here rather than left to the browser, which WebKit does not do
 * (#5400).
 */
export function fieldTakesEscape(event: KeyboardEvent): boolean {
  const target = event.target;
  const field =
    target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && TEXT_INPUTS.has(target.type));
  if (!field) return false;
  if (target instanceof HTMLInputElement && target.type === "search") {
    if (target.value === "") return false;
    event.preventDefault();
    clearSearch(target);
    return true;
  }
  event.preventDefault();
  target.blur();
  return true;
}

/** Leaves Settings for the view it was opened from, with no keys of its own (the dialog's backdrop closes with it). */
export function useSettingsClose(): () => void {
  const router = useRouter();
  const navigate = useNavigate();
  const canGoBack = useCanGoBack();
  return useCallback((): void => {
    if (canGoBack) router.history.back();
    else void navigate({ to: "/", replace: true });
  }, [canGoBack, router, navigate]);
}

/**
 * The keys Settings takes while it shows. Escape closes it unless a layer above or a focused text field takes the key
 * first. The keymap's settings toggle and close-tab shortcuts close it too; while a layer is open they are taken and do
 * nothing, so they neither close Settings under a dialog or recording nor fall through to the window. The text-size keys
 * step the terminals' text size, which Settings shows under Appearance, rather than the browser's zoom, in a browser too
 * (#859, #1162).
 *
 * The root holds these from the moment Settings shows, not the Settings screen: that screen is a chunk of its own, and
 * while it loads the workspace under Settings already takes no keys, so a key pressed then would reach no one (#3101).
 */
export function useSettingsKeys(): void {
  const close = useSettingsClose();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      if (event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
      if (layerOpen() || fieldTakesEscape(event)) return;
      event.preventDefault();
      close();
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [close]);

  useActionHandler("app", (action) => {
    if (action !== "app.settings" && action !== "tab.close" && action !== "pane.close") return false;
    if (!layerOpen()) close();
    return true;
  });
  useActionHandler("app", (action) =>
    ["app.zoom_in", "app.zoom_out", "app.zoom_reset"].includes(action) ? stepTerminalFont(action) : false,
  );
}
