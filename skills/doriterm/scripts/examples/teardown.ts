// The teardown receipt: remove a folder on each machine and read back, per machine, that it is gone
// and that no process matches the job's pattern. The folder and the pattern reach the script through
// env, never its text: a script that names the job in its own line is matched by `pgrep -f` through
// its `sh -c` wrapper (measured on Linux: 2 processes for a job that had ended).
import type { Doriterm, ExecResult, Fanout } from "../sdk.ts";
import { DoritermError } from "../src/errors.ts";

export type Receipt = { readonly dir: "gone" | "present"; readonly processes: number };

// The machine judges the folder as it resolves there: `..`, links and its own home are unknown here.
const RECEIPT_SCRIPT = `command -v pgrep >/dev/null 2>&1 || { echo "pgrep is missing" >&2; exit 3; }
refuse() { echo "refusing to remove $TEARDOWN_DIR: $1" >&2; exit 4; }
if [ -d "$TEARDOWN_DIR" ]; then
  real=$(cd "$TEARDOWN_DIR" && pwd -P) && home=$(cd "$HOME" && pwd -P) || refuse "it cannot be checked"
  case "$home/" in "\${real%/}/"*) refuse "it is or holds this account's home" ;; esac
  case "\${real%/*}" in "" | /home | /Users) refuse "it is a home or a folder at the root" ;; esac
fi
rm -rf "$TEARDOWN_DIR"
if [ -e "$TEARDOWN_DIR" ]; then echo dir=present; else echo dir=gone; fi
echo "processes=$(pgrep -f "$TEARDOWN_PATTERN" | wc -l | tr -d ' ')"`;

const deepEnough = (dir: string): boolean =>
  dir.startsWith("/") && dir.split("/").filter((part) => part !== "").length >= 2;

const receiptOf = (machine: string, result: ExecResult): Receipt => {
  const dir = /^dir=(gone|present)$/m.exec(result.stdout)?.[1];
  const processes = /^processes=(\d+)$/m.exec(result.stdout)?.[1];
  if (result.exitCode !== 0 || result.timedOut || dir === undefined || processes === undefined) {
    throw new DoritermError(
      "bad_reply",
      `teardown on ${machine}: exit ${String(result.exitCode)}: ${result.stderr || result.stdout}`,
      "the output in the message says why; check the folder and its processes by hand",
    );
  }
  return { dir: dir === "gone" ? "gone" : "present", processes: Number(processes) };
};

/**
 * `dirs` maps each machine to the folder to remove there (an absolute path at least two folders
 * deep, and no home folder or a parent of one: that machine refuses it); `pattern` is the `pgrep -f` regex that matches the job's processes.
 */
export const teardown = async (
  dt: Doriterm,
  dirs: Readonly<Record<string, string>>,
  pattern: string,
): Promise<Fanout<Receipt>> => {
  const shallow = Object.values(dirs).filter((dir) => !deepEnough(dir));
  if (shallow.length > 0) {
    throw new DoritermError(
      "usage",
      `refusing to remove ${shallow.join(", ")}: give an absolute path at least two folders deep`,
      "pass paths like /tmp/run/x, never / or a home folder",
    );
  }
  return dt.machines.fanout(Object.keys(dirs), async (box) =>
    receiptOf(
      box.name,
      await box.exec(RECEIPT_SCRIPT, {
        env: { TEARDOWN_DIR: dirs[box.name] ?? "", TEARDOWN_PATTERN: pattern },
      }),
    ),
  );
};
