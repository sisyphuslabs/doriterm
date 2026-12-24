import { open, realpath, rm, stat, type FileHandle } from "node:fs/promises";
import { join } from "node:path";
import { DoritermError } from "./errors.ts";
import type { Control } from "./host.ts";
import { count, parseJson, rawOf, text } from "./json.ts";
import { fingerprintOf, hostIdOf, publicKey, relayWebSocketUrl } from "./pairing.ts";
import { redactError, redactor } from "./redact.ts";

export type Offer = {
  readonly link: string;
  readonly fingerprint: string;
  readonly expires: string;
  readonly scope?: string;
};
export type Invite = Omit<Offer, "link"> & { readonly file: string };
/** A secret that can be pasted once as a complete `doriterm join …` command. */
export type OneLineInvite = Offer & {
  readonly token: string;
  readonly command: string;
  readonly expiresAt: number;
};
export type Joined = { readonly meshId: string; readonly hostId: string };

const JOIN_TIMEOUT_MS = 120_000;
const KEY_CHARS = 43;

const keyPair = async (stateDir: string) => {
  const path = join(stateDir, "host-keys.json");
  const file = Bun.file(path);
  if (!(await file.exists()))
    throw new DoritermError(
      "no_host_keys",
      `${path} does not exist`,
      "install or start doriface-host on this state dir first",
    );
  const keys = rawOf(parseJson(await file.text()));
  const [noiseSecret, signSecret] = [text(keys, "noiseSecret"), text(keys, "signSecret")];
  if (noiseSecret === undefined || signSecret === undefined)
    throw new DoritermError(
      "no_host_keys",
      `${path} holds no noiseSecret and signSecret`,
      "start the Doriterm host once so it writes its keys (dt.host.status())",
    );
  try {
    const [noise, sign] = await Promise.all([
      publicKey("X25519", noiseSecret),
      publicKey("Ed25519", signSecret),
    ]);
    return { noise, sign };
  } catch (error) {
    throw new DoritermError(
      "host_state_corrupt",
      `${path} holds a key that cannot be read: ${String(error)}`,
      "restore that file from the host's backup, or report it",
    );
  }
};

const encoded = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64url");

export const openOffer = async (
  control: Control,
  stateDir: string,
  relay: string,
  options: { readonly ttlMs?: number; readonly scope?: string } = {},
) => {
  const { noise, sign } = await keyPair(stateDir);
  const pending = rawOf(
    await control({
      op: "mesh-pair",
      auto: true,
      ...(options.ttlMs === undefined ? {} : { ttlMs: options.ttlMs }),
      ...(options.scope === undefined ? {} : { scope: options.scope }),
    }),
  );
  const linkSecret = text(pending, "linkSecret");
  const expiresAt = count(pending, "expiresAt");
  if (linkSecret?.length !== KEY_CHARS || expiresAt === undefined)
    throw new DoritermError(
      "bad_reply",
      "mesh-pair answered without a linkSecret and expiresAt",
      "check that the Doriterm host and this skill are both current, then report it",
    );
  const fragment = new URLSearchParams({
    h: hostIdOf(sign),
    k: encoded(noise),
    s: encoded(sign),
    p: linkSecret,
    r: relayWebSocketUrl(relay),
    m: "1",
  });
  return {
    link: `doriface://pair#${fragment.toString()}`,
    fingerprint: fingerprintOf(noise),
    expires: new Date(expiresAt).toISOString(),
    ...(typeof pending["scope"] === "string" ? { scope: pending["scope"] } : {}),
  } satisfies Offer;
};

// The folder must exist already: an invite path is chosen on purpose, and a folder made here
// would be left behind, readable by others, when the offer fails.
const createPrivate = async (file: string): Promise<FileHandle> => {
  try {
    return await open(file, "wx", 0o600);
  } catch (error) {
    const exists = error instanceof Error && "code" in error && error.code === "EEXIST";
    throw new DoritermError(
      "usage",
      exists
        ? `${file} already exists (a file or a link): an invite is written only to a new path`
        : `cannot create the invite file ${file}: ${String(error)}`,
      exists ? "pass a path that does not exist yet" : "pass a path in a folder you can write",
    );
  }
};

/** Writes a fresh link to a new 0600 file; the offer is opened only once the file exists. */
export const writeInvite = async (offer: () => Promise<Offer>, file: string): Promise<Invite> => {
  const handle = await createPrivate(file);
  let opened: Offer | undefined;
  try {
    opened = await offer();
    await handle.writeFile(`${opened.link}\n`);
    await handle.close();
  } catch (error) {
    await handle.close().catch(() => undefined);
    await rm(file, { force: true });
    if (opened === undefined) throw error;
    throw new DoritermError(
      "usage",
      `writing the invite to ${file} failed: ${String(error)}`,
      `the auto-admit offer stays open until ${opened.expires}: the host has no request that withdraws it`,
    );
  }
  return { fingerprint: opened.fingerprint, expires: opened.expires, file };
};

const shellQuote = (value: string): string => `'${value.replaceAll("'", "'\\''")}'`;

/** Turns the existing single-use mesh offer into the agent-native one-line form. */
export const oneLineInvite = async (offer: () => Promise<Offer>): Promise<OneLineInvite> => {
  const opened = await offer();
  const expiresAt = Date.parse(opened.expires);
  if (!Number.isSafeInteger(expiresAt))
    throw new DoritermError("bad_reply", "mesh-pair returned an invalid expiry", "retry");
  return {
    ...opened,
    token: opened.link,
    command: `doriterm join ${shellQuote(opened.link)}`,
    expiresAt,
  };
};

// What the host accepts to join: a mesh link, or a pairing code as the product normalises one
// (packages/crypto/src/pairing.ts normalizePairingCode: Crockford base32, separators dropped,
// O read as 0, I and L as 1). A link is unmistakable; eight such characters are also an ordinary
// word, so a code counts only when the file holds nothing else.
const PAIRING_CODE = /^[0-9A-HJKMNP-TV-Z]{8}$/;
const isCode = (line: string): boolean =>
  line.length <= 32 &&
  PAIRING_CODE.test(
    line.toUpperCase().replaceAll(/[\s-]/g, "").replaceAll("O", "0").replaceAll(/[IL]/g, "1"),
  );
const joinTargetIn = (content: string): string | undefined => {
  const lines = content
    .split("\n")
    .map((line) => line.trim().replace(/^(["'])(.*)\1$/, "$2"))
    .filter((line) => line !== "");
  const [first = ""] = lines;
  if (first.startsWith("doriface://")) return first;
  return lines.length === 1 && isCode(first) ? first : undefined;
};

const INVITE_MAX_BYTES = 64 * 1024;

// The invite is read where it really is; a path that is not an invite is refused and left alone.
const readInvite = async (
  file: string,
): Promise<{ readonly real: string; readonly target: string }> => {
  const unusable = (why: string): DoritermError =>
    new DoritermError(
      "usage",
      `${file} ${why}; it was left as it is`,
      "pass the invite file another host wrote with mesh.invite(file)",
    );
  const real = await realpath(file).catch((error: unknown) => {
    throw unusable(`cannot be read (${String(error)})`);
  });
  const info = await stat(real);
  if (!info.isFile()) throw unusable("is not a regular file");
  if (info.size > INVITE_MAX_BYTES) throw unusable("is too large to be an invite");
  const target = joinTargetIn(await Bun.file(real).text());
  if (target === undefined) throw unusable("holds no mesh link, nor a pairing code alone");
  return { real, target };
};

/** Joins with the link in `file`, a single-use secret: removed afterwards whatever happens. */
export const joinFromFile = async (control: Control, file: string): Promise<Joined> => {
  const { real, target } = await readInvite(file);
  try {
    const joined = rawOf(
      await control(
        {
          op: "mesh-join",
          target,
          fingerprint: undefined,
          name: undefined,
          relay: undefined,
          yes: true,
        },
        JOIN_TIMEOUT_MS,
      ),
    );
    return { meshId: text(joined, "meshId") ?? "", hostId: text(joined, "hostId") ?? "" };
  } catch (error) {
    throw redactError(error, redactor(target));
  } finally {
    // Best effort: the join's own outcome is what the caller needs; a spent link is useless. A
    // link to the invite goes too, so the secret is left nowhere.
    await Promise.all([rm(real, { force: true }), rm(file, { force: true })]).catch(
      () => undefined,
    );
  }
};

/** Whether join got an invite, whole or damaged, and not the path of one: a path is named in errors. */
export const holdsLink = (given: string): boolean => /:\/\/|[#&]p=/.test(given);

const LINK = /[a-z]+:\/\/[^\s'"#]*#[^\s'"]+/;

/**
 * Joins with an invite as it was pasted: the link (the app's or a web one), quoted or not, or the
 * whole `doriterm join …` command. Unlike the file form, it never leaves a secret on disk.
 */
export const joinFromToken = async (control: Control, pasted: string): Promise<Joined> => {
  const target = pasted.length > INVITE_MAX_BYTES ? undefined : LINK.exec(pasted)?.[0];
  if (target === undefined) {
    throw new DoritermError(
      "usage",
      "the pasted invite holds no complete link",
      "paste the complete one-line invite",
    );
  }
  try {
    const joined = rawOf(
      await control(
        {
          op: "mesh-join",
          target,
          fingerprint: undefined,
          name: undefined,
          relay: undefined,
          yes: true,
        },
        JOIN_TIMEOUT_MS,
      ),
    );
    return { meshId: text(joined, "meshId") ?? "", hostId: text(joined, "hostId") ?? "" };
  } catch (error) {
    throw redactError(error, redactor(target));
  }
};
