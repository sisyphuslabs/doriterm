import type { TerminalInput } from "./terminal-view-props.ts";

export const textOf = (data: TerminalInput): string =>
  typeof data === "string" ? data : new TextDecoder().decode(data);
/**
 * Enter, in the legacy encoding and the kitty one: there with Caps Lock and Num Lock too, and held down. With Ctrl, Shift
 * or Alt it is another key, which programs take for a new line in the same text.
 */
const ENTERS = [
  "\r",
  "\n",
  "\u001b[13u",
  ...[1, 65, 129, 193].flatMap((locks) => ["", ":1", ":2"].map((event) => `\u001b[13;${locks}${event}u`)),
];
/** What leaves nothing half-typed at a prompt: Enter and Ctrl+C. */
const LINE_ENDS = [...ENTERS, "\u0003"];
/** Whether `text` holds an Enter, with which a line runs. */
export const runsLine = (text: string): boolean => ENTERS.some((enter) => text.includes(enter));
/** Ctrl+C behind its escape, as the kitty protocol (Caps Lock and Num Lock too, not its release) and xterm write it. */
const INTERRUPT = /^(?:\[99(?::[\d:]*)?;(?:5|69|133|197)(?::[12])?(?:;[\d:]*)?u|\[27;5;99~)$/;
export const isInterrupt = (text: string): boolean =>
  text === "\u0003" || (text.startsWith("\u001b") && INTERRUPT.test(text.slice(1)));
/** Ctrl+C, Ctrl+Z and Ctrl+\\: a terminal turns them into a signal, and a shell can lose or join what arrives with them. */
export const isSignal = (text: string): boolean => text === "\u001a" || text === "\u001c" || isInterrupt(text);
/** Puts nothing at a prompt and takes nothing from it: a signal, Ctrl+D or Ctrl+L. */
export const addsNothing = (text: string): boolean => text === "\u0004" || text === "\u000c" || isSignal(text);
/**
 * Whether a line is half-typed once `text` went out behind one that was (`begun`) or was not. Other keys that leave none
 * (Ctrl+U, Escape, an arrow into the shell's history) still count as begun: one line of the notice too many.
 */
export function lineBegunAfter(text: string, begun: boolean): boolean {
  if (isInterrupt(text)) return false;
  if (addsNothing(text)) return begun;
  const end = Math.max(...LINE_ENDS.map((each) => (text.includes(each) ? text.lastIndexOf(each) + each.length : -1)));
  return end === -1 ? begun || text !== "" : end < text.length;
}
