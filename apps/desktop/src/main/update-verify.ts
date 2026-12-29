import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { rm } from "node:fs/promises";
import { basename } from "node:path";
import { RELEASE_PUBLIC_KEYS, verifyRelease } from "@doriface/crypto";

/** A download electron-updater finished: the release it belongs to and the file on disk. */
export interface DownloadedUpdate {
  readonly version: string;
  readonly file: string;
}

export interface VerifyOptions {
  /** The update origin the feed came from; it serves every release's files under /v/<version>/. */
  readonly origin: string;
  readonly update: DownloadedUpdate;
  /** Electron's net.fetch in the app, so the system proxy applies as it does to the download itself. */
  readonly fetcher: (url: string) => Promise<Response>;
  readonly trustedKeys?: readonly string[];
}

async function bytes(fetcher: VerifyOptions["fetcher"], url: string): Promise<Uint8Array> {
  const response = await fetcher(url);
  if (!response.ok) throw new Error(`${url} answered HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

/** The sha256 SHA256SUMS.txt lists for `name` (`<sha256>  <name>`, or `*<name>` in binary mode), if any. */
function listed(sums: string, name: string): string | undefined {
  for (const line of sums.split("\n")) {
    const [sha256, file] = line.trim().split(/\s+/);
    if (file !== undefined && file.replace(/^\*/, "") === name) return sha256;
  }
  return undefined;
}

export async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

async function check(
  update: DownloadedUpdate,
  sums: Uint8Array,
  signature: Uint8Array,
  trustedKeys: readonly string[],
): Promise<void> {
  if (!verifyRelease(sums, new TextDecoder().decode(signature), trustedKeys)) {
    throw new Error(`SHA256SUMS.txt for ${update.version} is not signed by a Doriterm release key`);
  }
  const name = basename(update.file);
  const expected = listed(new TextDecoder().decode(sums), name);
  if (expected === undefined) throw new Error(`SHA256SUMS.txt for ${update.version} does not list ${name}`);
  if ((await sha256File(update.file)) !== expected) throw new Error(`sha256 checksum mismatch for ${name}`);
}

/**
 * Resolves only when the downloaded file's sha256 is the one its release's SHA256SUMS.txt lists for its name, and that
 * file carries a release-key signature (#1969), the same list install.sh checks. Anything else rejects with the reason
 * and removes the file, so the next check downloads it again. A list that could not be fetched says nothing about the
 * file: that rejects too, but the file stays, and the next check verifies it without downloading it again.
 */
export async function verifyDownloadedUpdate({
  origin,
  update,
  fetcher,
  trustedKeys = RELEASE_PUBLIC_KEYS,
}: VerifyOptions): Promise<void> {
  const base = `${origin}/v/${update.version}`;
  const [sums, signature] = await Promise.all([
    bytes(fetcher, `${base}/SHA256SUMS.txt`),
    bytes(fetcher, `${base}/SHA256SUMS.txt.sig`),
  ]);
  try {
    await check(update, sums, signature, trustedKeys);
  } catch (error) {
    await rm(update.file, { force: true });
    throw error;
  }
}
