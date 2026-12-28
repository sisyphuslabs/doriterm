import { spaceNamed, type Plan, type Snapshot } from "./commit.ts";
import { idOf, spaceFor, type SpaceView, type TabView } from "./doc.ts";
import { DoritermError } from "./errors.ts";
import { isRaw, parseJson, rawOf, text } from "./json.ts";
import { textOfFile } from "./local-file.ts";
import type { Op } from "./ops.ts";
import { DORI_SUFFIX, tabNameOf, WANTED_SPACE_LABEL } from "./project.ts";
import { isProtected, type Terminal } from "./terminals.ts";

export type Rule = { readonly pattern: RegExp; readonly space: string };
export type OrganizeConfig = {
  readonly rules: readonly Rule[];
  readonly fallback: string | undefined;
};

export const NO_RULES: OrganizeConfig = { rules: [], fallback: undefined };

type Lane = { readonly space: SpaceView; readonly tab: TabView; readonly terminal: Terminal };

const KEYS = ["rules", "fallback"];

export const parseConfig = (value: unknown, source: string): OrganizeConfig => {
  const bad = (why: string): DoritermError =>
    new DoritermError("config", `${source}: ${why}`, `fix or move ${source} aside`);
  if (!isRaw(value)) throw bad("is not a JSON object");
  const unknown = Object.keys(value).filter((key) => !KEYS.includes(key));
  if (unknown.length > 0)
    throw bad(`unknown key ${unknown.join(", ")} (known: ${KEYS.join(", ")})`);
  const [rules, fallback] = [value["rules"] ?? [], value["fallback"]];
  if (!Array.isArray(rules)) throw bad("rules is not a list");
  if (fallback !== undefined && typeof fallback !== "string") throw bad("fallback is not a string");
  const doriSpace = (name: string, what: string): string => {
    if (!isLaneSpace(name)) {
      throw bad(
        `${what} '${name}' is not a ${DORI_SUFFIX} space; organize never fills a space the person named`,
      );
    }
    return name;
  };
  const compile = (pattern: string): RegExp => {
    try {
      return new RegExp(pattern, "i");
    } catch (error) {
      if (error instanceof SyntaxError) throw bad(`rule pattern '${pattern}' is not a regex`);
      throw error;
    }
  };
  return {
    rules: rules.map((entry: unknown, index) => {
      const rule = rawOf(entry);
      const [pattern, space] = [text(rule, "pattern"), text(rule, "space")];
      if (!isRaw(entry) || pattern === undefined || space === undefined) {
        throw bad(`rule ${index} needs a string pattern and a string space`);
      }
      return { pattern: compile(pattern), space: doriSpace(space, `rule ${index} space`) };
    }),
    fallback: fallback === undefined ? undefined : doriSpace(fallback, "fallback"),
  };
};

export const loadConfig = async (path: string): Promise<OrganizeConfig> => {
  const json = await textOfFile(path);
  if (json === undefined) return NO_RULES;
  const value = parseJson(json);
  if (value === undefined) {
    throw new DoritermError("config", `${path}: is not valid JSON`, `fix or move ${path} aside`);
  }
  return parseConfig(value, path);
};

/** A space organize may move lanes into: `*-dori`, never the bare suffix. */
export const isLaneSpace = (name: string): boolean =>
  name.endsWith(DORI_SUFFIX) && name !== DORI_SUFFIX;

const labelsOf = (terminal: Terminal): readonly string[] =>
  ["workspace", "space", WANTED_SPACE_LABEL].flatMap((key) => terminal.labels[key] ?? []);

/** A label that names the bare suffix: the lane stays where it is. */
const bareLabel = (terminal: Terminal): boolean => labelsOf(terminal).includes(DORI_SUFFIX);

export const targetFor = (terminal: Terminal, config: OrganizeConfig): string | undefined => {
  const name = terminal.name ?? "";
  const rule = config.rules.find((candidate) => candidate.pattern.test(name));
  if (rule !== undefined) return rule.space;
  if (bareLabel(terminal)) return undefined;
  return labelsOf(terminal).find(isLaneSpace) ?? config.fallback;
};

const isDoriSpace = (name: string): boolean => isLaneSpace(name) || name === "dori";

const isSource = (space: SpaceView): boolean =>
  space.name === "" || space.name === "Home" || isDoriSpace(space.name);

const lanesIn = (snap: Snapshot): readonly Lane[] =>
  snap.spaces.flatMap((space) =>
    space.tabs.flatMap((tab) => {
      const shown = tab.terminals.map((address) => snap.terminals.get(address));
      const [first] = shown;
      const movable = shown.every((terminal) => terminal !== undefined && !isProtected(terminal));
      return first === undefined || !movable ? [] : [{ space, tab, terminal: first }];
    }),
  );

const shownAs = (lane: Lane): string =>
  `'${lane.terminal.name ?? lane.tab.name}' (${lane.terminal.address})`;

const renames = (lanes: readonly Lane[]): Plan => {
  const stale = lanes.flatMap((lane) => {
    const name = tabNameOf(lane.terminal);
    return isSource(lane.space) && name !== undefined && name !== lane.tab.name
      ? [{ tab: lane.tab, name }]
      : [];
  });
  return {
    ops: stale.map(({ tab, name }) => ({
      kind: "tab.rename",
      tab: tab.id,
      from: tab.name,
      to: name,
    })),
    notes: stale.map(({ tab, name }) => `rename tab '${tab.name}' -> '${name}'`),
  };
};

export const planSyncNames = (snap: Snapshot): Plan => renames(lanesIn(snap));

export const planOrganize = (
  snap: Snapshot,
  config: OrganizeConfig,
  options: { readonly prune: boolean },
): Plan => {
  const lanes = lanesIn(snap);
  const sorted = lanes
    .filter((lane) => isSource(lane.space))
    .map((lane) => ({ lane, target: targetFor(lane.terminal, config) }));
  const moving = sorted.flatMap(({ lane, target }) =>
    target === undefined || target === lane.space.name ? [] : [{ lane, target }],
  );
  const destinations = new Map(
    [...new Set(moving.map(({ target }) => target))].map((name) => {
      const existing = spaceNamed(snap, name);
      return [
        name,
        existing === undefined ? { id: "", fresh: spaceFor(name) } : { id: existing.id },
      ];
    }),
  );
  const idFor = (name: string): string => {
    const destination = destinations.get(name);
    return destination?.fresh === undefined ? (destination?.id ?? "") : idOf(destination.fresh);
  };
  const adds: readonly Op[] = [...destinations.values()].flatMap((destination) =>
    destination.fresh === undefined ? [] : [{ kind: "space.add", space: destination.fresh }],
  );
  const moves: readonly Op[] = moving.map(({ lane, target }) => ({
    kind: "tab.move",
    tab: lane.tab.id,
    from: lane.space.id,
    to: idFor(target),
  }));
  const left = (space: SpaceView): number =>
    space.tabs.length -
    moving.filter(({ lane }) => lane.space.id === space.id).length +
    moving.filter(({ target }) => idFor(target) === space.id).length;
  const emptied = options.prune
    ? snap.spaces.filter(
        (space) =>
          space.name !== "" &&
          isSource(space) &&
          moving.some(({ lane }) => lane.space.id === space.id) &&
          left(space) === 0,
      )
    : [];
  const renamed = renames(lanes);
  return {
    ops: [
      ...adds,
      ...moves,
      ...renamed.ops,
      ...emptied.map((space): Op => ({ kind: "space.remove", space: { ...space.raw, tabs: [] } })),
    ],
    notes: [
      ...sorted.flatMap(({ lane, target }) =>
        target === undefined
          ? [
              bareLabel(lane.terminal)
                ? `left ${shownAs(lane)}: its label names '${DORI_SUFFIX}', which is not a space organize uses`
                : `left ${shownAs(lane)}: no rule or label names its space`,
            ]
          : [],
      ),
      ...moving.map(
        ({ lane, target }) =>
          `move ${shownAs(lane)} '${lane.space.name || "(unnamed)"}' -> '${target}'`,
      ),
      ...renamed.notes,
      ...emptied.map((space) => `remove empty space '${space.name}'`),
    ],
  };
};
