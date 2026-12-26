import { pathParts, programName, type Terminal } from "@doriface/protocol";
import { isOpeningName } from "../terminal/opening-attach.ts";
import { TITLE_LABEL } from "./session-actions.ts";

/** Names a client or an agent gave a terminal only to find it again (#1351): never a name a person reads. */
const HANDLE = /^(?:opened|restored|moved|mv)-|^t\d+$|^[0-9a-f]{8,}$/i;

/** Whether a name is an internal handle (`opened-…`, `restored-…`, `mv-…`, `moved-…`, a raw address or id). */
const PROMPT = /^[\w.-]+@[\w.-]+[: ]/;

export const isHandle = (name: string): boolean => isOpeningName(name) || HANDLE.test(name.split("/").at(-1) ?? name);

/**
 * An agent's conversation title without its program's decoration: OmO sets `OmO - <task> - <user>`, others
 * `<program> - <task>` or `<task> - <program>`. A title that only names the program, a folder or `~` is no title.
 */
export function conversationTitle(title: string | undefined, program: string, cwd: string): string | undefined {
  if (title === undefined) return undefined;
  // Codex redraws this token ten times a second. Its activity is already shown by the agent status.
  const task = program.toLowerCase() === "codex" ? title.replace(/^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] /u, "") : title;
  const parts = task.split(" - ").map((part) => part.trim());
  const names = new Set([program.toLowerCase(), "omo", "dori"]);
  if (parts.length > 1 && names.has((parts[0] ?? "").toLowerCase())) parts.shift();
  if (parts.length > 1 && names.has((parts.at(-1) ?? "").toLowerCase())) parts.pop();
  // OmO's last part is the user it runs as: a single word after the task.
  if (parts.length > 1 && /^[\w.-]+$/.test(parts.at(-1) ?? "")) parts.pop();
  const rest = parts.join(" - ").trim();
  const folder = pathParts(cwd).at(-1) ?? "";
  const bare = rest.replace(/^[~/]+|[/]+$/g, "").toLowerCase();
  if (rest === "" || bare === "" || names.has(bare) || bare === folder.toLowerCase() || rest === cwd) return undefined;
  return isHandle(rest) ? undefined : rest;
}

/**
 * A tab's name. A tab of one terminal is that terminal, so the terminal's rename label names it before the name saved in
 * the layout: every client writes that label (this app's tab and session Rename, herdr-app, `hc label`), and a rename
 * made on any of them reads the same on the strip, the phone's lists and its header.
 */
export function tabName(saved: string, sole: Terminal | undefined): string {
  const renamed = sole?.labels[TITLE_LABEL];
  return renamed !== undefined && renamed !== "" && !isHandle(renamed) ? renamed : saved;
}

/**
 * The one name a terminal goes by on every surface (tab, Agents card, Spaces, phone header, notifications), as Ovis
 * reads it: the rename a person gave it (the `herdr.name` label), else its agent's conversation title, else the name it
 * was started with, else `program · folder`. Internal handles (`opened-`, `restored-`, `mv-`, raw ids) never show.
 */
export function terminalTitle(terminal: Terminal): string {
  const renamed = terminal.labels[TITLE_LABEL];
  if (renamed !== undefined && renamed !== "" && !isHandle(renamed)) return renamed;
  const front = terminal.foreground?.argv[0] ?? terminal.foreground?.name ?? terminal.argv[0] ?? "";
  const program = terminal.status?.app ?? programName(front);
  const cwd = terminal.foreground?.cwd ?? terminal.cwd;
  // A shell's prompt title (`user@host: ~/dir`) flaps with every command and names only the place: no name.
  const window = terminal.title !== undefined && PROMPT.test(terminal.title) ? undefined : terminal.title;
  const said = conversationTitle(terminal.status?.title, program, cwd) ?? conversationTitle(window, program, cwd);
  if (said !== undefined) return said;
  const given = terminal.name ?? "";
  if (given !== "" && !isHandle(given)) return given;
  const folder = pathParts(cwd).at(-1) ?? cwd;
  return program === "" ? folder : `${program} · ${folder}`;
}
