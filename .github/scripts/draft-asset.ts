#!/usr/bin/env bun
/**
 * Reads and attaches one file of a draft release by the release's id, for release.yml's Sign job. `gh release` finds a
 * draft by its tag in the list of releases, and that list can lack a draft for a while after another job has used it
 * (#4513). GitHub's answers can still be late, so a file that is not there yet is waited for, but not for long.
 *
 *   GITHUB_REPOSITORY=... GH_TOKEN=... bun .github/scripts/draft-asset.ts download <release id> <name> <dir>
 *   GITHUB_REPOSITORY=... GH_TOKEN=... bun .github/scripts/draft-asset.ts attach <release id> <file>
 */
import { mkdirSync } from "node:fs";
import { basename, join } from "node:path";

interface Asset {
  readonly id: number;
  readonly name: string;
  readonly state: string;
  readonly digest: string | null;
}

export interface Draft {
  readonly repository: string;
  readonly id: string;
  readonly token: string;
  readonly request: (url: string, init: RequestInit) => Promise<Response>;
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
}

const LIMIT_MS = 180_000;
const EVERY_MS = 5_000;

/** GitHub does not have it yet, or could not say: worth asking again. */
class NotYet extends Error {}

async function ask(draft: Draft, url: string, init: RequestInit = {}): Promise<Response> {
  const headers = { accept: "application/vnd.github+json", ...init.headers, authorization: `Bearer ${draft.token}` };
  const response = await draft.request(url, { ...init, headers }).catch((error: unknown) => {
    throw new NotYet(`${url}: ${String(error)}`);
  });
  if (response.ok) return response;
  const said = `${url} answered ${response.status}`;
  throw response.status === 404 || response.status >= 500 ? new NotYet(said) : new Error(said);
}

async function patiently<T>(draft: Draft, what: string, once: () => Promise<T>): Promise<T> {
  const from = draft.now();
  for (;;) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- each try follows the one before
      return await once();
    } catch (error) {
      if (!(error instanceof NotYet)) throw error;
      const waited = draft.now() - from;
      if (waited >= LIMIT_MS)
        throw new Error(`${what}: gave up after ${Math.round(waited / 1000)} s; ${error.message}`, { cause: error });
      console.log(`${what}: not yet after ${Math.round(waited / 1000)} s; ${error.message}`);
      // oxlint-disable-next-line no-await-in-loop -- as above
      await draft.sleep(EVERY_MS);
    }
  }
}

const api = (draft: Draft): string => `https://api.github.com/repos/${draft.repository}/releases`;

async function assets(draft: Draft): Promise<readonly Asset[]> {
  return ((await (await ask(draft, `${api(draft)}/${draft.id}`)).json()) as { assets: Asset[] }).assets;
}

export const download = (draft: Draft, name: string): Promise<Uint8Array> =>
  patiently(draft, `${name} of release ${draft.id}`, async () => {
    const asset = (await assets(draft)).find((one) => one.name === name && one.state === "uploaded");
    if (asset === undefined) throw new NotYet(`the release does not list ${name}`);
    const accept = "application/octet-stream";
    const bytes = await (await ask(draft, `${api(draft)}/assets/${asset.id}`, { headers: { accept } })).bytes();
    const digest = `sha256:${new Bun.CryptoHasher("sha256").update(bytes).digest("hex")}`;
    if (asset.digest !== digest) throw new NotYet(`${name} is ${digest}, the release lists ${asset.digest}`);
    return bytes;
  });

/** Replaces a file of the same name, so a re-run of the job attaches its own. */
export const attach = (draft: Draft, name: string, bytes: Uint8Array<ArrayBuffer>): Promise<void> =>
  patiently(draft, `attaching ${name} to release ${draft.id}`, async () => {
    const old = (await assets(draft)).find((one) => one.name === name);
    if (old !== undefined) await ask(draft, `${api(draft)}/assets/${old.id}`, { method: "DELETE" });
    const url = `https://uploads.github.com/repos/${draft.repository}/releases/${draft.id}/assets?name=${name}`;
    await ask(draft, url, { method: "POST", body: bytes, headers: { "content-type": "application/octet-stream" } });
  });

if (import.meta.main) {
  const [verb, id = "", file = "", dir = ""] = Bun.argv.slice(2);
  const { GITHUB_REPOSITORY: repository = "", GH_TOKEN: token = "" } = process.env;
  try {
    if (!/^\d+$/.test(id)) throw new Error(`"${id}" is not a release id`);
    if (repository === "" || token === "") throw new Error("GITHUB_REPOSITORY and GH_TOKEN must be set");
    const draft: Draft = { repository, id, token, request: fetch, now: () => performance.now(), sleep: Bun.sleep };
    if (verb === "download" && dir !== "") {
      const bytes = await download(draft, file);
      mkdirSync(dir, { recursive: true });
      await Bun.write(join(dir, file), bytes);
    } else if (verb === "attach" && file !== "") await attach(draft, basename(file), await Bun.file(file).bytes());
    else throw new Error("usage: draft-asset.ts download <release id> <name> <dir> | attach <release id> <file>");
    console.log(`${verb} ${basename(file)}: done`);
  } catch (error) {
    console.error(`::error title=Draft release::${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
