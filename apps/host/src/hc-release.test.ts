import { afterAll, describe, expect, test } from "bun:test";
import { releasePublicKeys } from "@doriface/crypto";
import { releaseSecret, signedFiles } from "@doriface/crypto/testing";
import {
  compareHcVersions,
  HC_VERSION_FLOOR,
  HcInstallError,
  hcTarget,
  meetsHcFloor,
  parseHcManifest,
} from "./hc-install.ts";
import { signedRelease } from "./hc-release.ts";

const SHA = "a".repeat(64);

describe("the herdr-core build for this computer", () => {
  test("is the release target for each OS and CPU herdr-core ships, and none for any other", () => {
    expect(hcTarget("linux", "x64")).toBe("linux-x86_64");
    expect(hcTarget("linux", "arm64")).toBe("linux-aarch64");
    expect(hcTarget("darwin", "x64")).toBe("macos-x86_64");
    expect(hcTarget("darwin", "arm64")).toBe("macos-aarch64");
    expect(hcTarget("win32", "x64")).toBe("windows-x86_64");
    expect(hcTarget("win32", "arm64")).toBeUndefined();
    expect(hcTarget("linux", "ia32")).toBeUndefined();
    expect(hcTarget("linux", "riscv64")).toBeUndefined();
    expect(hcTarget("freebsd", "x64")).toBeUndefined();
  });
});

describe("the version floor", () => {
  test(`is ${HC_VERSION_FLOOR}: older is refused, the same or newer is taken, numbers compare as numbers`, () => {
    expect(HC_VERSION_FLOOR).toBe("0.1.17");
    expect(meetsHcFloor("0.1.16")).toBe(false);
    expect(meetsHcFloor("0.1.9")).toBe(false);
    expect(meetsHcFloor("0.0.99")).toBe(false);
    expect(meetsHcFloor("0.1.17")).toBe(true);
    expect(meetsHcFloor("0.1.18")).toBe(true);
    expect(meetsHcFloor("0.2.0")).toBe(true);
    expect(meetsHcFloor("1.0.0")).toBe(true);
    expect(compareHcVersions("hc 0.1.18", "0.1.17")).toBeGreaterThan(0);
    expect(compareHcVersions("0.1.17-rc.1", "0.1.17")).toBe(0);
  });
});

const manifest = (targets: object): string => JSON.stringify({ version: "0.1.18", generation: 1, targets });

/** Why the manifest was refused. */
const refused = (text: string): string => {
  try {
    parseHcManifest(text, "linux-x86_64");
  } catch (error) {
    if (error instanceof HcInstallError && error.phase === "manifest") return error.message;
  }
  throw new Error("not refused");
};

describe("the release manifest", () => {
  test("names the version, URL and sha256 of the build for a target", () => {
    const text = manifest({ "linux-x86_64": { url: "https://r.example/hc.tar.gz", sha256: SHA.toUpperCase() } });
    expect(parseHcManifest(text, "linux-x86_64")).toEqual({
      version: "0.1.18",
      url: "https://r.example/hc.tar.gz",
      sha256: SHA,
    });
  });

  test("without the target, a sha256, a URL or JSON at all is refused with why", () => {
    expect(refused(manifest({ "macos-aarch64": { url: "https://r.example/a", sha256: SHA } }))).toBe(
      "herdr-core 0.1.18 has no build for linux-x86_64",
    );
    expect(refused(manifest({ "linux-x86_64": { url: "https://r.example/a", sha256: "abc" } }))).toContain("no build");
    expect(refused(manifest({ "linux-x86_64": { url: "not a url", sha256: SHA } }))).toContain("not one");
    expect(refused(JSON.stringify({ targets: {} }))).toBe("the release manifest names no version");
    expect(refused("<html>")).toBe("the release manifest is not JSON");
  });
});

const signed = (version: string): string =>
  JSON.stringify({ version, targets: { "linux-x86_64": { url: `https://r.example/${version}.tar.gz`, sha256: SHA } } });

describe("a pinned version", () => {
  const key = releaseSecret(5);
  // A release server holding the genuine, signed manifest of 0.1.18 under its own path and under 0.1.20's too.
  const files = new Map<string, string>();
  const serve = (served: Record<string, string>): void => {
    for (const [path, body] of Object.entries(served)) files.set(path, body);
  };
  for (const path of ["/core/0.1.18", "/core/0.1.20"]) {
    files.set(`${path}/manifest.json`, signed("0.1.18"));
    serve(signedFiles(`${path}/manifest.json`, signed("0.1.18"), key));
  }
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request) => {
      const body = files.get(new URL(request.url).pathname);
      return body === undefined ? new Response("not found", { status: 404 }) : new Response(body);
    },
  });
  afterAll(() => server.stop(true));
  const query = (pinned: string) =>
    signedRelease({
      releases: `http://127.0.0.1:${String(server.port)}`,
      pinned,
      target: "linux-x86_64",
      trustedKeys: releasePublicKeys(key),
      phase: () => undefined,
    });
  /** Where the install of `pinned` stopped, or "installed". */
  const stoppedAt = (pinned: string) =>
    query(pinned).then(
      () => "installed",
      (error: unknown) => (error instanceof HcInstallError ? error.phase : String(error)),
    );

  test("installs only when the signed manifest states that version, so another release's cannot stand in for it", async () => {
    await expect(query("0.1.20")).rejects.toThrow("the signed release differs from the version requested");
    expect(await query("0.1.18")).toMatchObject({ version: "0.1.18", url: "https://r.example/0.1.18.tar.gz" });
  });

  test("a pinned version with no manifest, no signature, or one no trusted key made installs nothing", async () => {
    files.set("/core/0.1.21/manifest.json", signed("0.1.21"));
    files.set("/core/0.1.22/manifest.json", signed("0.1.22"));
    serve(signedFiles("/core/0.1.22/manifest.json", signed("0.1.22"), releaseSecret(0)));
    // A mirror from before ML-DSA: its Ed25519 signature alone is not enough (#3404).
    files.set("/core/0.1.23/manifest.json", signed("0.1.23"));
    serve(signedFiles("/core/0.1.23/manifest.json", signed("0.1.23"), key));
    files.delete("/core/0.1.23/manifest.json.mldsa65.sig");
    expect([
      await stoppedAt("0.1.19"),
      await stoppedAt("0.1.21"),
      await stoppedAt("0.1.22"),
      await stoppedAt("0.1.23"),
    ]).toEqual(["manifest", "signature", "signature", "signature"]);
  });
});
