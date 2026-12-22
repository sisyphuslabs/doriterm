import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { releasePublicKeys } from "@doriface/crypto";
import { releaseSecret, signedFiles } from "@doriface/crypto/testing";
import { selfUpdate, type SelfUpdateOptions, type UpdateChannel } from "./self-update.ts";

const ORIGIN = "https://get.doriterm.com";
const key = releaseSecret(11);
const BINARY = '#!/bin/sh\necho "doriface-host 0.1.17"\n';
const sha = (text: string): string => new Bun.CryptoHasher("sha256").update(text).digest("hex");
const NOW = Date.UTC(2026, 11, 15, 12);
const DAY = 24 * 60 * 60;
const issuedAgo = (days: number): number => Math.floor(NOW / 1000) - days * DAY;

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "self-update-seen-"));
  dirs.push(dir);
  return dir;
};

interface Served {
  readonly version: string;
  readonly channel?: UpdateChannel;
  readonly rollout?: number;
  readonly issued?: number;
}

/** One check against a release origin serving `served` as the channel's signed manifest, with `state` as the state dir. */
function check(state: string, served: Served, options: Partial<SelfUpdateOptions> = {}) {
  const channel = served.channel ?? "stable";
  const build = `${ORIGIN}/host/${channel}/${served.version}/doriface-host-linux-x64`;
  const body = JSON.stringify({
    version: served.version,
    channel,
    rollout: served.rollout ?? 100,
    ...(served.issued === undefined ? {} : { issued: served.issued }),
    targets: { "linux-x64": { url: build, sha256: sha(BINARY), size: BINARY.length } },
  });
  const files: Record<string, string> = {
    [`${ORIGIN}/host/${channel}/manifest.json`]: body,
    ...signedFiles(`${ORIGIN}/host/${channel}/manifest.json`, body, key),
    [build]: BINARY,
  };
  const binary = join(state, "doriface-host");
  writeFileSync(binary, "old binary", { mode: 0o755 });
  const logged: string[] = [];
  const outcome = selfUpdate({
    channel,
    currentVersion: "0.1.16",
    binary,
    updaterId: "00000000-0000-4000-8000-000000000000",
    platform: "linux",
    arch: "x64",
    trustedKeys: releasePublicKeys(key),
    fetcher: async (url) =>
      files[url] === undefined ? new Response("missing", { status: 404 }) : new Response(files[url]),
    stateDir: state,
    now: () => NOW,
    log: (line) => logged.push(line),
    ...options,
  });
  return { outcome, logged };
}

const record = (state: string): unknown => JSON.parse(readFileSync(join(state, "update-seen.json"), "utf8"));

test("after a newer manifest was verified, an older signed one reads as current and the record stays", async () => {
  const state = tempDir();
  const newer = check(state, { version: "0.1.18", rollout: 0, issued: issuedAgo(1) });
  expect(await newer.outcome).toEqual({ kind: "held", version: "0.1.18", rollout: 0 });
  const replayed = check(state, { version: "0.1.17", issued: issuedAgo(30) });
  expect(await replayed.outcome).toEqual({ kind: "current", version: "0.1.16" });
  expect(replayed.logged).toHaveLength(1);
  expect(record(state)).toEqual({ stable: { version: "0.1.18", issued: issuedAgo(1) } });
});

test("the same version signed earlier than one already verified reads as current", async () => {
  const state = tempDir();
  await check(state, { version: "0.1.17", rollout: 0, issued: issuedAgo(1) }).outcome;
  expect(await check(state, { version: "0.1.17", issued: issuedAgo(8) }).outcome).toEqual({
    kind: "current",
    version: "0.1.16",
  });
});

test("a newer manifest updates as before and advances the record; one without issued behaves as today", async () => {
  const state = tempDir();
  await check(state, { version: "0.1.17", rollout: 0 }).outcome;
  expect(record(state)).toEqual({ stable: { version: "0.1.17" } });
  const updated = check(state, { version: "0.1.17", issued: issuedAgo(1) });
  expect(await updated.outcome).toEqual({ kind: "updated", version: "0.1.17" });
  expect(updated.logged).toEqual([]);
  expect(record(state)).toEqual({ stable: { version: "0.1.17", issued: issuedAgo(1) } });
});

test("the record is per channel, so switching channels is never blocked", async () => {
  const state = tempDir();
  await check(state, { version: "0.1.18", rollout: 0 }).outcome;
  const beta = check(state, { version: "0.1.17", channel: "beta" });
  expect(await beta.outcome).toEqual({ kind: "updated", version: "0.1.17" });
  expect(record(state)).toEqual({ stable: { version: "0.1.18" }, beta: { version: "0.1.17" } });
});

test("a missing or unreadable record, or no state dir, is the behaviour without one", async () => {
  const state = tempDir();
  writeFileSync(join(state, "update-seen.json"), "{ not json");
  expect(await check(state, { version: "0.1.17" }).outcome).toEqual({ kind: "updated", version: "0.1.17" });
  const none = tempDir();
  expect(await check(none, { version: "0.1.17" }, { stateDir: undefined }).outcome).toEqual({
    kind: "updated",
    version: "0.1.17",
  });
  expect(existsSync(join(none, "update-seen.json"))).toBe(false);
});

test("a missing manifest, one no trusted key signed, or a malformed one keeps the host's version and its record", async () => {
  const state = tempDir();
  await check(state, { version: "0.1.18", rollout: 0, issued: issuedAgo(1) }).outcome;
  const kept = readFileSync(join(state, "update-seen.json"), "utf8");
  const missing = check(
    state,
    { version: "0.1.17" },
    { fetcher: async () => new Response("missing", { status: 404 }) },
  );
  await expect(missing.outcome).rejects.toThrow("answered HTTP 404");
  const unsigned = check(state, { version: "0.1.19" }, { trustedKeys: releasePublicKeys(releaseSecret(12)) });
  await expect(unsigned.outcome).rejects.toThrow("not one this host trusts");
  const malformed = check(state, { version: "0.1.17", issued: -5 });
  await expect(malformed.outcome).rejects.toThrow("the signed manifest is malformed");
  expect(readFileSync(join(state, "update-seen.json"), "utf8")).toBe(kept);
  expect(readFileSync(join(state, "doriface-host"), "utf8")).toBe("old binary");
});

test("a manifest signed more than 45 days ago is noted in the log once a day, and the outcome is unchanged", async () => {
  const state = tempDir();
  const first = check(state, { version: "0.1.17", rollout: 0, issued: issuedAgo(46) });
  expect(await first.outcome).toEqual({ kind: "held", version: "0.1.17", rollout: 0 });
  expect(first.logged).toHaveLength(1);
  const sameDay = check(state, { version: "0.1.17", rollout: 0, issued: issuedAgo(46) });
  await sameDay.outcome;
  expect(sameDay.logged).toEqual([]);
  const nextDay = check(
    state,
    { version: "0.1.17", rollout: 0, issued: issuedAgo(46) },
    { now: () => NOW + DAY * 1000 },
  );
  await nextDay.outcome;
  expect(nextDay.logged).toHaveLength(1);
  const fresh = check(state, { version: "0.1.17", rollout: 0, issued: issuedAgo(44) });
  await fresh.outcome;
  expect(fresh.logged).toEqual([]);
});
