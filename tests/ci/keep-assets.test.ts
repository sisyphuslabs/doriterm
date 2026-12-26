import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KEEP_MS, keepAssets, LIST } from "../../.github/scripts/keep-assets.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function build(files: Record<string, string>): string {
  const dist = mkdtempSync(join(tmpdir(), "keep-assets-"));
  roots.push(dist);
  mkdirSync(join(dist, "assets", "code"), { recursive: true });
  for (const [path, body] of Object.entries(files)) writeFileSync(join(dist, path), body);
  return dist;
}

/** An origin serving one deployed dist, answering anything else as the app does: its page, or 404 under /assets/. */
function edge() {
  let live = "";
  const broken = new Map<string, Response>();
  return {
    serve: (dist: string) => void (live = dist),
    broken,
    fetcher: async (url: string): Promise<Response> => {
      const path = new URL(url).pathname.slice(1);
      const answer = broken.get(path);
      if (answer !== undefined) return answer;
      const file = join(live, path);
      if (existsSync(file))
        return new Response(readFileSync(file), {
          headers: { "content-type": path.endsWith(".json") ? "application/json" : "text/javascript" },
        });
      if (path.startsWith("assets/")) return new Response("Not found", { status: 404 });
      return new Response("<!doctype html>", { headers: { "content-type": "text/html" } });
    },
  };
}

const START = Date.UTC(2026, 11, 23);

/** Deploys `files` over what the edge serves, as the workflow does, and answers the deployed dist and the log. */
async function deploy(site: ReturnType<typeof edge>, files: Record<string, string>, now: number) {
  const dist = build(files);
  const logged: string[] = [];
  await keepAssets({
    dist,
    origin: "https://app.test",
    now,
    fetcher: site.fetcher,
    deadline: new AbortController().signal,
    log: (line) => logged.push(line),
  });
  site.serve(dist);
  return { dist, logged };
}

const has = (dist: string, path: string): boolean => existsSync(join(dist, path));

test("a page of the build before still finds its lazy files, for a day after the deploy that replaced them", async () => {
  const site = edge();
  await deploy(site, { "assets/gate-one.js": "one", "assets/code/rust-aa.js": "rust" }, START);
  const second = await deploy(site, { "assets/gate-two.js": "two" }, START + 1000);
  expect(readFileSync(join(second.dist, "assets/gate-one.js"), "utf8")).toBe("one");
  expect(has(second.dist, "assets/code/rust-aa.js")).toBe(true);
  // Two deploys later it is still there; the day counts from the deploy that replaced it, not from the latest one.
  const third = await deploy(site, { "assets/gate-three.js": "three" }, START + KEEP_MS);
  expect([has(third.dist, "assets/gate-one.js"), has(third.dist, "assets/gate-two.js")]).toEqual([true, true]);
  const fourth = await deploy(site, { "assets/gate-four.js": "four" }, START + KEEP_MS + 1000);
  expect([has(fourth.dist, "assets/gate-one.js"), has(fourth.dist, "assets/gate-two.js")]).toEqual([false, true]);
});

test("this build's own file wins over an earlier one of the same name", async () => {
  const site = edge();
  await deploy(site, { "assets/gate.js": "before" }, START);
  const { dist } = await deploy(site, { "assets/gate.js": "now" }, START + 1000);
  expect(readFileSync(join(dist, "assets/gate.js"), "utf8")).toBe("now");
});

test("an origin with no list keeps nothing, and a missing or changed file is left out with a warning", async () => {
  const site = edge();
  site.serve(build({ "assets/old.js": "old" }));
  const first = await deploy(site, { "assets/a.js": "a", "assets/b.js": "b", "assets/c.js": "c" }, START);
  expect(has(first.dist, "assets/old.js")).toBe(false);
  site.broken.set("assets/a.js", new Response("gone", { status: 404 }));
  site.broken.set("assets/b.js", new Response("not b"));
  const second = await deploy(site, { "assets/d.js": "d" }, START + 1000);
  expect(["a", "b", "c"].map((name) => has(second.dist, `assets/${name}.js`))).toEqual([false, false, true]);
  expect(second.logged.filter((line) => line.startsWith("::warning"))).toHaveLength(2);
});

test("a listed name that would leave dist/assets is never fetched or written", async () => {
  const site = edge();
  const names = ["assets/../index.html", "../outside.js", "assets//x.js", "sw.js"];
  const files = names.map((path) => ({ path, sha256: "0", until: null }));
  site.serve(build({ [LIST]: JSON.stringify({ files }) }));
  const { dist, logged } = await deploy(site, { "assets/a.js": "a" }, START);
  expect(logged).toEqual(["1 files of this build, 0 of earlier builds"]);
  expect(has(dist, "index.html")).toBe(false);
});

/** A real server for one deploy; `answer` may never answer, and `stop` is the step's deadline. */
async function deployFrom(answer: (path: string, stop: () => void) => Response | Promise<Response>) {
  const dist = build({ "assets/new.js": "new" });
  const logged: string[] = [];
  const deadline = new AbortController();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => answer(new URL(request.url).pathname.slice(1), () => deadline.abort()),
  });
  try {
    await keepAssets({
      dist,
      origin: server.url.origin,
      now: START,
      fetcher: fetch,
      deadline: deadline.signal,
      log: (line) => logged.push(line),
    });
  } finally {
    await server.stop(true);
  }
  const { files } = JSON.parse(readFileSync(join(dist, LIST), "utf8")) as { files: { path: string }[] };
  return { dist, logged, listed: files.map(({ path }) => path) };
}

const never = new Promise<Response>(() => undefined);

test("at the deadline the requests still out end, what arrived is kept, and the list names only files that are there", async () => {
  const hash = new Bun.CryptoHasher("sha256").update("old").digest("hex");
  const slow = Array.from({ length: 40 }, (_, index) => `assets/slow-${index}.js`);
  const files = ["assets/old.js", ...slow].map((path) => ({ path, sha256: hash, until: null }));
  let asked = 0;
  const { dist, logged, listed } = await deployFrom((path, stop) => {
    if (path === LIST) return Response.json({ files });
    if (path === "assets/old.js") return new Response("old");
    asked += 1;
    // 32 requests run at once: the 32nd slow one is asked for only once old.js has been written.
    if (asked === 32) stop();
    // Half never answer; the others send a first byte and never the rest.
    return asked % 2 === 0
      ? never
      : new Response(new ReadableStream({ start: (body) => body.enqueue(new TextEncoder().encode("o")) }));
  });
  expect(asked).toBe(32);
  expect(listed.toSorted()).toEqual(["assets/new.js", "assets/old.js"]);
  expect(readFileSync(join(dist, "assets/old.js"), "utf8")).toBe("old");
  expect(slow.filter((path) => has(dist, path))).toEqual([]);
  expect(logged).toEqual([
    "::warning title=Keep assets::40 files had not arrived in time and are not kept",
    "1 files of this build, 1 of earlier builds",
  ]);
});

test("a list that never arrives ends with the same deadline, and the deploy goes on with this build's files", async () => {
  const { logged, listed } = await deployFrom((_path, stop) => {
    stop();
    return never;
  });
  expect(listed).toEqual(["assets/new.js"]);
  expect(logged).toHaveLength(2);
  expect(logged[0]).toContain("did not answer, so no files are kept");
});
