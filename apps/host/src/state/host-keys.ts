import {
  base64urlDecode,
  base64urlEncode,
  generateHostIdentity,
  type HostIdentity,
  hostIdentityFromSecrets,
} from "@doriface/crypto";
import { join } from "node:path";
import { refuseIfShared } from "./private-state-refused.ts";
import { APP_FILE, DEVICES_FILE } from "./devices.ts";
import { createPrivateJson, ensureStateDir, HOST_KEYS_FILE, isRecord, readJson, stringField } from "./files.ts";

const FILE = HOST_KEYS_FILE;

/**
 * Loads the host's Ed25519 signing key and X25519 Noise key, generating and saving them (0600) on first use. A file
 * that group or others can read is refused rather than tightened: its keys may already have been copied, and only the
 * operator can decide whether to keep them.
 */
export function loadHostIdentity(stateDir: string): HostIdentity {
  const path = join(ensureStateDir(stateDir), FILE);
  const existing = readJson(path);
  if (existing !== undefined) {
    refuseIfShared(path, "delete it for new host keys (every device then pairs again)");
    return parse(existing);
  }
  // First, so that a host with keys and no list of devices, or no note about the app, is one whose file went missing.
  createPrivateJson(join(stateDir, APP_FILE), { version: 1, used: false });
  createPrivateJson(join(stateDir, DEVICES_FILE), { version: 1, devices: [] });
  const identity = generateHostIdentity();
  const created = createPrivateJson(path, {
    version: 1,
    signSecret: base64urlEncode(identity.sign.secretKey),
    noiseSecret: base64urlEncode(identity.noise.secretKey),
  });
  return created ? identity : parse(readJson(path));
}

function parse(value: unknown): HostIdentity {
  if (!isRecord(value) || value["version"] !== 1) throw new Error(`${FILE}: unsupported format`);
  return hostIdentityFromSecrets(
    base64urlDecode(stringField(value, "signSecret", FILE)),
    base64urlDecode(stringField(value, "noiseSecret", FILE)),
  );
}
