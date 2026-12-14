// A remote path reaches the far machine as an argument or an RPC field, never through a shell, so
// a leading ~ would name a folder called "~" in the far working folder instead of the far home.
import type { Fail } from "./kinds.ts";

/** The path as given; one that starts with ~ is refused before anything is read or written. */
export const farPath = (fail: Fail, path: string): string => {
  if (path !== "~" && !path.startsWith("~/")) return path;
  throw fail(
    "usage",
    "tilde_path",
    `${path}: a remote path is not expanded by a shell, so ~ is not the far home`,
    "drop the leading ~/ (a relative path starts in the far home) or give an absolute path",
  );
};
