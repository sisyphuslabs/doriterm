import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import { loadavg } from "node:os";

export interface RoundRules {
  /** No round starts while the one-minute load is at or above this. */
  readonly maxLoad: number;
  /** Process names whose work beside a round spoils it, such as a CI runner's `Runner.Worker`. */
  readonly beside: readonly string[];
  /** One JSON line per attempt: when it ran, at what load, and what ran beside it. */
  readonly log: string;
}

const ATTEMPTS = 3;
const LONGEST_WAIT_MS = 30 * 60_000;
const LOOK_MS = 1_000;

const load = (): number => loadavg()[0] ?? 0;

/** Which of `names` run now, by the kernel's process name. */
function running(names: readonly string[]): string[] {
  const found = new Set<string>();
  for (const pid of readdirSync("/proc").filter((entry) => /^\d+$/.test(entry))) {
    try {
      const name = readFileSync(`/proc/${pid}/comm`, "utf8").trim();
      if (names.includes(name)) found.add(name);
    } catch {
      // That process ended between the listing and the read.
    }
  }
  return [...found];
}

/** Waits for a quiet machine, for half an hour at most; the log then shows the load the round started at. */
async function calm(rules: RoundRules, until = Date.now() + LONGEST_WAIT_MS): Promise<void> {
  if (Date.now() >= until || (load() < rules.maxLoad && running(rules.beside).length === 0)) return;
  await Bun.sleep(5 * LOOK_MS);
  return calm(rules, until);
}

/**
 * Runs one round on a quiet machine. A round that failed, or that one of `rules.beside` ran next to, is run again, up
 * to three attempts in all. A third disturbed attempt is kept, since the log names what disturbed it; a third failure is thrown.
 */
export async function quietRound<T>(name: string, rules: RoundRules, run: () => Promise<T>, attempt = 1): Promise<T> {
  await calm(rules);
  const beside = new Set(running(rules.beside));
  const look = setInterval(() => running(rules.beside).forEach((found) => beside.add(found)), LOOK_MS);
  const [started, startLoad] = [new Date().toISOString(), load()];
  const outcome = await run()
    .then((value) => ({ ok: true as const, value }))
    .catch((error: unknown) => ({ ok: false as const, error }));
  clearInterval(look);
  const failure = outcome.ok ? undefined : String(outcome.error);
  const entry = {
    name,
    attempt,
    started,
    ended: new Date().toISOString(),
    startLoad,
    endLoad: load(),
    beside: [...beside],
  };
  appendFileSync(rules.log, `${JSON.stringify({ ...entry, failure })}\n`);
  if (outcome.ok && (beside.size === 0 || attempt >= ATTEMPTS)) return outcome.value;
  if (attempt < ATTEMPTS) return quietRound(name, rules, run, attempt + 1);
  throw new Error(`${name} failed ${ATTEMPTS} times: ${failure}`);
}
