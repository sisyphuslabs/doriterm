import type { TerminalPort } from "../terminal/terminal-port.ts";

/**
 * Sends the input card's draft and presses Return. A draft of several lines is one prompt (#2773): it is pasted, so a
 * program that asked for bracketed paste (a shell, an agent) takes it whole, and Return follows once the paste is in,
 * after clipboard-paste-protection's Paste and never ahead of it. A single line is typed as before. `refocus` returns
 * the focus to the card's field once the draft is out, since the paste dialog takes it while it is open.
 */
export function sendDraft(port: TerminalPort | null, text: string, refocus?: () => void): void {
  if (port === null) return;
  if (/[\r\n]/.test(text))
    port.paste(text, () => {
      port.send("\r");
      refocus?.();
    });
  else port.send(`${text}\r`);
}
