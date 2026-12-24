import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Where a remote step notes each wait it was asked to sit through, in seconds, instead of waiting. */
export const WAITED = "waited";

export const waitedSeconds = (home: string): number => {
  const path = join(home, WAITED);
  if (!existsSync(path)) return 0;
  return readFileSync(path, "utf8")
    .trim()
    .split("\n")
    .reduce((sum, seconds) => sum + Number(seconds), 0);
};
