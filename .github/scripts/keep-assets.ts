#!/usr/bin/env bun
/**
 * Adds the files of the builds before this one to apps/web/dist, just before it is deployed (#4995). A deploy replaces
 * every file at once, but a page of the build before is still open, and the edge can hand it out for a moment longer:
 * its lazy files must still be there. A replaced file is served for KEEP_MS after the deploy that replaced it, then it
 * is gone and answers 404 like any other missing file.
 *
 * /kept-assets.json says what the live build serves under /assets/: each file's sha256, and for a file an earlier build
 * left, when it goes. This build's own files always win. A file that does not arrive, or arrives with other bytes, is
 * left out with a warning, and so is every file not here after STEP_MS: an old file never stops a deploy.
 *
 * Usage: bun .github/scripts/keep-assets.ts <https origin>
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { field, realIo } from "./deploy-web-gate.ts";

const DIST = join(import.meta.dir, "..", "..", "apps", "web", "dist");
export const LIST = "kept-assets.json";
export const KEEP_MS = 24 * 60 * 60 * 1000;
/** Workers take 20,000 static files per version; a burst of deploys drops its oldest files instead of failing. */
export const MAX_KEPT = 10_000;
const FETCHES = 32;
const ANSWER_MS = 30_000;
/** For everything read from the origin, its list included. */
const STEP_MS = 2 * 60 * 1000;

/** A name the build gives a file: nothing that could be written outside dist/assets. */
const ASSET = /^assets\/(?:[\w-][\w.-]*\/)*[\w-][\w.-]*$/;

interface Kept {
  readonly path: string;
  readonly sha256: string;
  /** When it goes, in ms since the epoch; null while it belongs to the live build. */
  readonly until: number | null;
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const sha256 = (bytes: Uint8Array): string => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

function parseList(value: unknown): Kept[] {
  const files = field(value, "files");
  if (!Array.isArray(files)) return [];
  return files.flatMap((file: unknown) => {
    const [path, hash, until] = [field(file, "path"), field(file, "sha256"), field(file, "until")];
    if (typeof path !== "string" || !ASSET.test(path) || typeof hash !== "string") return [];
    return until === null || typeof until === "number" ? [{ path, sha256: hash, until }] : [];
  });
}

/** Ends one request after ANSWER_MS, or with the whole step. */
const within = (deadline: AbortSignal): AbortSignal => AbortSignal.any([deadline, AbortSignal.timeout(ANSWER_MS)]);

/** What the origin serves now; empty before the first build with a list, whose place the app's page answers. */
async function liveList(
  fetcher: Fetch,
  origin: string,
  deadline: AbortSignal,
  log: (line: string) => void,
): Promise<Kept[]> {
  const url = `${origin}/${LIST}`;
  try {
    const response = await fetcher(url, { cache: "no-store", signal: within(deadline) });
    if (response.ok && (response.headers.get("content-type") ?? "").includes("json"))
      return parseList(await response.json());
    log(`::warning title=Keep assets::${url} -> ${response.status}: it lists no files, so none are kept`);
  } catch (error) {
    log(`::warning title=Keep assets::${url} did not answer, so no files are kept: ${String(error)}`);
  }
  return [];
}

export async function keepAssets(options: {
  readonly dist: string;
  readonly origin: string;
  readonly now: number;
  readonly fetcher: Fetch;
  /** Ends the requests still out and asks for no more; what has arrived by then is kept. */
  readonly deadline: AbortSignal;
  readonly log: (line: string) => void;
}): Promise<void> {
  const { dist, origin, now, fetcher, deadline, log } = options;
  const own: Kept[] = readdirSync(join(dist, "assets"), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const file = join(entry.parentPath, entry.name);
      const path = file.slice(dist.length + 1).replaceAll(sep, "/");
      return { path, sha256: sha256(readFileSync(file)), until: null };
    });
  const built = new Set(own.map(({ path }) => path));
  const wanted = (await liveList(fetcher, origin, deadline, log))
    .filter(({ path }) => !built.has(path))
    .map(({ path, sha256: hash, until }) => ({ path, sha256: hash, until: until ?? now + KEEP_MS }))
    .filter(({ until }) => until > now)
    .toSorted((a, b) => b.until - a.until)
    .slice(0, MAX_KEPT);

  const kept: Kept[] = [];
  let refused = 0;
  const queue = wanted.values();
  const take = async (): Promise<void> => {
    for (const file of queue) {
      try {
        // oxlint-disable-next-line no-await-in-loop -- FETCHES of these loops share the queue
        const response = await fetcher(`${origin}/${file.path}`, { signal: within(deadline) });
        if (!response.ok) throw new Error(`status ${response.status}`);
        // oxlint-disable-next-line no-await-in-loop -- as above
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (sha256(bytes) !== file.sha256) throw new Error("other bytes than the list names");
        const target = join(dist, file.path);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, bytes);
        kept.push(file);
      } catch (error) {
        if (deadline.aborted) return;
        refused += 1;
        log(`::warning title=Keep assets::${file.path} is not kept: ${String(error)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: FETCHES }, take));
  const late = wanted.length - kept.length - refused;
  if (late > 0) log(`::warning title=Keep assets::${late} files had not arrived in time and are not kept`);
  writeFileSync(join(dist, LIST), `${JSON.stringify({ files: [...own, ...kept] })}\n`);
  log(`${own.length} files of this build, ${kept.length} of earlier builds`);
}

if (import.meta.main) {
  const origin = (Bun.argv[2] ?? "").replace(/\/+$/, "");
  if (!/^https:\/\/[^/]+$/.test(origin)) {
    console.error("usage: bun .github/scripts/keep-assets.ts <https origin>");
    process.exit(2);
  }
  await keepAssets({
    dist: DIST,
    origin,
    now: Date.now(),
    fetcher: realIo.fetch,
    deadline: AbortSignal.timeout(STEP_MS),
    log: (line) => console.log(line),
  });
}
