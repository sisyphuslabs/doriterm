import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { link, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  grantBody,
  parseMintInput,
  type CapabilityTokenMintResult,
} from "../../src/bunshin/capability-token-mint.ts";
import { canonicalBody, serializeCapabilityToken } from "../../src/bunshin/capability-token.ts";
import { isRaw, parseJson } from "../../src/json.ts";
import { ownedPaths } from "../owned-paths.ts";
import { SEED_BYTES, signerFromSeed, type Signer } from "./signing-key.ts";

export const ISSUER = "herdr-bunshin";
export const ISSUER_FILE = "issuer.json";
const FILE_VERSION = 1;

export type Issuer = {
  readonly publicKey: string;
  readonly keyId: string;
  /** A machine's endpoint is its own account: whoever can reach it is its owner. */
  readonly accountId: string;
  readonly mint: (input: unknown, now: number) => Promise<CapabilityTokenMintResult>;
};

export type IssuerOptions = {
  readonly state: string;
  readonly machineId: string;
  readonly nonce?: () => string;
  /** Runs after the new key is written under its temp name and before it is published. */
  readonly beforePublish?: () => Promise<void>;
};

const seedOf = (content: string, path: string): Uint8Array => {
  const parsed = parseJson(content);
  const seed = isRaw(parsed) && parsed["ver"] === FILE_VERSION ? parsed["seed"] : undefined;
  const bytes = typeof seed === "string" ? Buffer.from(seed, "base64") : undefined;
  if (bytes?.byteLength !== SEED_BYTES || bytes.toString("base64") !== seed) {
    throw new Error(`${path} does not hold an issuer key`);
  }
  return bytes;
};

const missing = (error: unknown): boolean =>
  error instanceof Error && "code" in error && error.code === "ENOENT";

const taken = (error: unknown): boolean =>
  error instanceof Error && "code" in error && error.code === "EEXIST";

const readKey = async (path: string): Promise<Uint8Array | undefined> => {
  try {
    return seedOf(await readFile(path, "utf8"), path);
  } catch (error) {
    if (missing(error)) return undefined;
    throw error;
  }
};

// A link never replaces its target, unlike a rename: a creator that loses the race keeps nothing of
// its own and reads the winner's key, so two workers never mint under two keys for one folder.
const createKey = async (options: IssuerOptions, path: string): Promise<void> => {
  const owned = ownedPaths(options.state);
  mkdirSync(owned.endpoint, { recursive: true, mode: 0o700 });
  const temp = owned.own(join(owned.endpoint, `.${ISSUER_FILE}.${randomUUID()}.tmp`));
  const seed = crypto.getRandomValues(new Uint8Array(SEED_BYTES));
  const content = JSON.stringify({ ver: FILE_VERSION, seed: Buffer.from(seed).toString("base64") });
  try {
    await writeFile(temp, `${content}\n`, { mode: 0o600, flag: "wx" });
    await options.beforePublish?.();
    await link(temp, owned.own(path)).catch((error: unknown) => {
      if (!taken(error)) throw error;
    });
  } finally {
    owned.remove(temp);
  }
};

const machineSigner = async (options: IssuerOptions): Promise<Signer> => {
  const owned = ownedPaths(options.state);
  const path = owned.own(join(owned.endpoint, ISSUER_FILE));
  const known = await readKey(path);
  if (known !== undefined) return signerFromSeed(known);
  await createKey(options, path);
  const created = await readKey(path);
  if (created === undefined) throw new Error(`${path} vanished after it was created`);
  return signerFromSeed(created);
};

/** The machine's signing key, created on first use as `<state>/endpoint/issuer.json` (0600). */
export const openIssuer = async (options: IssuerOptions): Promise<Issuer> => {
  const signer = await machineSigner(options);
  const nonce = options.nonce ?? randomUUID;
  return {
    publicKey: signer.publicKey,
    keyId: signer.keyId,
    accountId: signer.keyId,
    mint: async (input, now) => {
      const body = grantBody(parseMintInput(input), {
        issuer: ISSUER,
        accountId: signer.keyId,
        machineId: options.machineId,
        now,
        nonce: nonce(),
      });
      const sig = await signer.sign(canonicalBody(body));
      return { token: serializeCapabilityToken({ ...body, sig }), expiry: body.expiry };
    },
  };
};
