import type { Page } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startAgent } from "../e2e/agents.ts";
import { seedSpaces } from "../e2e/layout-doc.ts";

/** The spaces the seeded agents live in, as a working phone has a handful of projects. */
export const SPACES = ["website", "infra", "mobile", "research"] as const;
const STATES = ["working", "blocked", "done", "idle"] as const;
/** Enough agent rows that the Agents list scrolls several screens on a 393x852 phone. */
export const AGENTS = 60;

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

/** Starts `count` agents on the e2e core, spread over SPACES and states, and lays the spaces out with two tabs each. */
export function seedPhone(count = AGENTS): Seeded {
  const agents = Array.from({ length: count }, (_, at) => {
    const space = SPACES[at % SPACES.length] ?? "website";
    return startAgent("host", `agent-${String(at).padStart(2, "0")}`, STATES[at % STATES.length] ?? "idle", space);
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
