// What a stopped terminal ran, as the app reads it (apps/web/src/sessions/command-label.ts and restorable.ts).
/** The app's `SHELLS` (apps/web/src/workspace/model.ts). */
const SHELLS = new Set([
  ..."zsh bash fish sh dash nu pwsh powershell cmd elvish xonsh tcsh csh ksh ion".split(" "),
]);
const AGENTS = new Set(["omo", "claude", "codex", "opencode"]);
const WRAPPERS = new Set(["env", "nice", "nohup", "exec", "sudo"]);

const base = (word: string): string => word.split("/").at(-1) ?? word;

/** The app's `isShell`: `cmd.exe` and `C:\Windows\System32\cmd.exe` are `cmd`. */
const isShell = (program: string): boolean =>
  SHELLS.has((program.split(/[/\\]/).at(-1) ?? "").replace(/^-+/, "").replace(/\.exe$/i, ""));

/** The program and its arguments, past env wrappers with their options and settings. */
const unwrapped = (argv: readonly string[]): readonly string[] => {
  const at = argv.findIndex(
    (word) => !WRAPPERS.has(base(word)) && !word.startsWith("-") && !word.includes("="),
  );
  return at < 0 ? [] : [base(argv[at] ?? ""), ...argv.slice(at + 1)];
};

/** The script a shell was given by `-c`, `-lc` or the like, which hc also starts a command line with. */
const scriptOf = ([program = "", flag = "", script]: readonly string[]): string | undefined =>
  isShell(program) && /^-[a-z]*c$/.test(flag) ? script : undefined;

// CSI and OSC sequences (an OSC with its text, to BEL or ST), and any other pair that ESC starts.
const SEQUENCES = new RegExp(
  String.raw`\u001b(?:\][^]*?(?:\u0007|\u001b\\|$)|\[[^@-~]*[@-~]?|[^]?)`,
  "g",
);

/** The app's `stripControls`, C1 controls too: a program's text without what acts on a terminal. */
export const stripControls = (text: string): string =>
  text
    .replace(SEQUENCES, "")
    .replace(/\p{Cc}/gu, " ")
    .split(" ")
    .filter((word) => word !== "" && !/\\(?:033|x1b|e)\]/i.test(word))
    .join(" ");

/** The program a person recognises in a command line, past shell and env wrappers. */
export const programOf = (argv: readonly string[]): string => {
  const command = unwrapped(argv);
  const script = scriptOf(command);
  return script === undefined
    ? stripControls(command[0] ?? base(argv[0] ?? ""))
    : programOf(stripControls(script).split(" "));
};

/** An option that only sets a shell up: not `-c` with its command attached, nor `--command=...`. */
const setsUp = (word: string): boolean =>
  word.startsWith("-") && !word.includes("=") && !/^-[^-]*c/i.test(word);

/** Whether running it again repeats nothing: an agent, or a shell given no script or command. */
export const rerunsSafely = (argv: readonly string[]): boolean => {
  const command = unwrapped(argv);
  const [program = "", ...rest] = command;
  if (AGENTS.has(program)) return true;
  const script = scriptOf(command);
  if (script === undefined) return isShell(program) && rest.every(setsUp);
  return !/[;&|<>`$()\n]/.test(script) && rerunsSafely(script.split(" "));
};
