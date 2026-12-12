/**
 * Text waiting for a terminal's view to attach, typed once without Return: a restored command the person runs
 * themselves. One holder for every shell (desktop panes and the phone's terminal), so either view types it.
 */
const waiting = new Map<string, string>();

export function holdTyping(address: string, text: string): void {
  waiting.set(address, text);
}

/** The text held for this terminal, removed so it is typed only once; undefined when none waits. */
export function takeTyping(address: string): string | undefined {
  const text = waiting.get(address);
  waiting.delete(address);
  return text;
}
