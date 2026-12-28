import { head } from "./this-machine.ts";

/** Words that may stand before the program of a command line. */
const BEFORE: ReadonlySet<string> = new Set(
  "env command exec nohup sudo time timeout nice setsid then do else if while until ! {".split(" "),
);
const SETTING = /^(?:-.*|[A-Za-z_][A-Za-z0-9_]*=.*|[0-9.]+[smhd]?)$/;
const SHELLS: ReadonlySet<string> = new Set("sh bash zsh dash ksh fish pwsh powershell cmd".split(" "));
const SHELL_LINE = /^(?:-[a-z]*c|-command|\/c)$/i;
const TYPING: ReadonlySet<string> = new Set(["send", "keys"]);

/** The commands of one shell line, each as its words: quotes hold a word together, and an operator in them is text. */
function commandsOf(line: string): readonly (readonly string[])[] {
  const commands: string[][] = [[]];
  let word: string | undefined;
  let quote: string | undefined;
  let escaped = false;
  for (const char of `${line}\n`) {
    if (escaped || (quote !== undefined && char !== quote)) {
      // Before a letter or a digit it stands in a path.
      word = (word ?? "") + (escaped && /[a-z0-9]/i.test(char) ? "\\" : "") + char;
      escaped = false;
    } else if (char === quote) quote = undefined;
    else if (char === "'" || char === '"') {
      quote = char;
      word ??= "";
    } else if (char === "\\") escaped = true;
    else if (" \t\n;&|()`".includes(char)) {
      if (word !== undefined) commands.at(-1)?.push(word);
      word = undefined;
      if (char !== " " && char !== "\t") commands.push([]);
    } else word = (word ?? "") + char;
  }
  return commands;
}

/** Whether a program and its arguments are `hc send` or `hc keys`, also behind a shell or another `hc exec`. */
function types(words: readonly string[]): boolean {
  const at = words.findIndex(
    (word, index) => !BEFORE.has(word) && (index === 0 || !SETTING.test(word)) && !word.includes("="),
  );
  const [program = "", ...rest] = at === -1 ? [] : words.slice(at);
  const name = (program.split(/[\\/]/).at(-1) ?? "").toLowerCase().replace(/\.exe$/, "");
  if (SHELLS.has(name)) {
    const line = rest.findIndex((word) => SHELL_LINE.test(word));
    return line !== -1 && commandsOf(rest[line + 1] ?? "").some(types);
  }
  if (name !== "hc" && name !== "herdr-core") return false;
  const verb = rest.findIndex((word) => !word.startsWith("-"));
  const [said = "", ...args] = verb === -1 ? [] : rest.slice(verb);
  return TYPING.has(said) || ((said === "exec" || said === "run") && startsTyping(args));
}

/** Whether what `exec` or `run` is given to start types into a terminal: `args` are the words after the verb. */
export function startsTyping(args: readonly string[]): boolean {
  const program = args.slice(head(args).length - 1);
  const [only = ""] = program;
  return program.length === 1 ? commandsOf(only).some(types) : types(program);
}
