import { commit, snapshot, type Change, type Deps, type Plan, type Snapshot } from "./commit.ts";
import { readDoc, tabFor, viewOf } from "./doc.ts";
import { DoritermError, NEXT_STEP } from "./errors.ts";
import { loadConfig, planOrganize, planSyncNames } from "./organize.ts";
import { tabNameOf } from "./project.ts";
import { LOCAL } from "./rpc.ts";
import {
  blockMoves,
  placed,
  spaceMove,
  spaceSlot,
  tabIn,
  tabSlot,
  type Place,
} from "./placement.ts";
import { historyStep } from "./workspace-history.ts";
import { AT, checked, PLACED } from "./workspace-options.ts";
import { openFolder, type OpenAt } from "./workspace-open.ts";
import { paneCalls } from "./workspace-panes.ts";
import {
  liveTerminal,
  localOf,
  movableTab,
  notOurs,
  ownedTab,
  resolveTargets,
  wordsOf,
  type Target,
} from "./targets.ts";
import { destination, needSpace, newSpace, spaceOf } from "./space-lookup.ts";
import { report } from "./space-report.ts";
import { listing, type Listing } from "./terminals.ts";

export type { SpaceReport } from "./space-report.ts";

/** Whose window (`on`; `machine` is its older name) and whether to only plan. */
export type At = { readonly on?: string; readonly machine?: string; readonly dryRun?: boolean };
type Window = Pick<At, "on" | "machine">;

const NOTHING: Plan = { ops: [], notes: [] };

export const workspaceApi = (deps: Deps, configPath: string) => {
  const run = (
    at: At,
    label: string,
    plan: (snap: Snapshot) => Plan,
    listed?: Listing,
    asked?: string,
  ): Promise<Change> =>
    commit(deps, {
      machine: at.machine ?? LOCAL,
      label,
      plan,
      dryRun: at.dryRun === true,
      ...(listed === undefined ? {} : { listed }),
      ...(asked === undefined ? {} : { asked }),
    });
  const onTargets = async (given: At, names: readonly string[], label: string) => {
    const listed = await listing(deps.rpc, { all: true });
    const roster = [LOCAL, ...listed.machines];
    const prefixed = given.machine === undefined && names.some((name) => name.includes("/"));
    const localTabs = prefixed
      ? viewOf((await readDoc(deps.rpc, LOCAL)).value).flatMap((space) =>
          space.tabs.map((tab) => tab.name),
        )
      : [];
    const { machine, targets } = resolveTargets(given.machine, names, roster, localTabs);
    const at = { ...given, machine };
    return {
      at,
      targets,
      run: (plan: (snap: Snapshot, targets: readonly Target[]) => Plan, asked?: string) =>
        run(at, label, (snap) => plan(snap, targets), listed, asked),
    };
  };
  return {
    ...paneCalls(onTargets),
    spaces: async (at: Window = {}) =>
      report(
        (await snapshot(deps.rpc, checked("spaces", at, ["on", "machine"]).machine ?? LOCAL)).snap,
      ),
    ensureSpace: async (name: string, given: At & Place & { readonly folder?: string } = {}) =>
      run(checked("ensureSpace", given, [...PLACED, "folder"]), `create space ${name}`, (snap) => {
        const ordered = placed(given);
        const anchor = (other: string) => needSpace(snap, other).id;
        const existing = spaceOf(snap, name);
        if (existing !== undefined) {
          return ordered
            ? { ops: spaceMove(snap, existing.id, given, anchor), notes: [] }
            : NOTHING;
        }
        const space = newSpace(snap, name, given.folder);
        const slot = ordered ? { at: spaceSlot(snap, given, anchor) } : {};
        return { ops: [{ kind: "space.add", space, ...slot }], notes: [] };
      }),
    open: async (folder: string, given: Omit<OpenAt, "machine"> & At = {}) =>
      openFolder(deps, folder, checked("open", given, [...AT, "name"])),
    moveSpace: async (name: string, given: At & Place) =>
      run(checked("moveSpace", given, PLACED), `move space ${name}`, (snap) => {
        if (!placed(given)) {
          throw new DoritermError("usage", `say where '${name}' goes`, "give before, after or at");
        }
        const space = needSpace(snap, name);
        const anchor = (other: string) => needSpace(snap, other).id;
        return { ops: spaceMove(snap, space.id, given, anchor), notes: [] };
      }),
    show: async (
      terminal: string,
      space: string,
      given: At & Place & { readonly name?: string } = {},
    ) => {
      const pending = await onTargets(
        checked("show", given, [...PLACED, "name"]),
        [terminal],
        `show ${terminal} in ${space}`,
      );
      return pending.run((snap, [target]) => {
        const local = target === undefined ? terminal : localOf(snap, target);
        const live = liveTerminal(snap, local, pending.at.machine);
        const why = notOurs(snap, [local]);
        if (why !== undefined) {
          throw new DoritermError(
            "protected",
            `${why}; refusing to show it in ${space}`,
            NEXT_STEP.protected,
          );
        }
        const into = destination(snap, space);
        const showing = snap.spaces.filter((each) =>
          each.tabs.some((tab) => tab.terminals.includes(local)),
        );
        if (showing.some((each) => each.id === into.id))
          return { ops: [], notes: [`${terminal} is already shown in ${space}`] };
        const [elsewhere] = showing;
        if (elsewhere !== undefined) {
          throw new DoritermError(
            "usage",
            `${terminal} is already shown in ${elsewhere.name || "an unnamed space"}`,
            `move it with dt.workspace.move(["${terminal}"], "${space}", { create: true })`,
          );
        }
        const tab = tabFor(given.name ?? tabNameOf(live) ?? local, local);
        const slot = placed(given)
          ? { at: tabSlot(snap, into.id, given, tabIn(snap, into.id)) }
          : {};
        return { ops: [...into.ops, { kind: "tab.add", space: into.id, tab, ...slot }], notes: [] };
      });
    },
    hide: async (target: string, given: At = {}) =>
      (await onTargets(checked("hide", given, AT), [target], `hide ${target}`)).run(
        (snap, targets) => {
          const [first = { local: target }] = targets;
          const { space, tab } = ownedTab(snap, localOf(snap, first), "hide");
          return { ops: [{ kind: "tab.remove", space: space.id, tab: tab.raw }], notes: [] };
        },
      ),
    move: async (
      names: readonly string[],
      to: string,
      given: At & Place & { readonly create?: boolean; readonly asked?: string } = {},
    ) => {
      const at = checked("move", given, [...PLACED, "create", "asked"]);
      const asked = wordsOf(at.asked);
      return (await onTargets(at, names, `move ${names.length} tab(s) to ${to}`)).run(
        (snap, targets) => {
          // Without a place, a tab already in the space stays where it is.
          const ordered = placed(given);
          if (given.create !== true) needSpace(snap, to, "; pass { create: true } to make it");
          const into = destination(snap, to);
          const found = targets.map((each) => movableTab(snap, localOf(snap, each), asked));
          const moving = found
            .filter(
              ({ tab }, index) => found.findIndex((other) => other.tab.id === tab.id) === index,
            )
            .filter(({ space }) => ordered || space.id !== into.id)
            .map(({ space, tab }) => ({ tab: tab.id, from: space.id }));
          const moves = blockMoves(snap, moving, into.id, given, tabIn(snap, into.id));
          if (moves.length === 0) return NOTHING;
          const notes = asked === undefined ? [] : [`moved on the person's word: ${asked}`];
          return { ops: [...into.ops, ...moves], notes };
        },
        asked,
      );
    },
    renameTab: async (target: string, name: string, given: At = {}) =>
      (
        await onTargets(
          checked("renameTab", given, AT),
          [target],
          `rename tab ${target} to ${name}`,
        )
      ).run((snap, targets) => {
        const [first = { local: target }] = targets;
        const { tab } = ownedTab(snap, localOf(snap, first), "rename");
        if (tab.name === name) return NOTHING;
        return {
          ops: [{ kind: "tab.rename", tab: tab.id, from: tab.name, to: name }],
          notes: [],
        };
      }),
    renameSpace: async (target: string, to: string, at: At = {}) =>
      run(checked("renameSpace", at, AT), `rename space ${target} to ${to}`, (snap) => {
        const space = needSpace(snap, target);
        const from = space.name;
        if (from === to) return NOTHING;
        if (spaceOf(snap, to) !== undefined) {
          throw new DoritermError(
            "ambiguous",
            `a space named '${to}' already exists`,
            "pick another name, or empty and remove that space first",
          );
        }
        space.tabs.forEach((tab) => ownedTab(snap, tab.id, "rename the space of"));
        return { ops: [{ kind: "space.rename", space: space.id, from, to }], notes: [] };
      }),
    removeSpace: async (name: string, at: At = {}) =>
      run(checked("removeSpace", at, AT), `remove space ${name}`, (snap) => {
        const space = needSpace(snap, name);
        if (space.tabs.length > 0) {
          throw new DoritermError(
            "not_empty",
            `space '${name}' still holds ${space.tabs.length} tab(s)`,
            "move its tabs out with dt.workspace.move or hide them first",
          );
        }
        return { ops: [{ kind: "space.remove", space: space.raw }], notes: [] };
      }),
    syncNames: async (at: At = {}) =>
      run(checked("syncNames", at, AT), "sync tab names", planSyncNames),
    organize: async (at: At & { readonly prune?: boolean } = {}) => {
      const where = checked("organize", at, [...AT, "prune"]);
      const config = await loadConfig(configPath);
      return run(where, "organize", (snap) =>
        planOrganize(snap, config, { prune: at.prune === true }),
      );
    },
    undo: async (at: At = {}) => historyStep(deps, checked("undo", at, AT), true),
    redo: async (at: At = {}) => historyStep(deps, checked("redo", at, AT), false),
    history: async (at: Window = {}) =>
      deps.journal.stacks(checked("history", at, ["on", "machine"]).machine ?? LOCAL),
  };
};
