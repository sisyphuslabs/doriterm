import { checkOptions } from "./dialect/refusals.ts";
import { DoritermError, fail } from "./errors.ts";
import type { Labels, Terminal } from "./terminals.ts";

export const DORI_SUFFIX = "-dori";

const PROJECT = /^[a-z0-9][a-z0-9._-]*$/;

export const normalizeProject = (given: string): string => {
  const lowered = given.trim().toLowerCase();
  const bare = lowered.endsWith(DORI_SUFFIX) ? lowered.slice(0, -DORI_SUFFIX.length) : lowered;
  if (bare === "~" || bare === "home") return "home";
  if (!PROJECT.test(bare)) {
    throw new DoritermError(
      "usage",
      `'${given}' is not a project name (letters, digits, '.', '_', '-')`,
      "use only letters, digits, '.', '_' and '-'",
    );
  }
  return bare;
};

export const spaceForProject = (project: string): string =>
  `${normalizeProject(project)}${DORI_SUFFIX}`;

/** Where a lane's task stands, apart from whether its agent is idle or working (#61). */
export const TASK_STATES = ["working", "awaiting-review", "verified", "parked"] as const;
export type TaskState = (typeof TASK_STATES)[number];
export type LaneTask = {
  readonly task?: string;
  readonly attempt?: number;
  readonly state?: TaskState;
};

/** The `*-dori` space a lane was started for; `workspace` and `space` say where it is shown now. */
export const WANTED_SPACE_LABEL = "dori.space";
export const TASK_STATE_LABEL = "dori.task-state";

const isTaskState = (given: string): given is TaskState =>
  TASK_STATES.some((state) => state === given);

export const laneLabels = (project: string, key: string, lane: LaneTask = {}): Labels => {
  checkOptions(fail, "laneLabels", lane, ["task", "attempt", "state"]);
  if (lane.state !== undefined && !isTaskState(lane.state)) {
    throw new DoritermError(
      "usage",
      `'${String(lane.state)}' is not a task state`,
      `use one of ${TASK_STATES.join(", ")}`,
    );
  }
  const space = spaceForProject(project);
  return {
    workspace: space,
    space,
    lane: key,
    "dori.lane": key,
    "herdr.name": key,
    "dori.role": "lane",
    ...(lane.task === undefined ? {} : { "dori.task": lane.task }),
    ...(lane.attempt === undefined ? {} : { "dori.attempt": String(lane.attempt) }),
    ...(lane.state === undefined ? {} : { [TASK_STATE_LABEL]: lane.state }),
  };
};

/** The tab name the window shows for a terminal: its name, then its task state when it has one. */
export const tabNameOf = (terminal: Terminal): string | undefined => {
  const state = terminal.labels[TASK_STATE_LABEL];
  return terminal.name === undefined || state === undefined
    ? terminal.name
    : `${terminal.name} [${state}]`;
};
