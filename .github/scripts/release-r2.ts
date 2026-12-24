#!/usr/bin/env bun
/**
 * The command line release.yml and release-channel.yml run against the release bucket (#1969).
 *
 *   mirror  --bucket B --origin O --version V --channel stable|beta --rollout N [--minimum M] --dir D --assets A --run-id R
 *           A is `gh release view <tag> --json assets` saved to a file; D holds the downloaded files (release-mirror.ts)
 *   channel --bucket B --origin O --channel stable|beta --op head|promote|rollback|yank|resign [--version V] [--percent N]
 *   probe   --origin O --channel stable|beta --version V   waits up to five minutes for /dl to name V
 *   sign    --dir D   signs D/SHA256SUMS.txt into D/SHA256SUMS.txt.sig and D/SHA256SUMS.txt.mldsa65.sig, for release.yml's draft before Publish (#2297)
 *   core-fetch  --version V --dir D   downloads herdr-core V's manifest (D/upstream.json) and archives (core-mirror.ts)
 *   core-mirror --bucket B --origin O --version V --dir D [--staged-origin S]   checks them against .github/core-pins.json
 *           (and, given S, the manifest S signed for V), uploads and signs them, then moves core/latest
 *
 * Secrets come from the environment and are never printed: R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY (an R2 token
 * scoped to the one bucket), CLOUDFLARE_ACCOUNT_ID (the R2 endpoint), RELEASE_SIGNING_KEY (base64 Ed25519 seed) and
 * RELEASE_SIGNING_KEY_MLDSA65 (base64 ML-DSA-65 seed).
 */
import { parseArgs } from "node:util";
import { type Channel, isChannel, isVersion } from "../../apps/get/src/names.ts";
import {
  parseReleaseSecret,
  RELEASE_PUBLIC_KEYS,
  type ReleaseSecret,
} from "../../packages/crypto/src/release-signing.ts";
import { R2Store } from "./r2-store.ts";
import { type Operation, runOperation } from "./release-channel.ts";
import { fetchStagedCore, fetchUpstreamCore, mirrorCore, pinsFor } from "./core-mirror.ts";
import { type GitHubAsset, mirrorRelease, signChecksums } from "./release-mirror.ts";

const fail = (message: string): never => {
  console.log(`::error title=Release bucket::${message}`);
  process.exit(1);
};

const env = (name: string): string => process.env[name] || fail(`${name} is not set`);

const signingSecret = (): ReleaseSecret =>
  parseReleaseSecret({ ed25519: env("RELEASE_SIGNING_KEY"), mldsa65: env("RELEASE_SIGNING_KEY_MLDSA65") });

const { positionals, values } = parseArgs({
  args: Bun.argv.slice(2),
  allowPositionals: true,
  options: Object.fromEntries(
    [
      "bucket",
      "origin",
      "version",
      "channel",
      "rollout",
      "minimum",
      "dir",
      "assets",
      "run-id",
      "op",
      "percent",
      "staged-origin",
    ].map((name) => [name, { type: "string" }] as const),
  ),
});
const arg = (name: string): string => {
  const value = values[name];
  return typeof value === "string" && value !== "" ? value : fail(`--${name} is required`);
};
const channelArg = (): Channel => {
  const channel = arg("channel");
  return isChannel(channel) ? channel : fail(`--channel must be stable or beta, not ${channel}`);
};
const versionArg = (): string => {
  const version = arg("version").replace(/^v/, "");
  return isVersion(version) ? version : fail(`--version ${version} is not X.Y.Z[-pre]`);
};
const origin = (): string => {
  const value = arg("origin");
  return /^https:\/\/[a-z0-9.-]+$/.test(value) ? value : fail(`--origin ${value} is not an https origin`);
};
const store = () =>
  new R2Store({
    endpoint: `https://${env("CLOUDFLARE_ACCOUNT_ID")}.r2.cloudflarestorage.com`,
    bucket: arg("bucket"),
    accessKeyId: env("R2_ACCESS_KEY_ID"),
    secretAccessKey: env("R2_SECRET_ACCESS_KEY"),
  });
const percent = (name: string): number => {
  const value = Number(arg(name));
  return Number.isInteger(value) && value >= 0 && value <= 100 ? value : fail(`--${name} must be 0 to 100`);
};

async function probe(): Promise<void> {
  const channel = channelArg();
  const version = versionArg();
  const url = `${origin()}/dl/${channel === "beta" ? "beta/" : ""}host-linux-x64`;
  const deadline = Date.now() + 5 * 60_000;
  const attempt = async (): Promise<void> => {
    const response = await fetch(url, { redirect: "manual", headers: { "User-Agent": "doriterm-install-qa mirror" } });
    const location = response.headers.get("location") ?? "";
    if (response.status === 302 && location.includes(`/v/${version}/`)) return console.log(`${url} -> ${location}`);
    if (Date.now() > deadline) fail(`${url} still answers ${response.status} ${location} after five minutes`);
    await Bun.sleep(10_000);
    return attempt();
  };
  await attempt();
}

const command = positionals[0];
const now = new Date().toISOString();
try {
  if (command === "mirror") {
    const listed: unknown = await Bun.file(arg("assets")).json();
    const raw: unknown = typeof listed === "object" && listed !== null ? Reflect.get(listed, "assets") : undefined;
    const assets: GitHubAsset[] = (Array.isArray(raw) ? raw : []).map((entry: unknown) => ({
      name: String(typeof entry === "object" && entry !== null ? Reflect.get(entry, "name") : ""),
      digest: String(typeof entry === "object" && entry !== null ? Reflect.get(entry, "digest") : ""),
    }));
    const minimum = values["minimum"];
    if (minimum !== undefined && minimum !== "" && !isVersion(minimum)) fail(`--minimum ${minimum} is not a version`);
    await mirrorRelease(
      store(),
      {
        version: versionArg(),
        channel: channelArg(),
        rollout: percent("rollout"),
        runId: arg("run-id"),
        now,
        origin: origin(),
        dir: arg("dir"),
        assets,
        secretKey: signingSecret(),
        trustedKeys: RELEASE_PUBLIC_KEYS,
        ...(minimum === undefined || minimum === "" ? {} : { minimum }),
      },
      (line) => console.log(line),
    );
  } else if (command === "channel") {
    const op = arg("op");
    const operation: Operation =
      op === "head" || op === "resign"
        ? { op }
        : op === "promote"
          ? { op, version: versionArg(), percent: percent("percent") }
          : op === "rollback" || op === "yank"
            ? { op, version: versionArg() }
            : fail(`--op must be head, promote, rollback, yank or resign, not ${op}`);
    const needsKey = operation.op !== "head";
    console.log(
      await runOperation(
        {
          store: store(),
          channel: channelArg(),
          origin: origin(),
          secretKey: needsKey ? signingSecret() : { ed25519: new Uint8Array(32), mldsa65: new Uint8Array(32) },
          now,
        },
        operation,
      ),
    );
  } else if (command === "probe") {
    await probe();
  } else if (command === "sign") {
    await signChecksums(arg("dir"), signingSecret(), RELEASE_PUBLIC_KEYS);
    console.log(`signed ${arg("dir")}/SHA256SUMS.txt`);
  } else if (command === "core-fetch") {
    await fetchUpstreamCore(versionArg(), arg("dir"));
    console.log(`downloaded herdr-core ${versionArg()} into ${arg("dir")}`);
  } else if (command === "core-mirror") {
    await mirrorCore(
      store(),
      {
        version: versionArg(),
        origin: origin(),
        upstreamManifest: await Bun.file(`${arg("dir")}/upstream.json`).text(),
        dir: arg("dir"),
        secretKey: signingSecret(),
        trustedKeys: RELEASE_PUBLIC_KEYS,
        // The checkout's own file: the digests a reviewed change committed, never anything fetched.
        pins: pinsFor(await Bun.file(new URL("../core-pins.json", import.meta.url)).text(), versionArg()),
        ...(values["staged-origin"] ? { staged: await fetchStagedCore(arg("staged-origin"), versionArg()) } : {}),
      },
      (line) => console.log(line),
    );
  } else {
    fail("usage: release-r2.ts mirror|channel|probe|sign|core-fetch|core-mirror (see the header)");
  }
} catch (error) {
  if (!(error instanceof Error)) throw error;
  fail(error.message.replaceAll("\n", " "));
}
