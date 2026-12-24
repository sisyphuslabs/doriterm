// `dt.palette`: the actions the app's command palette lists on the desktop (apps/web/src/keys/
// actions.ts, workspace/shell-actions.ts), run against the window's layout. The app runs an action
// on the pane in view; an agent names that pane. Actions that only change one device's own view
// (its sidebar, text size, the palette itself) have no document the app follows, so they say so.
import { checkOptions } from "./dialect/refusals.ts";
import { DoritermError, fail } from "./errors.ts";
import { commit, type Change, type Deps } from "./commit.ts";
import { showNewShell } from "./new-shell.ts";
import { placePanel, type PanelPlace } from "./panel-open.ts";
import type { PaneOpened, PanesApi } from "./panes-api.ts";
import type { Side } from "./panes.ts";
import { LOCAL } from "./rpc.ts";
import { wordsOf } from "./targets.ts";
import { terminalBlock } from "./vendor/doriterm-layout/layout/tree.ts";
import { paneOf } from "./viewer-model.ts";
import type { workspaceApi } from "./workspace.ts";

type WorkspaceApi = ReturnType<typeof workspaceApi>;

/** What an action acts on, where the app takes it from the pane, tab or space in view. */
export type PaletteRun = {
  /** The terminal it shows, or its address, which names the window and the tab too. */
  readonly pane?: string;
  readonly tab?: string;
  readonly space?: string;
  /** A new name (tab.rename, space.new, space.rename). */
  readonly name?: string;
  /** app.open_file: the file; app.open_browser: the page. */
  readonly path?: string;
  readonly url?: string;
  /** The folder a new shell starts in (tab.new, pane.split:*). */
  readonly folder?: string;
  readonly on?: string;
  readonly asked?: string;
  readonly dryRun?: boolean;
};
const RUN = [
  "pane",
  "tab",
  "space",
  "name",
  "path",
  "url",
  "folder",
  "on",
  "asked",
  "dryRun",
] as const satisfies readonly (keyof PaletteRun)[];
export type PaletteAction = {
  readonly id: string;
  readonly label: string;
  /** Why the SDK does not run it, and what to call instead when something does the same. */
  readonly instead?: string;
};

const OWN_VIEW = "it changes only one device's own view, which no document the app follows holds";

const ACTIONS: readonly PaletteAction[] = [
  { id: "tab.new", label: "New tab" },
  { id: "app.open_file", label: "Open file" },
  { id: "app.open_browser", label: "Open browser" },
  { id: "app.open_files", label: "Open Files" },
  { id: "pane.split:right", label: "Split right" },
  { id: "pane.split:down", label: "Split down" },
  { id: "pane.close", label: "Close pane" },
  ...(["left", "right", "up", "down"] as const).map((side) => ({
    id: `pane.swap:${side}`,
    label: `Swap pane ${side}`,
    instead: "name both panes: dt.workspace.swapPanes(a, b)",
  })),
  { id: "pane.equalize", label: "Equalize panes" },
  { id: "pane.zoom", label: "Zoom pane", instead: OWN_VIEW },
  {
    id: "agent.waiting",
    label: "Open the next agent that needs you",
    instead: "dt.agents.waiting(), then dt.panes.focus(pane)",
  },
  { id: "tab.close", label: "Close tab" },
  { id: "tab.rename", label: "Rename tab…" },
  ...(["left", "right"] as const).map((side) => ({
    id: `tab.move:${side}`,
    label: `Move tab ${side}`,
    instead: "dt.workspace.move([tab], space, { before | after | at })",
  })),
  {
    id: "session.rename",
    label: "Rename session…",
    instead: "dt.terminal(address).label({ ... })",
  },
  { id: "session.end", label: "End session…", instead: "dt.terminal(address).kill()" },
  { id: "space.rename", label: "Rename space…" },
  { id: "space.next", label: "Next space", instead: OWN_VIEW },
  { id: "space.prev", label: "Previous space", instead: OWN_VIEW },
  { id: "space.new", label: "New space" },
  { id: "voice.dictate", label: "Dictate", instead: OWN_VIEW },
  {
    id: "terminal.search",
    label: "Find in terminal",
    instead: "dt.terminal(address).read(), then search the text",
  },
  { id: "layout.toggle:sidebar", label: "Show or hide the sidebar", instead: OWN_VIEW },
  { id: "layout.filter:sidebar", label: "Filter the sidebar", instead: OWN_VIEW },
  { id: "app.zoom_in", label: "Larger terminal text", instead: OWN_VIEW },
  { id: "app.zoom_out", label: "Smaller terminal text", instead: OWN_VIEW },
  { id: "app.help", label: "Keyboard shortcuts", instead: OWN_VIEW },
  { id: "app.devices", label: "Open Devices" },
  { id: "app.sessions", label: "Open Sessions" },
  { id: "app.settings", label: "Open settings", instead: OWN_VIEW },
];

const need = (given: PaletteRun, key: keyof PaletteRun, id: string): string => {
  const value = given[key];
  if (typeof value !== "string" || value === "")
    throw new DoritermError("usage", `${id} needs ${key}`, `pass { ${key} }`);
  return value;
};

export const paletteApi = (
  deps: Deps & { readonly caller: string | undefined },
  panes: PanesApi,
  workspace: WorkspaceApi,
) => {
  /** Shows a new shell in `folder`, as the app's New tab and Split do; a place refused starts none. */
  const shell = async (given: PaletteRun, place: PanelPlace): Promise<PaneOpened> => {
    if (given.dryRun === true)
      throw new DoritermError(
        "usage",
        "a dry run cannot start the new shell this action shows",
        "start one with dt.run, then plan dt.panes.open or split with its terminal",
      );
    const machine = given.on ?? LOCAL;
    const asked = wordsOf(given.asked);
    const at = { ...place, ...(asked === undefined ? {} : { asked }) };
    const planned = terminalBlock("p-planned", "(new shell)");
    await commit(deps, {
      machine,
      label: "place a new shell",
      plan: (snap) => placePanel(snap, machine, planned, "", at).plan,
      dryRun: true,
    });
    return showNewShell(
      deps.rpc,
      { machine, folder: given.folder, caller: deps.caller },
      (terminal) => panes.open({ kind: "terminal", terminal, ...at, on: machine }),
    );
  };
  const at = (given: PaletteRun) => ({
    ...(given.on === undefined ? {} : { on: given.on }),
    ...(given.dryRun === undefined ? {} : { dryRun: given.dryRun }),
  });
  const where = (given: PaletteRun) => ({
    ...at(given),
    ...(given.asked === undefined ? {} : { asked: given.asked }),
  });
  const split = async (given: PaletteRun, side: Side, id: string): Promise<PaneOpened> =>
    shell(given, { beside: need(given, "pane", id), side });
  const RUNS: Readonly<Record<string, (given: PaletteRun) => Promise<Change>>> = {
    "tab.new": (given) => shell(given, given.space === undefined ? {} : { space: given.space }),
    "app.open_file": (given) =>
      panes.open({
        kind: "viewer",
        path: need(given, "path", "app.open_file"),
        ...placeOf(given),
        ...where(given),
      }),
    "app.open_browser": (given) =>
      panes.open({
        kind: "browser",
        url: need(given, "url", "app.open_browser"),
        ...placeOf(given),
        ...where(given),
      }),
    "app.open_files": (given) =>
      panes.open({
        kind: "files",
        folder: need(given, "folder", "app.open_files"),
        ...placeOf(given),
        ...where(given),
      }),
    "pane.split:right": (given) => split(given, "right", "pane.split:right"),
    "pane.split:down": (given) => split(given, "down", "pane.split:down"),
    "pane.close": (given) => panes.close(need(given, "pane", "pane.close"), where(given)),
    "pane.equalize": (given) =>
      workspace.equalize(given.tab ?? need(given, "pane", "pane.equalize"), where(given)),
    "tab.close": (given) =>
      workspace.hide(given.tab ?? need(given, "pane", "tab.close"), at(given)),
    "tab.rename": (given) =>
      workspace.renameTab(
        need(given, "tab", "tab.rename"),
        need(given, "name", "tab.rename"),
        at(given),
      ),
    "space.new": (given) => workspace.ensureSpace(need(given, "name", "space.new"), at(given)),
    "space.rename": (given) =>
      workspace.renameSpace(
        need(given, "space", "space.rename"),
        need(given, "name", "space.rename"),
        at(given),
      ),
    "app.devices": (given) => panes.open({ kind: "devices", ...placeOf(given), ...where(given) }),
    "app.sessions": (given) => panes.open({ kind: "sessions", ...placeOf(given), ...where(given) }),
  };
  return {
    /** Every action the desktop palette lists, with `instead` on those the SDK does not run. */
    actions: (): readonly PaletteAction[] => ACTIONS,
    /** Runs a palette action as the app would on the pane, tab or space named. */
    run: async (id: string, given: PaletteRun = {}): Promise<Change> => {
      const action = ACTIONS.find((each) => each.id === id);
      const runs = RUNS[id];
      if (action === undefined)
        throw new DoritermError(
          "usage",
          `no palette action ${id}`,
          "dt.palette.actions() lists them",
        );
      if (runs === undefined || action.instead !== undefined)
        throw new DoritermError(
          "unsupported",
          `${id} is not run through the SDK`,
          action.instead ?? OWN_VIEW,
        );
      checkOptions(fail, `palette.run ${id}`, given, RUN);
      return runs(located(given));
    },
  };
};

/** A pane's address says which window and tab the action runs in, whatever `on` says. */
const located = (given: PaletteRun): PaletteRun => {
  if (given.pane === undefined) return given;
  const { machine, tab } = paneOf(given.pane);
  return tab === undefined ? given : { ...given, on: machine, tab: given.tab ?? tab };
};

const placeOf = (given: PaletteRun) => ({
  ...(given.pane === undefined ? {} : { beside: given.pane }),
  ...(given.space === undefined ? {} : { space: given.space }),
});
