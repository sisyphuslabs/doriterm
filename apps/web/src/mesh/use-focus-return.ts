import { useCallback, useEffect, useRef } from "react";

/**
 * The card never takes focus from a terminal, but a person may tab or click into it; when it leaves (answered, Not now)
 * with focus inside, focus goes back to where it came from instead of falling to the page body.
 */
export function useFocusReturn(): (node: HTMLElement | null) => void {
  const card = useRef<HTMLElement | null>(null);
  const came = useRef<HTMLElement | null>(null);
  const onFocusIn = useCallback((event: FocusEvent) => {
    const from = event.relatedTarget;
    if (from instanceof HTMLElement && card.current?.contains(from) !== true) came.current = from;
  }, []);
  useEffect(
    () => () => {
      const from = came.current;
      const inside =
        card.current?.contains(document.activeElement) === true || document.activeElement === document.body;
      if (from !== null && from.isConnected && inside) from.focus({ preventScroll: true });
    },
    [],
  );
  return useCallback(
    (node: HTMLElement | null) => {
      card.current?.removeEventListener("focusin", onFocusIn);
      card.current = node ?? card.current;
      node?.addEventListener("focusin", onFocusIn);
    },
    [onFocusIn],
  );
}
