import type { TerminalLink } from "./links.ts";

/**
 * A relative path printed in a terminal, from the terminal's working folder (absolute, as the core reports it), with
 * `.` and `..` taken out; null when there is no absolute folder to start from.
 */
export function fromFolder(path: string, cwd: string | null): string | null {
  if (cwd === null || !cwd.startsWith("/")) return null;
  const parts: string[] = [];
  for (const part of `${cwd}/${path}`.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return `/${parts.join("/")}`;
}

/** The most files one pane remembers, and the most it asks the core about at once. */
const REMEMBERED = 256;
const ASKING = 4;

/**
 * Which absolute paths are files, as one pane has asked its core: remembered (the least recently read forgotten past
 * `REMEMBERED`), and each asked once at a time. A check that fails is not remembered, so the next look asks again.
 */
export class FileChecks {
  readonly #check: (path: string) => Promise<boolean>;
  readonly #known = new Map<string, boolean>();
  readonly #asking = new Map<string, Promise<boolean>>();

  constructor(check: (path: string) => Promise<boolean>) {
    this.#check = check;
  }

  /** What is known of `path`; undefined until it has been asked. */
  known(path: string): boolean | undefined {
    const known = this.#known.get(path);
    if (known !== undefined) {
      this.#known.delete(path);
      this.#known.set(path, known);
    }
    return known;
  }

  /** Whether `path` is a file; past `ASKING` checks at once, false without asking (a later look asks). */
  ask(path: string): Promise<boolean> {
    const known = this.known(path);
    if (known !== undefined) return Promise.resolve(known);
    const asking = this.#asking.get(path);
    if (asking !== undefined) return asking;
    if (this.#asking.size >= ASKING) return Promise.resolve(false);
    const answer = this.#check(path).then(
      (file) => {
        this.#known.set(path, file);
        const oldest = this.#known.keys().next();
        if (this.#known.size > REMEMBERED && !oldest.done) this.#known.delete(oldest.value);
        return file;
      },
      // An unanswered check (the machine away, a timeout) shows no link now and is asked again on the next look.
      () => false,
    );
    const settled = answer.finally(() => this.#asking.delete(path));
    this.#asking.set(path, settled);
    return settled;
  }
}

/**
 * A link as it opens: a relative file path becomes the absolute path of a file that is there, or no link at all; any
 * other link is as found. A path not yet checked gives the check, which resolves to the link or null.
 */
export function confirmed(
  link: TerminalLink | null,
  cwd: string | null,
  checks: FileChecks,
): TerminalLink | null | Promise<TerminalLink | null> {
  if (link?.path === undefined || link.relative !== true) return link;
  const path = fromFolder(link.path, cwd);
  if (path === null) return null;
  const found = { ...link, path, relative: false };
  const known = checks.known(path);
  if (known !== undefined) return known ? found : null;
  return checks.ask(path).then((file) => (file ? found : null));
}
