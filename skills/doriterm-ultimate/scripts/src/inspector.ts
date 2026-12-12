// A space's inspector column and its Files tab, as Doriterm keeps them in the `doriterm.ui`
// document: `inspector.<spaceId> = { open, tab, files: { folder, expanded, selected, filter } }`,
// paths relative to `folder` (doriterm packages/protocol/src/panels). The app on every device
// draws what the document says.
import { readDoc, viewOf, type SpaceView } from "./doc.ts";
import { DoritermError } from "./errors.ts";
import { isRaw, rawOf, text, type Raw } from "./json.ts";
import { LOCAL, type Rpc } from "./rpc.ts";
import { editUiDoc, readUiDoc } from "./ui-doc.ts";

export const INSPECTOR_TABS = ["files", "changes", "worktrees"] as const;
export type InspectorTab = (typeof INSPECTOR_TABS)[number];

export type FilesState = {
  readonly folder: string;
  readonly expanded: readonly string[];
  readonly selected: readonly string[];
  readonly filter?: string;
};
export type InspectorState = {
  /** The inspector's address, `<machine>/<spaceId>/inspector`. */
  readonly address: string;
  readonly space: string;
  readonly open: boolean;
  readonly tab: InspectorTab;
  readonly files: FilesState;
};

/** Which window (`on`) and which of its spaces (name or id; default: the first). */
export type InspectorAt = { readonly on?: string; readonly space?: string };
/** As InspectorAt, and the folder Files lists (default: the space's folder). */
export type FilesAt = InspectorAt & { readonly folder?: string };

const usage = (what: string, hint: string) => new DoritermError("usage", what, hint);
const SPACES = "dt.workspace.spaces() lists the spaces";

const texts = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((each): each is string => typeof each === "string") : [];

const spaceOf = async (rpc: Rpc, machine: string, wanted?: string): Promise<SpaceView> => {
  const spaces = viewOf((await readDoc(rpc, machine)).value);
  const space =
    wanted === undefined
      ? spaces[0]
      : spaces.find((each) => each.id === wanted || each.name === wanted);
  if (space === undefined) throw usage(`no space ${wanted ?? "in this window"}`, SPACES);
  return space;
};

const tabOf = (value: unknown): InspectorTab =>
  INSPECTOR_TABS.find((tab) => tab === value) ?? "files";

const stateOf = (machine: string, space: SpaceView, folder: string, ui: Raw): InspectorState => {
  const raw = rawOf(rawOf(ui["inspector"])[space.id]);
  const files = rawOf(raw["files"]);
  const same = text(files, "folder") === folder;
  const filter = same ? text(files, "filter") : undefined;
  return {
    address: `${machine}/${space.id}/inspector`,
    space: space.name,
    open: raw["open"] === true,
    tab: tabOf(raw["tab"]),
    files: {
      folder,
      expanded: same ? texts(files["expanded"]) : [],
      selected: same ? texts(files["selected"]) : [],
      ...(filter === undefined ? {} : { filter }),
    },
  };
};

/** The document with one space's inspector merged with `next`, every other field as read; null when unchanged. */
const withSpace = (ui: Raw, spaceId: string, next: Raw): Raw | null => {
  const all = rawOf(ui["inspector"]);
  const before = rawOf(all[spaceId]);
  const after = { ...before, ...next };
  if (JSON.stringify(after) === JSON.stringify(before) && isRaw(all[spaceId])) return null;
  return { ...ui, inspector: { ...all, [spaceId]: after } };
};

/** A path under `folder` as Files keeps it: relative, without a leading or trailing slash. */
export const relativePath = (folder: string, path: string): string => {
  const base = folder.replace(/\/+$/, "");
  const inside = path.startsWith(`${base}/`) ? path.slice(base.length + 1) : path;
  if (inside.startsWith("/") || inside.startsWith("~/") || inside.split("/").includes("..")) {
    throw usage(
      `${path} is not under ${folder}`,
      "pass a path inside the Files folder, or relative to it",
    );
  }
  return inside.replace(/\/+$/, "");
};

const ancestors = (path: string): readonly string[] =>
  path
    .split("/")
    .slice(0, -1)
    .map((_, at, parts) => parts.slice(0, at + 1).join("/"));

export const inspectorApi = (rpc: Rpc) => {
  const where = async (at: FilesAt) => {
    const machine = at.on ?? LOCAL;
    const space = await spaceOf(rpc, machine, at.space);
    const folder = at.folder ?? space.folder;
    if (folder === "") throw usage(`space ${space.name} has no folder`, "pass folder");
    return { machine, space, folder };
  };
  const read = async (at: FilesAt = {}): Promise<InspectorState> => {
    const { machine, space, folder } = await where(at);
    return stateOf(machine, space, folder, (await readUiDoc(rpc, machine)).value);
  };
  /** Writes `next(state)` into the space's inspector and returns the state after it. */
  const change = async (
    at: FilesAt,
    next: (state: InspectorState) => Raw,
  ): Promise<InspectorState & { readonly written: boolean }> => {
    const { machine, space, folder } = await where(at);
    const written = await editUiDoc(rpc, machine, (ui) =>
      withSpace(ui, space.id, next(stateOf(machine, space, folder, ui))),
    );
    return { ...(await read(at)), written };
  };
  const files = (state: InspectorState, patch: Partial<FilesState>): Raw => ({
    files: { ...state.files, ...patch },
  });
  const paths = (folder: string, given: string | readonly string[]): readonly string[] =>
    (typeof given === "string" ? [given] : given).map((each) => relativePath(folder, each));
  return {
    inspector: {
      state: read,
      show: (given: InspectorAt & { readonly tab?: InspectorTab } = {}) => {
        const tab = given.tab ?? "files";
        if (!INSPECTOR_TABS.includes(tab))
          throw usage(`tab ${tab}`, `use ${INSPECTOR_TABS.join(", ")}`);
        return change(given, () => ({ open: true, tab }));
      },
      hide: (at: InspectorAt = {}) => change(at, () => ({ open: false })),
    },
    files: {
      state: read,
      expand: (given: string | readonly string[], at: FilesAt = {}) =>
        change(at, (state) => {
          const add = paths(state.files.folder, given);
          return files(state, { expanded: [...new Set([...state.files.expanded, ...add])] });
        }),
      collapse: (given: string | readonly string[], at: FilesAt = {}) =>
        change(at, (state) => {
          const gone = new Set(paths(state.files.folder, given));
          return files(state, { expanded: state.files.expanded.filter((each) => !gone.has(each)) });
        }),
      select: (given: string | readonly string[], at: FilesAt = {}) =>
        change(at, (state) => files(state, { selected: paths(state.files.folder, given) })),
      /** Opens the inspector on Files, opens every folder above `path` and selects it. */
      reveal: (path: string, at: FilesAt = {}) =>
        change(at, (state) => {
          const target = relativePath(state.files.folder, path);
          const expanded = [...new Set([...state.files.expanded, ...ancestors(target)])];
          return { open: true, tab: "files", ...files(state, { expanded, selected: [target] }) };
        }),
      filter: (query: string, at: FilesAt = {}) =>
        change(at, (state) => {
          const { filter: _, ...rest } = state.files;
          return { files: query === "" ? rest : { ...rest, filter: query } };
        }),
    },
  };
};
