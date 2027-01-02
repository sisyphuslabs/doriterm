import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scratchHcSession } from "./hc-session.ts";

/** What one spec's app runs on: an hc session, a profile and a shell home of its own, so nothing of this machine is read. */
export interface ScratchApp {
  readonly hc: ReturnType<typeof scratchHcSession>;
  /** Always a first run, with nothing saved. */
  readonly profile: string;
  readonly shellHome: string;
  readonly env: Readonly<Record<string, string>>;
}

/**
 * A shell that starts clean: with `ENV` empty neither reads a startup file of this machine. `bash` reads no profile or rc files (macOS's /etc/bashrc sets a prompt with the host and
 * user) and has a plain prompt, so a screenshot shows nothing of this machine.
 */
const SHELLS = {
  sh: { runs: "/bin/sh -i", env: { ENV: "" } },
  bash: {
    runs: "/bin/bash --noprofile --norc -i",
    env: { PS1: "$ ", ENV: "", BASH_SILENCE_DEPRECATION_WARNING: "1" },
  },
} as const;

/** Made only when the tests run, not on --list. Without `shell` the app keeps this machine's shell and home. */
export function scratchApp(
  shell?: keyof typeof SHELLS,
  more: (shellHome: string) => Readonly<Record<string, string>> = () => ({}),
): ScratchApp {
  const hc = scratchHcSession();
  const profile = mkdtempSync(join(tmpdir(), "dd-profile-"));
  const shellHome = mkdtempSync(join(tmpdir(), "dd-shell-"));
  const own = shell === undefined ? undefined : SHELLS[shell];
  if (own !== undefined)
    writeFileSync(join(shellHome, "clean-shell"), `#!/bin/sh\nexec ${own.runs}\n`, { mode: 0o755 });
  const clean =
    own === undefined
      ? {}
      : {
          // A bare name found on PATH, so the terminal title is "clean-shell" rather than a scratch path.
          SHELL: "clean-shell",
          PATH: `${shellHome}:${process.env["PATH"] ?? ""}`,
          HOME: shellHome,
          ...own.env,
        };
  const env = Object.fromEntries(
    Object.entries({ ...process.env, ...hc.env, ...clean, ...more(shellHome) }).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  return { hc, profile, shellHome, env };
}

/** Closes the app, and then takes away what it ran on, also when the app did not close. */
export async function endScratchApp(
  launched: { close(): Promise<void> } | undefined,
  scratch: ScratchApp | undefined,
): Promise<void> {
  try {
    await launched?.close();
  } finally {
    if (scratch !== undefined) {
      try {
        await scratch.hc.dispose();
      } finally {
        rmSync(scratch.profile, { recursive: true, force: true });
        rmSync(scratch.shellHome, { recursive: true, force: true });
      }
    }
  }
}
