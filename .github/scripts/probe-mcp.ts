#!/usr/bin/env bun
/**
 * Probes the staging Worker of apps/mcp (#2780) on its workers.dev address: a call without a grant is refused with 401 and
 * told where to sign in, and the Worker is known by its own address, not production's. Retries for up to five minutes.
 * The address, MCP_STAGING_ORIGIN, holds the account's name, so it comes from the job's secrets and is not printed.
 *
 * Usage: MCP_STAGING_ORIGIN=<origin> bun .github/scripts/probe-mcp.ts
 */
const METADATA = "/.well-known/oauth-protected-resource";
type Ask = (url: string, init?: RequestInit) => Promise<Response>;

/** The staging Worker's own address, or an error: a probe of any other host would say nothing about this deploy. */
export function originOf(value: string | undefined): string {
  if (value !== undefined && /^https:\/\/doriterm-mcp-staging\.[a-z0-9-]+\.workers\.dev$/.test(value)) return value;
  throw new Error("MCP_STAGING_ORIGIN is not the staging Worker's workers.dev origin");
}

const get = (init: RequestInit): RequestInit => ({
  ...init,
  signal: AbortSignal.timeout(15_000),
  redirect: "manual",
});

/** What the Worker at `at` answers otherwise than one without grants does; empty when nothing. */
export async function problemsAt(at: string, ask: Ask = fetch): Promise<string[]> {
  const call = { jsonrpc: "2.0", id: 1, method: "tools/list" };
  const checks = [
    {
      name: "a call without a grant",
      answer: () => ask(`${at}/`, get({ method: "POST", body: JSON.stringify(call) })),
      ok: async (answer: Response) =>
        answer.status === 401 && (answer.headers.get("www-authenticate") ?? "").includes(`"${at}${METADATA}"`),
    },
    {
      name: "its own address",
      answer: () => ask(`${at}${METADATA}`, get({})),
      ok: async (answer: Response) => answer.ok && Reflect.get(Object(await answer.json()), "resource") === at,
    },
  ];
  const found = await Promise.all(
    checks.map(async ({ name, answer, ok }) => {
      try {
        const response = await answer();
        return (await ok(response)) ? [] : [`${name}: ${response.status}`];
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        return [`${name}: ${error.message}`];
      }
    }),
  );
  return found.flat();
}

async function probe(at: string, deadline: number): Promise<number> {
  const problems = await problemsAt(at);
  if (problems.length === 0) {
    console.log("staging refuses a call without a grant and names its own address");
    return 0;
  }
  if (Date.now() > deadline) {
    console.log(`::error title=Probe MCP staging::${problems.join("; ")}`);
    return 1;
  }
  console.log(`waiting for staging: ${problems.join("; ")}`);
  await Bun.sleep(10_000);
  return probe(at, deadline);
}

if (import.meta.main) process.exit(await probe(originOf(process.env["MCP_STAGING_ORIGIN"]), Date.now() + 5 * 60_000));
