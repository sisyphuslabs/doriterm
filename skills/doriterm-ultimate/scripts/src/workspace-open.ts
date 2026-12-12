// dt.workspace.open: a folder (a git worktree, say) as a space, as Doriterm's Worktrees tab opens one
// (sisyphuslabs/doriterm#3209) and herdr-app's worktree mod does (`defaults/mods/worktree/main.js`).
import { commit, type Change, type Deps, type Plan, type Snapshot } from "./commit.ts";
import { spaceFor, tabFor, type SpaceView } from "./doc.ts";
import { DoritermError } from "./errors.ts";
import { LOCAL, onOf } from "./rpc.ts";
import { parseTerminal } from "./terminals.ts";

export type OpenAt = {
  readonly machine?: string;
  readonly name?: string;
  readonly dryRun?: boolean;
};

/** The tab a dry run plans for the shell it would start. */
const PLANNED_SHELL = "(new shell)";

const inside = (dir: string, folder: string): boolean =>
  dir === folder || dir.startsWith(folder === "/" ? "/" : `${folder}/`);

/** Where a space is now (herdr-app's `place`): its first terminal's folder, else the folder it was made in. */
const placeOf = (snap: Snapshot, space: SpaceView): string => {
  for (const tab of space.tabs) {
    for (const terminal of tab.terminals) {
      const cwd = snap.terminals.get(terminal)?.cwd;
      if (cwd !== undefined && cwd !== "") return cwd;
    }
  }
  return space.folder;
};

/** The space already showing `folder`: its place is that folder or inside it; the place closest to it wins. */
export const spaceShowing = (snap: Snapshot, folder: string): SpaceView | undefined =>
  snap.spaces
    .map((space) => ({ space, at: placeOf(snap, space) }))
    .filter(({ at }) => at !== "" && inside(at, folder))
    .toSorted((a, b) => a.at.length - b.at.length)[0]?.space;

const lastPart = (folder: string): string => folder.slice(folder.lastIndexOf("/") + 1) || folder;

export const planOpen =
  (folder: string, terminal: string, name: string) =>
  (snap: Snapshot): Plan => {
    const shown = spaceShowing(snap, folder);
    if (shown !== undefined) {
      return {
        ops: [],
        notes: [`${folder} is already open in ${shown.name === "" ? "a space" : shown.name}`],
      };
    }
    const space = spaceFor(name, folder);
    const tab = tabFor(lastPart(folder), terminal);
    return {
      ops: [
        { kind: "space.add", space },
        { kind: "tab.add", space: String(space["id"]), tab },
      ],
      notes: [],
    };
  };

/**
 * Opens `folder` of machine `at.machine` as a space: nothing when a space already shows it (its name is in the notes),
 * else a shell started there and a new space with that shell's tab, written as one journaled change.
 */
export const openFolder = async (deps: Deps, folder: string, at: OpenAt): Promise<Change> => {
  if (!folder.startsWith("/")) {
    throw new DoritermError(
      "usage",
      `workspace.open needs an absolute folder, got '${folder}'`,
      "pass the folder's absolute path on that machine",
    );
  }
  const clean = folder.length > 1 ? folder.replace(/\/+$/, "") : folder;
  const machine = at.machine ?? LOCAL;
  const label = `open ${clean}`;
  const name = at.name ?? "";
  const planned = await commit(deps, {
    machine,
    label,
    plan: planOpen(clean, PLANNED_SHELL, name),
    dryRun: true,
  });
  if (at.dryRun === true || planned.ops.length === 0) return planned;
  const shell = parseTerminal(
    await deps.rpc("terminal.run", { cwd: clean, ...onOf(machine), outlive_parent: true }),
  );
  const local = shell.address.slice(shell.address.lastIndexOf("/") + 1);
  return commit(deps, { machine, label, plan: planOpen(clean, local, name) });
};
