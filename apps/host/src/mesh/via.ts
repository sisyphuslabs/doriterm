import { checkName } from "@doriface/crypto";
import { HOST_ID_PATTERN } from "@doriface/relay-client";

/** POSIX single quotes: herdr runs `sh -c "<via> \"$1\""`, so both paths must survive any character. */
export const shellQuote = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;

/** PowerShell single-quote characters: `'` and U+2018-U+201B (PowerShell CharTraits.IsSingleQuote). */
const SINGLE_QUOTES = /['\u2018\u2019\u201A\u201B]/g;

/**
 * PowerShell literal quoting: single-quoted, doubling every quote character PowerShell reads as a single quote (`'` and
 * U+2018, U+2019, U+201A, U+201B), since any of them would end the string early. Inside single quotes `$`, a backtick
 * and a double quote stay literal, where PowerShell double quotes expand `$` and backticks. This is for a person's
 * shell; `windowsQuote` below is for `CommandLineToArgvW`, which is a different parser.
 */
export const powerShellQuote = (text: string): string => `'${text.replace(SINGLE_QUOTES, (quote) => quote + quote)}'`;

/**
 * One Windows argument, as `CommandLineToArgvW` reads it: double-quoted, with a trailing run of backslashes doubled
 * so it cannot escape the closing quote. A Windows path holds no `"`, so one in a path is refused, not escaped.
 */
function windowsQuote(text: string): string {
  if (text.includes('"')) throw new TypeError(`a Windows path holds no quote: ${JSON.stringify(text)}`);
  return `"${text.replace(/\\+$/, (run) => run + run)}"`;
}

const isWindows = (platform: NodeJS.Platform): boolean => platform === "win32";

type Line = "--mesh" | "--attached";

const prefixOf = (program: string, stateDir: string, platform: NodeJS.Platform, line: Line = "--mesh"): string => {
  const quote = isWindows(platform) ? windowsQuote : shellQuote;
  return `${quote(program)} connect ${line} --state-dir ${quote(stateDir)} `;
};

/** The via of `line` with its arguments: on POSIX `exec`, so the shell herdr owns is replaced by the bridge. */
function viaOf(program: string, stateDir: string, args: string, platform: NodeJS.Platform, line: Line): string {
  if (isWindows(platform)) {
    if (!/\.exe$/i.test(program)) {
      throw new TypeError(
        `a Windows mesh line starts a program, not ${JSON.stringify(program)}: run the compiled host`,
      );
    }
    return `${prefixOf(program, stateDir, platform, line)}${args}`;
  }
  // hc owns and kills its sh child when the hello fails. Replace that shell so it owns the bridge itself.
  return `exec ${prefixOf(program, stateDir, platform, line)}${args}`;
}

/** What follows this host's own prefix for `line` in `target`, or undefined when `target` is not of that form. */
function argsOf(target: string, program: string, stateDir: string, platform: NodeJS.Platform, line: Line) {
  // Previously stored POSIX lines have no exec prefix; they still belong to this host.
  const exec = !isWindows(platform) && target.startsWith("exec ") ? "exec " : "";
  let prefix: string;
  try {
    prefix = `${exec}${prefixOf(program, stateDir, platform, line)}`;
  } catch {
    return undefined;
  }
  return target.startsWith(prefix) ? target.slice(prefix.length) : undefined;
}

/**
 * The pinned `via` of a mesh line (section 7.2). On POSIX herdr runs it in `sh -c`; the hostId goes there unquoted, so
 * it must be one: `[a-z2-7]` only, which the shell cannot read as anything but a word. On Windows there is no `sh`: the
 * via is the program and its arguments, started directly with the line as one more argument (#1385), so the program
 * must be one Windows can start - the compiled host, never a script.
 */
export function meshVia(program: string, stateDir: string, hostId: string, platform = process.platform): string {
  if (!HOST_ID_PATTERN.test(hostId)) throw new TypeError(`not a hostId: ${JSON.stringify(hostId)}`);
  return viaOf(program, stateDir, hostId, platform, "--mesh");
}

/**
 * The member a machine's `via` reaches, when it is exactly this host's mesh form: this binary, `--mesh`, this state
 * dir. Any other command, a bare `doriface-host connect` among them, is not a mesh machine.
 */
export function meshHostOf(
  target: string,
  program: string,
  stateDir: string,
  platform = process.platform,
): string | undefined {
  const hostId = argsOf(target, program, stateDir, platform, "--mesh");
  return hostId !== undefined && HOST_ID_PATTERN.test(hostId) ? hostId : undefined;
}

/** A machine attached to a member's core, as this core reaches it: through that member (#2997). */
export interface AttachedLine {
  readonly hostId: string;
  /** What the member's own core calls the machine. */
  readonly name: string;
}

/**
 * The via of a machine attached to the member `hostId`'s core under `name`: the host here dials that member, which runs
 * its own reach to the machine. Both words go to `sh -c` unquoted, so each must be one: a hostId and a herdr name are.
 */
export function attachedVia(
  program: string,
  stateDir: string,
  line: AttachedLine,
  platform = process.platform,
): string {
  if (!HOST_ID_PATTERN.test(line.hostId)) throw new TypeError(`not a hostId: ${JSON.stringify(line.hostId)}`);
  if (!checkName(line.name)) throw new TypeError(`not a machine name: ${JSON.stringify(line.name)}`);
  return viaOf(program, stateDir, `${line.hostId} ${line.name}`, platform, "--attached");
}

/** The member and name an attached machine's `via` reaches, when it is exactly this host's form. */
export function attachedOf(
  target: string,
  program: string,
  stateDir: string,
  platform = process.platform,
): AttachedLine | undefined {
  const args = argsOf(target, program, stateDir, platform, "--attached")?.split(" ");
  if (args?.length !== 2) return undefined;
  const [hostId = "", name = ""] = args;
  return HOST_ID_PATTERN.test(hostId) && checkName(name) ? { hostId, name } : undefined;
}
