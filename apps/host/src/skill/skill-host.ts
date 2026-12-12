import { HcRpcError, parseSkillRequestDoc, SKILL_REQUEST_DOC, type SkillStatus } from "@doriface/protocol";
import type { DocStore } from "../mesh/status-doc.ts";
import {
  type DirResult,
  type InstallAction,
  installSkill,
  type SkillBundle,
  skillStatus,
  type SkillTarget,
} from "./agent-skill.ts";
import { memoryUpdateStore, type SkillRefresh, type UpdateStore, updateOf } from "./skill-update.ts";

export interface InstallOutcome {
  /** Where the skill stands after the attempt, the directories that failed included. */
  readonly status: SkillStatus;
  /** One line per directory that could not be written. */
  readonly failures: readonly string[];
}

/** The agent skill as a running host manages it: in the directories found on the machine at each call. */
export interface AgentSkill {
  status(): Promise<SkillStatus>;
  /** Installs where missing, updates where outdated, and answers the status after. */
  install(): Promise<InstallOutcome>;
  /**
   * Updates the copies an older host wrote, and writes nothing new: what a host does once it runs a newer version.
   * What it did is kept as the status's `update` when it did something new.
   */
  refreshOutdated(): Promise<readonly SkillRefresh[]>;
}

const failuresOf = (results: readonly DirResult<InstallAction>[]): string[] =>
  results.filter((result) => result.action === "failed").map((result) => `${result.dir}: ${result.error ?? "failed"}`);

/** Every skill's status in one: the first skill at the top level, as an older client reads it, and all in `skills`. */
async function statusOf(
  bundles: readonly SkillBundle[],
  targets: readonly SkillTarget[],
  store: UpdateStore,
): Promise<SkillStatus> {
  const statuses = await Promise.all(bundles.map((bundle) => skillStatus(bundle, targets)));
  const update = await store.read();
  const first = statuses[0] ?? { bundled: null, dirs: [] };
  return {
    ...first,
    skills: bundles.map((bundle, index) => ({ name: bundle.name, ...(statuses[index] ?? first) })),
    ...(update === undefined ? {} : { update }),
  };
}

async function eachSkill(
  bundles: readonly SkillBundle[],
  run: (bundle: SkillBundle) => Promise<readonly DirResult<InstallAction>[]>,
): Promise<SkillRefresh[]> {
  const out: SkillRefresh[] = [];
  for (const bundle of bundles) {
    // oxlint-disable-next-line no-await-in-loop -- one skill after another, as the directories are within each
    out.push({ skill: bundle.name, results: await run(bundle) });
  }
  return out;
}

/** The host's writes run one after another, so a request and the update after a self-update never race each other. */
export function agentSkill(
  bundles: readonly SkillBundle[],
  targets: () => readonly SkillTarget[],
  now: () => Date = () => new Date(),
  store: UpdateStore = memoryUpdateStore(),
): AgentSkill {
  const carried = bundles.filter((bundle) => bundle.files.length > 0);
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(run: () => Promise<T>): Promise<T> => {
    const next = queue.then(run, run);
    queue = next.catch(() => undefined);
    return next;
  };
  return {
    status: () => statusOf(bundles, targets(), store),
    install: () =>
      serial(async () => {
        const refreshes = await eachSkill(carried, (bundle) => installSkill(bundle, targets(), now));
        return {
          status: await statusOf(bundles, targets(), store),
          failures: refreshes.flatMap(({ skill, results }) => failuresOf(results).map((line) => `${skill} ${line}`)),
        };
      }),
    refreshOutdated: () =>
      serial(async () => {
        const refreshes = await eachSkill(carried, (bundle) => installSkill(bundle, targets(), now, true));
        const version = carried[0]?.version;
        if (version === undefined) return refreshes;
        const update = updateOf(refreshes, version, await store.read(), now());
        if (update !== undefined) await store.write(update);
        return refreshes;
      }),
  };
}

const isConflict = (error: unknown): boolean => error instanceof HcRpcError && error.kind === "conflict";

/** What a running host does with its agent skill; its facts are written again only after the skill changed. */
export function skillHooks(skill: AgentSkill, refreshInfo: () => void, log: (line: string) => void) {
  const answering = new Set<string>();
  return {
    status: () => skill.status(),
    answer: async (store: DocStore): Promise<void> => {
      if ((await answerSkillRequest(store, skill, answering)) === "answered") refreshInfo();
    },
    changed: refreshInfo,
    /** Updates the copies an older host wrote; a host that updated itself starts here. */
    async refreshOutdated(): Promise<void> {
      let refreshes: readonly SkillRefresh[];
      try {
        refreshes = await skill.refreshOutdated();
      } catch (error) {
        log(`agent skill: cannot update the copies an older host wrote: ${String(error)}`);
        return;
      }
      let changed = false;
      for (const { skill: name, results } of refreshes) {
        for (const failure of failuresOf(results)) log(`agent skill: cannot update ${name} in ${failure}`);
        for (const { dir, action } of results) {
          if (action === "updated") log(`agent skill: updated ${name} in ${dir}`);
          if (action === "edited") log(`agent skill: left ${name} in ${dir} as it is: it was changed by hand`);
          if (action === "foreign") log(`agent skill: left ${name} in ${dir} as it is: Doriterm did not install it`);
          changed ||= action === "updated" || action === "edited" || action === "foreign";
        }
      }
      if (changed) refreshInfo();
    },
  };
}

/**
 * Answers a client's Install or Update: a `{request}` in the `doriface-skill` document on this host's core installs the
 * skill and is answered in place with `done` and the status after it, or `error` naming the directories that failed.
 * A request already answered is left alone, so the host's own write (a doc event too) installs nothing.
 */
export async function answerSkillRequest(
  store: DocStore,
  skill: Pick<AgentSkill, "install">,
  answering: Set<string> = new Set(),
): Promise<"answered" | "skipped"> {
  const doc = await store.get(SKILL_REQUEST_DOC);
  const current = parseSkillRequestDoc(doc.value);
  if (current === undefined || "done" in current || "error" in current || answering.has(current.request))
    return "skipped";
  const { request } = current;
  answering.add(request);
  try {
    const answer = await skill.install().then(
      ({ status, failures }) =>
        failures.length === 0 ? { request, done: status } : { request, error: failures.join("; ") },
      (error: unknown) => ({ request, error: error instanceof Error ? error.message : String(error) }),
    );
    const latest = await store.get(SKILL_REQUEST_DOC);
    if (parseSkillRequestDoc(latest.value)?.request === request) {
      await store.set(SKILL_REQUEST_DOC, answer, latest.version).catch((error: unknown) => {
        if (!isConflict(error)) throw error;
      });
    }
    return "answered";
  } finally {
    answering.delete(request);
  }
}
