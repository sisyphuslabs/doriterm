import { expect, test } from "bun:test";
import { probes, run } from "../../.github/scripts/probe-web.ts";

const POLICY = "default-src 'none'";
const PAGE = '<!doctype html><script type="module" crossorigin src="/assets/index-aa.js"></script>';
const WORKER = '[{"revision":null,"url":"assets/index-aa.js"}]';
const INJECTED = `${PAGE}<script defer src="https://static.example/beacon.min.js"></script>`;

/** The hosted app's page and its /index.html redirect, with `rewrite` as the edge in front of it. */
function edge(rewrite: (request: Request) => string) {
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === "/index.html") return Response.redirect(`/${url.search}`, 307);
      return new Response(rewrite(request), {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "public, max-age=0, must-revalidate, no-transform",
          "x-content-type-options": "nosniff",
          "content-security-policy": POLICY,
        },
      });
    },
  });
}

/** The paths of the pages that fail the probe behind that edge. */
async function failing(rewrite: (request: Request) => string): Promise<string[]> {
  await using server = edge(rewrite);
  const pages = probes(PAGE, WORKER, POLICY, "{}").filter(({ path }) => /^\/(?:pair|index\.html)?$/.test(path));
  expect(pages).toHaveLength(3);
  const origin = server.url.origin;
  const failures = await Promise.all(pages.map(async (probe) => (await run(origin, probe)).failure));
  return pages.filter((_probe, index) => failures[index] !== undefined).map(({ path }) => path);
}

test("a page served as built passes, the worker's own request through its redirect included", async () => {
  expect(await failing(() => PAGE)).toEqual([]);
});

test("a script the edge adds only for browsers fails every page", async () => {
  expect(
    await failing((request) => (request.headers.get("user-agent")?.includes("Chrome/") ? INJECTED : PAGE)),
  ).toEqual(["/", "/pair", "/index.html"]);
});

test("a page changed only in the answer to the worker fails too", async () => {
  expect(await failing((request) => (request.headers.get("sec-fetch-mode") === "cors" ? INJECTED : PAGE))).toEqual([
    "/index.html",
  ]);
});
