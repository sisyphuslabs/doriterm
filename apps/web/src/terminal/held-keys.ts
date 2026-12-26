const isF8 = (event: KeyboardEvent): boolean =>
  event.key === "F8" && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey;

const take = (event: KeyboardEvent): void => {
  event.preventDefault();
  event.stopImmediatePropagation();
};

/**
 * F8 answers for a held terminal while the keyboard is in it. The program gets neither the press, which would delete a
 * file in some, nor its repeats, nor its release, though the input is open again by then.
 */
export function answersHeld(terminal: HTMLElement, answer: () => void): () => void {
  const view = terminal.ownerDocument.defaultView;
  if (view === null) return () => undefined;
  const pressed = (event: KeyboardEvent): void => {
    if (!isF8(event) || !(event.target instanceof Node) || !terminal.contains(event.target)) return;
    take(event);
    if (event.repeat) return;
    const rest = (next: KeyboardEvent): void => {
      if (next.key !== "F8" || (next.type === "keydown" && !next.repeat)) return;
      take(next);
      if (next.type === "keyup") over();
    };
    const over = (): void => {
      view.removeEventListener("keydown", rest, true);
      view.removeEventListener("keyup", rest, true);
      view.removeEventListener("blur", over);
    };
    view.addEventListener("keydown", rest, true);
    view.addEventListener("keyup", rest, true);
    view.addEventListener("blur", over);
    answer();
  };
  view.addEventListener("keydown", pressed, true);
  return () => view.removeEventListener("keydown", pressed, true);
}
