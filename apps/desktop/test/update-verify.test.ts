import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { releasePublicKeys, signRelease } from "@doriface/crypto";
import { releaseSecret, signatureFiles, signedFiles, withForeignMldsa } from "@doriface/crypto/testing";
import { verifyDownloadedUpdate } from "../src/main/update-verify.ts";

const SECRET = releaseSecret(3);
const TRUSTED = releasePublicKeys(SECRET);
const ORIGIN = "https://get.doriterm.com";
const NAME = "Doriterm-0.1.17-x86_64.AppImage";
const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const sha256 = (text: string): string => new Bun.CryptoHasher("sha256").update(text).digest("hex");

/** A downloaded file, and a release origin serving `files` under /v/0.1.17/ and answering 404 for anything else. */
function release(files: Record<string, string>, body = "the build") {
  const dir = mkdtempSync(join(tmpdir(), "dd-update-verify-"));
  dirs.push(dir);
  const file = join(dir, NAME);
  writeFileSync(file, body);
  const asked: string[] = [];
  const fetcher = async (url: string) => {
    asked.push(url);
    const name = url.slice(`${ORIGIN}/v/0.1.17/`.length);
    const served = url.startsWith(`${ORIGIN}/v/0.1.17/`) ? files[name] : undefined;
    return served === undefined ? new Response("not found", { status: 404 }) : new Response(served);
  };
  const verify = () =>
    verifyDownloadedUpdate({ origin: ORIGIN, update: { version: "0.1.17", file }, fetcher, trustedKeys: TRUSTED });
  return { file, asked, verify };
}

const signed = (sums: string) => ({
  "SHA256SUMS.txt": sums,
  ...signedFiles("SHA256SUMS.txt", sums, SECRET),
});

test("a download listed under its name in a validly signed SHA256SUMS.txt passes and stays on disk", async () => {
  const r = release(signed(`${sha256("other")}  Doriterm-0.1.17-arm64.AppImage\n${sha256("the build")}  ${NAME}\n`));
  await r.verify();
  expect(existsSync(r.file)).toBe(true);
  expect(r.asked.toSorted()).toEqual([
    `${ORIGIN}/v/0.1.17/SHA256SUMS.txt`,
    `${ORIGIN}/v/0.1.17/SHA256SUMS.txt.mldsa65.sig`,
    `${ORIGIN}/v/0.1.17/SHA256SUMS.txt.sig`,
  ]);
});

test("a download whose sha256 is not the one the signed list gives fails and is removed", async () => {
  const r = release(signed(`${sha256("the reviewed build")}  ${NAME}\n`));
  await expect(r.verify()).rejects.toThrow(`sha256 checksum mismatch for ${NAME}`);
  expect(existsSync(r.file)).toBe(false);
});

test("a list that names the file but whose signature does not verify fails and removes it", async () => {
  const sums = `${sha256("the build")}  ${NAME}\n`;
  const r = release({
    "SHA256SUMS.txt": sums,
    ...signedFiles("SHA256SUMS.txt", sums, releaseSecret(0)),
  });
  await expect(r.verify()).rejects.toThrow("SHA256SUMS.txt for 0.1.17 is not signed by a Doriterm release key");
  expect(existsSync(r.file)).toBe(false);
});

test("a valid Ed25519 signature beside a bad or missing ML-DSA-65 one fails and removes the file (#3404)", async () => {
  const sums = `${sha256("the build")}  ${NAME}\n`;
  const signature = signRelease(Buffer.from(sums), SECRET);
  const bad = release({
    "SHA256SUMS.txt": sums,
    ...signatureFiles("SHA256SUMS.txt", withForeignMldsa(sums, signature)),
  });
  await expect(bad.verify()).rejects.toThrow("is not signed by a Doriterm release key");
  expect(existsSync(bad.file)).toBe(false);
  const missing = release({ "SHA256SUMS.txt": sums, "SHA256SUMS.txt.sig": signature.ed25519 });
  await expect(missing.verify()).rejects.toThrow("SHA256SUMS.txt.mldsa65.sig answered HTTP 404");
  expect(existsSync(missing.file)).toBe(false);
});

test("a fetch that throws fails the check and removes the file", async () => {
  const r = release({});
  const offline = verifyDownloadedUpdate({
    origin: ORIGIN,
    update: { version: "0.1.17", file: r.file },
    fetcher: async () => {
      throw new Error("net::ERR_INTERNET_DISCONNECTED");
    },
    trustedKeys: TRUSTED,
  });
  await expect(offline).rejects.toThrow("net::ERR_INTERNET_DISCONNECTED");
  expect(existsSync(r.file)).toBe(false);
});

test("a missing list, or one that does not name the file, fails and removes it", async () => {
  const missing = release({});
  await expect(missing.verify()).rejects.toThrow("answered HTTP 404");
  expect(existsSync(missing.file)).toBe(false);
  const unlisted = release(signed(`${sha256("the build")}  Doriterm-0.1.17-arm64.AppImage\n`));
  await expect(unlisted.verify()).rejects.toThrow(`SHA256SUMS.txt for 0.1.17 does not list ${NAME}`);
});
