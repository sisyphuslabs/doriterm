// The state of one repository path on each machine: head, branch, dirty, behind. The remote side
// prints `key=value` lines (a branch or a path can hold any character JSON would need escaped);
// a path that is not a repository answers `{ repo: false, exists }`, never an empty row, and a
// leading `~/` is the remote home (the path travels in env, where no shell expands it). `behind` counts
// commits on the upstream as last fetched: this reads, it does not fetch.
import type { Doriterm, Fanout, Machine, Selector } from "../sdk.ts";
import { DoritermError } from "../src/errors.ts";

export type Checkout =
  | { readonly path: string; readonly repo: false; readonly exists: boolean }
  | {
      readonly path: string;
      readonly repo: true;
      readonly root: string;
      readonly head: string;
      /** undefined on a detached head. */
      readonly branch: string | undefined;
      readonly dirty: boolean;
      /** Paths `git status` lists, untracked included. */
      readonly changed: number;
      /** undefined when the branch has no upstream. */
      readonly upstream: string | undefined;
      readonly behind: number | undefined;
      readonly ahead: number | undefined;
    };

const CHECKOUT_SCRIPT = `command -v git >/dev/null 2>&1 || { echo "git is missing" >&2; exit 3; }
case $REPO in "~") REPO=$HOME ;; "~/"*) REPO="$HOME/\${REPO#"~/"}" ;; esac
[ -d "$REPO" ] || { echo repo=false; echo exists=false; exit 0; }
root=$(git -C "$REPO" rev-parse --show-toplevel 2>/dev/null) || { echo repo=false; exit 0; }
echo repo=true
echo "root=$root"
echo "head=$(git -C "$REPO" rev-parse HEAD 2>/dev/null)"
echo "branch=$(git -C "$REPO" symbolic-ref --short -q HEAD)"
echo "changed=$(git -C "$REPO" status --porcelain | wc -l | tr -d ' ')"
if up=$(git -C "$REPO" rev-parse --abbrev-ref --symbolic-full-name '@{upstream}' 2>/dev/null); then
  echo "upstream=$up"
  set -- $(git -C "$REPO" rev-list --left-right --count 'HEAD...@{upstream}')
  echo "ahead=$1"; echo "behind=$2"
fi`;

export const checkout = async (box: Machine, path: string): Promise<Checkout> => {
  const result = await box.exec(CHECKOUT_SCRIPT, { env: { REPO: path }, timeoutSeconds: 30 });
  if (result.exitCode !== 0 || result.timedOut || result.truncated) {
    throw new DoritermError(
      "bad_reply",
      `checkout on ${box.name}: exit ${String(result.exitCode)}: ${result.stderr}`,
      "the stderr in the message says why; check that REPO is a git checkout on that machine",
    );
  }
  const facts = new Map(
    result.stdout.split("\n").flatMap((line): [string, string][] => {
      const at = line.indexOf("=");
      return at > 0 ? [[line.slice(0, at), line.slice(at + 1)]] : [];
    }),
  );
  if (facts.get("repo") !== "true")
    return { path, repo: false, exists: facts.get("exists") !== "false" };
  const known = (key: string): string | undefined => {
    const value = facts.get(key);
    return value === undefined || value === "" ? undefined : value;
  };
  const counted = (key: string): number | undefined => {
    const value = known(key);
    return value === undefined ? undefined : Number(value);
  };
  const changed = counted("changed") ?? 0;
  return {
    path,
    repo: true,
    root: known("root") ?? path,
    head: known("head") ?? "",
    branch: known("branch"),
    dirty: changed > 0,
    changed,
    upstream: known("upstream"),
    behind: counted("behind"),
    ahead: counted("ahead"),
  };
};

export const checkouts = (
  dt: Doriterm,
  selector: Selector,
  path: string,
): Promise<Fanout<Checkout>> => dt.machines.fanout(selector, (box) => checkout(box, path));
