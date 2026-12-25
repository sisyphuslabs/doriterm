/** Input typed as the line to the other computer goes: what arrives, how old it is then, and what the page says. */
import { terminalOf } from "./fault.ts";
import { came, focus, paste, textIn } from "./hands.ts";
import type { Gone } from "./other-computer.ts";
import { told } from "./other-terminal.ts";
import type { Opened } from "./places.ts";

const KEYS = "abcdefghijklmnopqrst";
const COMMAND = "echo old-command\r";
/** Typed before the line goes; the command only once it is away. */
const BEFORE = 5;
const LATE_MS = 10_000;
const BLOCK = Array.from({ length: 937 }, (_, at) => `${String(at).padStart(8, "0")}:${"x".repeat(54)}`).join("\r");

export type Input = "20 keys" | "command + Enter" | "60 KB + Enter";
interface Break {
  readonly seconds: number;
  readonly how: "ends" | "stands";
  readonly input: Input;
  /** Whether a host of ours stands before the other core; to one added by hand the line goes straight. */
  readonly judged: boolean;
}

export async function typedInBreak(
  opened: Opened,
  other: Gone,
  file: string,
  { seconds, how, input, judged }: Break,
): Promise<{ readonly verdict: "ok" | "limit" | "FAIL"; readonly said: string }> {
  const { page } = opened;
  const start = textIn(file).length;
  // A terminal gives a line end of a paste as Enter.
  const given = (): string => textIn(file).slice(start).replaceAll("\n", "\r");
  const keys = input === "20 keys";
  const pasted = input === "60 KB + Enter";
  const text = keys ? KEYS : pasted ? `${BLOCK}\r` : COMMAND;
  await terminalOf(page).getByRole("textbox").focus();
  const from = Date.now();
  if (!keys) {
    other.away(how);
    await Bun.sleep(Math.min(3_000, seconds * 500));
  }
  const pressedAt: number[] = [];
  let enterAt = 0;
  if (pasted) {
    await paste(terminalOf(page), BLOCK.replaceAll("\r", "\n"));
    await page.getByRole("button", { name: "Paste", exact: true }).click({ timeout: 30_000 });
    await focus(terminalOf(page));
    await page.keyboard.press("Enter");
    enterAt = Date.now();
  }
  const first = Date.now();
  for (const [at, key] of (pasted ? [] : [...text]).entries()) {
    // oxlint-disable-next-line no-await-in-loop -- each key at its own time
    await Bun.sleep(Math.max(0, first + at * (keys ? 100 : 20) - Date.now()));
    if (keys && at === BEFORE) other.away(how);
    pressedAt.push(Date.now());
    // oxlint-disable-next-line no-await-in-loop -- as above
    await page.keyboard.press(key === "\r" ? "Enter" : key === " " ? "Space" : key);
  }
  let oldest = 0;
  let seen = given().length;
  let grew = Date.now();
  const look = (): void => {
    const now = given().length;
    if (now === seen) return;
    grew = Date.now();
    // What came may have a gap: its own place in the text says when it was pressed.
    if (pasted) oldest = Math.max(oldest, grew - enterAt);
    else
      for (const key of given().slice(seen)) {
        const at = text.indexOf(key);
        if (at >= 0) oldest = Math.max(oldest, grew - (pressedAt[at] ?? grew));
      }
    seen = now;
  };
  const watching = setInterval(look, 20);
  await Bun.sleep(Math.max(0, from + seconds * 1_000 - Date.now()));
  const during = await told(opened);
  await other.back();
  await came("quiet for 12 s", 90_000, () => Date.now() - Math.max(grew, from + seconds * 1_000) > 12_000);
  clearInterval(watching);
  look();
  const words = (await told(opened)) || during;
  const arrived = given();
  const whole = arrived === text;
  const gap = !text.startsWith(arrived);
  const late = oldest > LATE_MS;
  const became = whole ? "whole" : gap ? "WITH A GAP" : `the first ${arrived.length} of ${text.length}`;
  const stopped = late ? `NOT STOPPED, ${(oldest / 1000).toFixed(0)} s old` : whole ? "in time" : "stopped";
  const silent = words === "";
  const good = !late && !gap && (whole || !silent);
  // Nobody can refuse it there (#5286): then it has to be told.
  const limit = late && !judged && !gap && !silent;
  const verdict = good ? "ok" : limit ? "limit" : "FAIL";
  return { verdict, said: `${became}; ${stopped}; ${silent ? "nothing said" : "told"}` };
}
