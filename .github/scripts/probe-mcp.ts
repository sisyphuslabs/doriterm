#!/usr/bin/env bun
/**
 * Probes the staging Worker of apps/mcp (#2780) on its workers.dev address: a call without a grant is refused with 401 and
 * told where to sign in, and the Worker is known by its own address, not production's. Retries for up to five minutes
 * while a new address comes up. The address depends on the account, so it is read from the Cloudflare API
 * (CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID) and not printed.
 *
 * Usage: bun .github/scripts/probe-mcp.ts <worker>
 */
import { cloudflare } from "./get-deploy.ts";

const METADATA = "/.well-known/oauth-protected-resource";
type Ask = (url: string, init?: RequestInit) => Promise<Response>;

/** The Worker's address, from GET .../workers/subdomain. */
export function stagingAddress(worker: string, subdomain: unknown): string {
  const name: unknown = Reflect.get(Object(subdomain), "subdomain");
  if (typeof name !== "string" || name === "") throw new Error("the account has no workers.dev address yet");
  return `https://${worker}.${name}.workers.dev`;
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

async function probe(worker: string, at: string, deadline: number): Promise<number> {
  const problems = await problemsAt(at);
  if (problems.length === 0) {
    console.log(`${worker} refuses a call without a grant and names its own address`);
    return 0;
  }
  if (Date.now() > deadline) {
    console.log(`::error title=Probe ${worker}::${problems.join("; ")}`);
    return 1;
  }
  console.log(`waiting for ${worker}: ${problems.join("; ")}`);
  await Bun.sleep(10_000);
  return probe(worker, at, deadline);
}

if (import.meta.main) {
  const worker = Bun.argv[2];
  if (worker === undefined || !/^[a-z0-9-]+$/.test(worker)) {
    console.error("usage: probe-mcp.ts <worker>");
    process.exit(2);
  }
  const at = stagingAddress(worker, await cloudflare("/workers/subdomain"));
  process.exit(await probe(worker, at, Date.now() + 5 * 60_000));
}
