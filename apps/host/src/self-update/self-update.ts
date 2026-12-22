import { createHash } from "node:crypto";
import { chmod, rename, rm, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { RELEASE_PUBLIC_KEYS, RELEASE_SIGNATURE_SUFFIX, type ReleasePublicKeys, verifyRelease } from "@doriface/crypto";
import { compareVersions, type HostManifest, hostTarget, parseHostManifest } from "./manifest.ts";
import { inRollout } from "./rollout.ts";
import { afterVerified, olderThanSeen, readSeen, writeSeen } from "./seen.ts";

export const UPDATE_ORIGIN = "https://get.doriterm.com";
export type UpdateChannel = "stable" | "beta";

export type SelfUpdatePhase = "manifest" | "signature" | "download" | "verify" | "check" | "install";

export class SelfUpdateError extends Error {
  override readonly name = "SelfUpdateError";
  readonly phase: SelfUpdatePhase;
  constructor(phase: SelfUpdatePhase, message: string, options?: ErrorOptions) {
    super(message, options);
    this.phase = phase;
  }
}

export type UpdateOutcome =
  | { readonly kind: "current"; readonly version: string }
  | { readonly kind: "held"; readonly version: string; readonly rollout: number }
  | { readonly kind: "below-minimum"; readonly version: string; readonly minimum: string }
  | { readonly kind: "updated"; readonly version: string };

export interface SelfUpdateOptions {
  readonly channel: UpdateChannel;
  readonly origin?: string;
  readonly currentVersion: string;
  /** The binary to replace: the running doriface-host. */
  readonly binary: string;
  /** This host's rollout id (rollout.ts updaterId). */
  readonly updaterId: string;
  readonly platform?: NodeJS.Platform;
  readonly arch?: string;
  readonly trustedKeys?: ReleasePublicKeys;
  readonly fetcher?: (url: string) => Promise<Response>;
  /** Runs a binary with arguments and answers its exit code and output. */
  readonly run?: (file: string, args: readonly string[]) => Promise<{ readonly code: number; readonly out: string }>;
  /** Where update-seen.json keeps the newest manifest verified on each channel; none keeps no record. */
  readonly stateDir?: string | undefined;
  readonly log?: (line: string) => void;
  readonly now?: () => number;
}

const runFile = (file: string, args: readonly string[]): Promise<{ code: number; out: string }> =>
  new Promise((resolve) => {
    execFile(file, [...args], { timeout: 30_000, maxBuffer: 1 << 20 }, (error, stdout, stderr) => {
      const code = error === null ? 0 : typeof error.code === "number" ? error.code : 1;
      resolve({ code, out: `${stdout}${stderr}`.trim() });
    });
  });

/** The manifest and its signatures are a few thousand bytes; this bounds what a hostile or broken origin can make us read. */
const SMALL_FILE_LIMIT = 64 * 1024;

/**
 * The body, read only up to `limit` bytes (#1983): a body that goes past it is cancelled there and refused, so at most
 * the limit plus the one chunk that crossed it is ever held in memory (#2297).
 */
async function bytesOf(
  fetcher: (url: string) => Promise<Response>,
  url: string,
  phase: SelfUpdatePhase,
  limit: { readonly bytes: number; readonly tooLarge: string },
) {
  let response: Response;
  try {
    response = await fetcher(url);
  } catch (error) {
    throw new SelfUpdateError(phase, `cannot reach ${url}`, { cause: error });
  }
  if (!response.ok) throw new SelfUpdateError(phase, `${url} answered HTTP ${response.status}`);
  if (response.body === null) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- a stream is read one chunk after another
    const next = await reader.read();
    if (next.done) break;
    total += next.value.byteLength;
    if (total > limit.bytes) {
      // oxlint-disable-next-line no-await-in-loop -- the loop ends here: the body is cancelled, then refused
      await reader.cancel();
      throw new SelfUpdateError(phase === "download" ? "verify" : phase, limit.tooLarge);
    }
    chunks.push(next.value);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}

const small = (name: string) => ({
  bytes: SMALL_FILE_LIMIT,
  tooLarge: `the ${name} is larger than ${SMALL_FILE_LIMIT} bytes`,
});

/**
 * One check, in the order #1969 fixes, stopping at the first failure: the manifest and its signatures are fetched and both
 * signatures verified against the keys compiled into this binary before anything else is read from it; a version that is
 * not newer, a host below the manifest's floor, and a host outside the rollout stop there; otherwise the build is
 * downloaded to <binary>.new, its size and sha256 checked, it must answer --version with the manifest's version, and it
 * is renamed over the binary. The caller exits, and the service manager starts the new binary.
 */
export async function selfUpdate(options: SelfUpdateOptions): Promise<UpdateOutcome> {
  const origin = (options.origin ?? UPDATE_ORIGIN).replace(/\/+$/, "");
  const fetcher = options.fetcher ?? ((url: string) => fetch(url, { redirect: "follow" }));
  const base = `${origin}/host/${options.channel}/manifest.json`;
  const signatureFile = async (suffix: string): Promise<string> =>
    new TextDecoder().decode(await bytesOf(fetcher, `${base}${suffix}`, "signature", small("signature")));
  const [body, ed25519, mldsa65] = await Promise.all([
    bytesOf(fetcher, base, "manifest", small("manifest")),
    signatureFile(RELEASE_SIGNATURE_SUFFIX.ed25519),
    signatureFile(RELEASE_SIGNATURE_SUFFIX.mldsa65),
  ]);
  if (!verifyRelease(body, { ed25519, mldsa65 }, options.trustedKeys ?? RELEASE_PUBLIC_KEYS)) {
    throw new SelfUpdateError(
      "signature",
      "the manifest's signature is not one this host trusts; nothing was downloaded",
    );
  }
  const manifest: HostManifest | null = parseHostManifest(new TextDecoder().decode(body));
  if (manifest === null) throw new SelfUpdateError("manifest", "the signed manifest is malformed");
  // A beta host may take stable's manifest (the Worker offers beta the newer of the two); stable never takes beta's.
  if (manifest.channel !== options.channel && !(options.channel === "beta" && manifest.channel === "stable")) {
    throw new SelfUpdateError("manifest", `the signed manifest is for ${manifest.channel}, not ${options.channel}`);
  }
  // A manifest older than one this host already verified on the channel is answered as current: a genuine but old
  // manifest served again cannot hold the host back or lead it to an older release.
  const log = options.log ?? (() => undefined);
  const record = options.stateDir === undefined ? undefined : await readSeen(options.stateDir);
  const seen = record?.[options.channel];
  if (seen !== undefined && olderThanSeen(manifest, seen)) {
    log(`the ${options.channel} manifest names ${manifest.version}, older than ${seen.version} already verified here`);
    return { kind: "current", version: options.currentVersion };
  }
  if (options.stateDir !== undefined && record !== undefined) {
    const { entry, note } = afterVerified(options.channel, manifest, seen, (options.now ?? Date.now)());
    if (note !== undefined) log(note);
    if (JSON.stringify(entry) !== JSON.stringify(seen)) {
      await writeSeen(options.stateDir, { ...record, [options.channel]: entry }).catch((error: unknown) =>
        log(`update-seen.json was not written: ${error instanceof Error ? error.message : String(error)}`),
      );
    }
  }
  const { version } = manifest;
  if (compareVersions(version, options.currentVersion) <= 0)
    return { kind: "current", version: options.currentVersion };
  if (manifest.minimum !== undefined && compareVersions(options.currentVersion, manifest.minimum) < 0) {
    return { kind: "below-minimum", version, minimum: manifest.minimum };
  }
  if (!inRollout(options.updaterId, manifest.rollout)) return { kind: "held", version, rollout: manifest.rollout };

  const target = hostTarget(options.platform ?? process.platform, options.arch ?? process.arch);
  const build = target === undefined ? undefined : manifest.targets[target];
  if (build === undefined) throw new SelfUpdateError("manifest", `${version} has no build for this host`);
  if (new URL(build.url).origin !== new URL(origin).origin) {
    throw new SelfUpdateError("manifest", `the manifest names a build outside ${origin}: ${build.url}`);
  }
  const download = await bytesOf(fetcher, build.url, "download", {
    bytes: build.size,
    tooLarge: `the download is larger than the ${build.size} bytes the manifest names; nothing was replaced`,
  });
  const got = createHash("sha256").update(download).digest("hex");
  if (download.byteLength !== build.size || got !== build.sha256) {
    throw new SelfUpdateError(
      "verify",
      `the download does not match the manifest (sha256 ${got}); nothing was replaced`,
    );
  }
  const next = `${options.binary}.new`;
  try {
    await writeFile(next, download, { mode: 0o755 });
    await chmod(next, 0o755);
    const check = await (options.run ?? runFile)(next, ["--version"]);
    if (check.code !== 0 || check.out.split(/\s+/).at(-1) !== version) {
      throw new SelfUpdateError("check", `the new binary answers "${check.out}" to --version, not ${version}`);
    }
    await rename(next, options.binary);
  } catch (error) {
    await rm(next, { force: true });
    if (error instanceof SelfUpdateError) throw error;
    throw new SelfUpdateError("install", `replacing ${options.binary} failed`, { cause: error });
  }
  return { kind: "updated", version };
}
