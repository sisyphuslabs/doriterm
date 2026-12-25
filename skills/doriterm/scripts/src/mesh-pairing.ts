import { realpath, rm, stat } from "node:fs/promises";
import { DoritermError } from "./errors.ts";
import type { Control } from "./host.ts";
import { count, rawOf, text } from "./json.ts";
import { textOfFile } from "./local-file.ts";
import { relayWebSocketUrl } from "./pairing.ts";
import { redactError, redactor } from "./redact.ts";

export type Offer = {
  readonly link: string;
  readonly fingerprint: string;
  readonly expires: string;
  readonly scope?: string;
};
export type Invite = Omit<Offer, "link"> & { readonly file: string };
export type Joined = { readonly meshId: string; readonly hostId: string };

const JOIN_TIMEOUT_MS = 120_000;

/** Asks the host for an invite: it writes the link to a 0600 file it makes, and deletes the file with the offer. */
export const openInvite = async (
  control: Control,
  relay: string,
  options: { readonly ttlMs?: number; readonly scope?: string } = {},
): Promise<Invite> => {
  const reply = rawOf(
    await control({
      op: "mesh-pair",
      auto: true,
      ...(options.ttlMs === undefined ? {} : { ttlMs: options.ttlMs }),
      ...(options.scope === undefined ? {} : { scope: options.scope }),
      link: { relay: relayWebSocketUrl(relay) },
    }),
  );
  const [file, fingerprint] = [text(reply, "file"), text(reply, "fingerprint")];
  const expiresAt = count(reply, "expiresAt");
  if (file === undefined || fingerprint === undefined || expiresAt === undefined)
    throw new DoritermError(
      "bad_reply",
      "mesh-pair answered without the invite's file, fingerprint and expiresAt",
      "check that the Doriterm host and this skill are both current, then report it",
    );
  return {
    file,
    fingerprint,
    expires: new Date(expiresAt).toISOString(),
    ...(typeof reply["scope"] === "string" ? { scope: reply["scope"] } : {}),
  };
};

/** The link of an invite, for a caller that hands it on inside this process. */
export const offerOf = async ({ file, ...said }: Invite): Promise<Offer> => {
  const link = joinTargetIn((await textOfFile(file)) ?? "");
  if (link === undefined)
    throw new DoritermError("bad_reply", `${file} holds no link`, "open a new invite");
  return { ...said, link };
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
      "pass the invite file another host wrote with mesh.invite()",
    );
  const real = await realpath(file).catch((error: unknown) => {
    throw unusable(`cannot be read (${String(error)})`);
  });
  const info = await stat(real);
  if (!info.isFile()) throw unusable("is not a regular file");
  if (info.size > INVITE_MAX_BYTES) throw unusable("is too large to be an invite");
  const held = await Bun.file(real)
    .text()
    .catch((error: unknown) => {
      throw unusable(`cannot be read (${String(error)})`);
    });
  const target = joinTargetIn(held);
  if (target === undefined) throw unusable("holds no mesh link, nor a pairing code alone");
  return { real, target };
};

/** The link is a single-use secret, so no error repeats it. */
const joinWith = async (control: Control, target: string): Promise<Joined> => {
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

/** Joins with the link in `file`, a single-use secret: removed afterwards whatever happens. */
export const joinFromFile = async (control: Control, file: string): Promise<Joined> => {
  const { real, target } = await readInvite(file);
  try {
    return await joinWith(control, target);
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
  return joinWith(control, target);
};
