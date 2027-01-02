import { spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { expect, type Page } from "@playwright/test";

const REPO = join(import.meta.dirname, "..", "..", "..");

/** A program under tests/relay/support, run with bun: it prints `READY <json>`, then one line for each ask on stdin. */
export interface HelperProgram {
  /** What its READY line said. */
  readonly ready: unknown;
  /** Sends one ask and resolves with what follows `answer` on the line that answers it; other lines are skipped. */
  readonly ask: (line: string, answer: string) => Promise<string>;
  /** Asks it to end, and resolves with its exit code once it has. */
  readonly stop: (timeout: number) => Promise<number | null>;
}

/** Runs tests/relay/support/<name>.ts of the checkout `repo` with `env` added, and waits for its READY line. */
export async function startHelperProgram(
  name: string,
  { repo = REPO, env = {} }: { readonly repo?: string; readonly env?: Readonly<Record<string, string>> } = {},
): Promise<HelperProgram> {
  // Playwright sets FORCE_COLOR for its workers; wrangler would colour the line the helper waits for.
  const { FORCE_COLOR: _colour, ...inherited } = process.env;
  const helper = spawn("bun", [join(repo, "tests", "relay", "support", `${name}.ts`)], {
    stdio: ["pipe", "pipe", "inherit"],
    env: { ...inherited, NO_COLOR: "1", ...env },
  });
  if (helper.stdout === null) throw new Error(`${name} has no stdout`);
  const reader = createInterface({ input: helper.stdout })[Symbol.asyncIterator]();
  const nextLine = async (prefix: string): Promise<string> => {
    const next = await reader.next();
    if (next.done === true) throw new Error(`${name} ended before a ${prefix.trim()} line`);
    return next.value.startsWith(prefix) ? next.value.slice(prefix.length) : nextLine(prefix);
  };
  return {
    ready: JSON.parse(await nextLine("READY ")),
    ask(line, answer) {
      helper.stdin?.write(`${line}\n`);
      return nextLine(answer);
    },
    async stop(timeout) {
      helper.kill("SIGTERM");
      await expect.poll(() => helper.exitCode ?? helper.signalCode, { timeout }).not.toBeNull();
      return helper.exitCode;
    },
  };
}

/** Pairs `page` by a pairing link's fragment, as a person would, and opens its terminals. */
export async function pairByLink(page: Page, fragment: string): Promise<void> {
  await page.goto(`/pair${fragment}`);
  await page.getByRole("button", { name: "They match" }).click({ timeout: 30_000 });
  await expect(page.getByText("This device now reaches the host through the relay")).toBeVisible({ timeout: 60_000 });
  await page
    .getByRole("link", { name: "Open terminals" })
    .or(page.getByRole("button", { name: "Open terminals" }))
    .click();
}
