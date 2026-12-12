const WRAPPERS: ReadonlySet<string> = new Set(["env", "nice", "nohup", "exec", "sudo"]);
const SHELLS: ReadonlySet<string> = new Set(["sh", "bash", "zsh", "dash"]);
const MAX = 48;

/**
 * Removes terminal control sequences (CSI, OSC up to BEL or ST, other ESC pairs) and every other control character, so
 * a stored command line can never draw escape bytes or carry an OSC payload into the page.
 */
export function stripControls(text: string): string {
  const ESC = 0x1b;
  const BEL = 0x07;
  let out = "";
  let i = 0;
  while (i < text.length) {
    const code = text.charCodeAt(i);
    if (code === ESC) {
      const kind = text[i + 1];
      if (kind === "]") {
        // OSC: up to BEL or ESC \ (string terminator), payload and all.
        i += 2;
        while (i < text.length && text.charCodeAt(i) !== BEL && !(text.charCodeAt(i) === ESC && text[i + 1] === "\\"))
          i++;
        i += text.charCodeAt(i) === BEL ? 1 : 2;
      } else if (kind === "[") {
        // CSI: parameters and intermediates, then one final byte in @-~.
        i += 2;
        while (i < text.length && !(text.charCodeAt(i) >= 0x40 && text.charCodeAt(i) <= 0x7e)) i++;
        i++;
      } else {
        i += 2;
      }
      continue;
    }
    out += code < 0x20 || code === 0x7f ? " " : text[i];
    i++;
  }
  // A command quoted with a literal \033] escape carries the same OSC payload as text: drop it to the next space.
  return out
    .split(" ")
    .filter((word) => word !== "" && !/\\(?:033|x1b|e)\]/i.test(word))
    .join(" ");
}

/** Caps a label at MAX characters with an ellipsis, so one row never runs past its column. */
export function capped(text: string): string {
  return text.length <= MAX ? text : `${text.slice(0, MAX - 1)}\u2026`;
}

const base = (word: string): string => word.split("/").at(-1) ?? word;

/**
 * The program a person recognises in a command line: the first word after any shell or env wrapper and its options
 * and settings; `sh -c "<script>"` is named by the script's own first word.
 */
export function programOf(argv: readonly string[]): string {
  const words = [...argv];
  while (words.length > 0) {
    const word = words.shift() ?? "";
    const name = base(word);
    // A shell running a script is named by the script; a shell on its own is the shell.
    if (SHELLS.has(name) && words[0] === "-c" && words[1] !== undefined) {
      return programOf(stripControls(words[1]).split(" "));
    }
    if (WRAPPERS.has(name)) continue;
    if (word.startsWith("-") || word.includes("=")) continue;
    return stripControls(name);
  }
  return argv.length === 0 ? "" : stripControls(base(argv[0] ?? ""));
}

/** The command as a row may show it: no control bytes, one line, capped. The full text is for Peek and the tooltip. */
export const commandLabel = (argv: readonly string[]): string => capped(stripControls(argv.join(" ")));
