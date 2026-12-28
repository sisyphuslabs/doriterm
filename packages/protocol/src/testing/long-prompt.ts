/** Claude Code's Bash permission as it draws one of `command.length` lines, `width` columns wide. */
export function longPermission(command: readonly string[], width = 36): string[] {
  const rule = (of: string) => of.repeat(width);
  return [
    rule("─"),
    " Bash command",
    " Create the probe files",
    rule("╌"),
    ...command.map((line) => ` ${line}`),
    rule("╌"),
    " Do you want to proceed?",
    " ❯ 1. Yes",
    "   2. Yes, and don't ask again for bash",
    "   3. No",
    "",
    " Esc to cancel · Tab to amend",
  ];
}

export const steps = (count: number, word = "step"): string[] =>
  Array.from({ length: count }, (_, index) => `echo ${word} ${index + 1}`);

/** What a screen of `rows` shows of `lines`, and what stands above it. */
export const onScreen = (lines: readonly string[], rows = 23) => ({
  screen: lines.slice(-rows).join("\n"),
  above: lines.slice(0, Math.max(0, lines.length - rows)).join("\n"),
});
