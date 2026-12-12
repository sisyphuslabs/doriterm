import type { Page } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startAgent } from "../e2e/agents.ts";
import { seedSpaces } from "../e2e/layout-doc.ts";
import { hcOn } from "../e2e/machine-switch.ts";

/** The spaces the seeded agents live in, as a working phone has a handful of projects. */
export const SPACES = ["website", "infra", "mobile", "research"] as const;
const STATES = ["working", "blocked", "done", "idle"] as const;
/**
 * #3459's fixture is not in the repo, so its sizes are matched to its own counts per scenario. Navigation runs on 60
 * agent rows (agent-back restyles 10,578 there against #3459's 9,718); the list fling runs on FLING_AGENTS rows.
 */
export const AGENTS = 60;
/** The list length #3459's agents-fling restyle count (85,220 for one fling) implies: 78 rows restyle 84,951. */
export const FLING_AGENTS = 78;

/** Ten lines of build-log-like output, a few in colour: the render bench's chunk (bench/render.bench.ts). */
const CHUNK = Array.from({ length: 10 }, (_, line) => {
  const tag = line % 4 === 0 ? "\u001b[32mINFO\u001b[0m" : line % 4 === 1 ? "\u001b[33mWARN\u001b[0m" : "info";
  return `${tag} compiling packages/module-${line}/src/index.ts ${"=".repeat(24)} ${String(line * 37).padStart(4, "0")}`;
}).join("\\n");

/**
 * An agent that is working and streaming: it reports `state=working`, then prints CHUNK every 100 ms (100 lines a
 * second, the render bench's paced workload) for ten minutes, so a scenario that opens its tab opens a terminal whose
 * output is live, as an agent's is.
 */
function startStreamingAgent(name: string, space: string): string {
  const program = `printf '\\033]7501;state=working\\033\\\\'; i=0; while [ "$i" -lt 6000 ]; do printf '${CHUNK}\\n'; sleep 0.1; i=$((i+1)); done; sleep 600; :`;
  const out = hcOn("host", ["run", "--bg", "--name", name, "--label", `space=${space}`, "--", "sh", "-c", program]);
  const started: unknown = JSON.parse(out);
  if (typeof started !== "object" || started === null || !("address" in started)) throw new Error(out);
  return String(started.address);
}

/** A seeded agent's card in the Agents list, by its accessible name (its row's More menu names the agent too). */
export const agentCard = (page: Page, at: number) =>
  page
    .locator("[data-agent-card]")
    .and(page.getByRole("button", { name: new RegExp(`\\bagent-${String(at).padStart(2, "0")}\\b`) }))
    .first();

export interface Seeded {
  readonly agents: readonly string[];
  /** Each space's first two agents, in the space's tabs (the Spaces screen and its tab row). */
  readonly tabs: Readonly<Record<string, readonly string[]>>;
}

/**
 * Starts `count` agents on the e2e core, spread over SPACES and states, and lays the spaces out with two tabs each.
 * With `streaming`, agent-04 (the second tab of `website`, the one space-tab-open opens) streams output throughout.
 */
export function seedPhone({ count = AGENTS, streaming = false } = {}): Seeded {
  const agents = Array.from({ length: count }, (_, at) => {
    const space = SPACES[at % SPACES.length] ?? "website";
    const name = `agent-${String(at).padStart(2, "0")}`;
    if (at === 4 && streaming) return startStreamingAgent(name, space);
    return startAgent("host", name, STATES[at % STATES.length] ?? "idle", space);
  });
  const root = mkdtempSync(join(tmpdir(), "perf-seed-"));
  const tabs: Record<string, string[]> = {};
  seedSpaces(
    SPACES.map((space, at) => {
      const own = agents.filter((_, index) => index % SPACES.length === at).slice(0, 2);
      tabs[space] = own;
      return {
        id: `spc-${space}`,
        name: space,
        folder: mkdtempSync(join(root, `${space}-`)),
        tabs: own.map((terminal, index) => ({ id: `tb-${space}-${index}`, name: "", terminal })),
      };
    }),
  );
  return { agents, tabs };
}
