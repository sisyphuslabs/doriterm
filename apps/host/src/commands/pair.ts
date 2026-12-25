import {
  base64urlEncode,
  DEFAULT_PAIRING_WEB_ORIGIN,
  DEFAULT_RELAY_URL,
  fingerprintOf,
  formatPairingCode,
  PAIRING_TTL_MS,
  pairingWebOrigin,
  relayWebSocketUrl,
} from "@doriface/crypto";
import { parseArgs } from "node:util";
import { renderUnicodeCompact } from "uqr";
import { HostRefused, requestControl } from "../control.ts";
import { typed } from "./mesh-join.ts";
import { pause, waitForHost, waitSeconds } from "./wait-host.ts";
import { DeviceStore } from "../state/devices.ts";
import { defaultStateDir } from "../state/files.ts";
import { anyPaired, PAIRED_ALREADY } from "../state/first-device.ts";
import { loadHostIdentity } from "../state/host-keys.ts";
import { type InviteFile, inviteFileFromWire, inviteFileText, intoInviteFile } from "../invite-file.ts";
import type { LinkForm } from "../control-requests.ts";
import { AUTO_OFFER_TTL_MS, type PendingPairing, PairingStore, pendingFromWire } from "../state/pairing.ts";
import { MeshStore } from "../state/mesh.ts";
import { ACT_MEANS, type Scope, scopesOf } from "../state/scopes.ts";
import { pairingArtifact, type PairingArtifact, phonePairingLink } from "../pair-link.ts";

export const PAIR_USAGE = `usage: doriface-host pair [options]

  --web-origin <url>  the web app that opens the link and the QR code (default: the desktop app's deep link for
                      the link, ${DEFAULT_PAIRING_WEB_ORIGIN} for the QR code)
  --relay <url>       the relay the device dials (default ${DEFAULT_RELAY_URL})
  --state-dir <dir>   the host's state (default $DORIFACE_HOST_STATE_DIR, else $XDG_STATE_HOME/doriface-host)
  --no-qr             print no QR code
  --mcp <scopes>      pair an assistant for MCP only, and say what it may do: read (terminals and state, always
                      included), files (read files), act (type, run commands, write files), mesh (manage the mesh),
                      machines (all of it on the connected machines too); several with commas.
                      ${ACT_MEANS}
  --auto              for a script that sets up a new host: connects the first device without asking, and only while
                      none is paired. The host puts the link in a file only you can read, and prints the file's path
  --wait-host <secs>  wait up to <secs> for the running host (a service still starting) and fail if none answers`;

/**
 * A host that has just started opens the offer before its relay uplink is up, so the code is not yet dialable. Waits
 * (up to the deadline) for the host to record the slot, following this offer by its link secret because a slot
 * collision redraws the code; past the deadline it prints the offer as it stands, with the slot note.
 */
async function waitForSlot(
  stateDir: string,
  offer: PendingPairing,
  deadline: number,
  out: (text: string) => void,
): Promise<PendingPairing> {
  if (offer.slot !== "pending") return offer;
  out("Waiting for the relay to register the pairing code...\n");
  const store = new PairingStore(stateDir);
  const secret = base64urlEncode(offer.linkSecret);
  const poll = async (current: PendingPairing): Promise<PendingPairing> => {
    if (Date.now() >= deadline) return current;
    const stored = store.read();
    if (stored === undefined || base64urlEncode(stored.linkSecret) !== secret) return current;
    if (stored.slot !== "pending") return stored;
    await pause(deadline);
    return poll(stored);
  };
  return poll(offer);
}

const OLDER_HOST = "the running host is older than this command: restart it, then pair again";

/** Opens the pairing of `--auto` in the running host, or in its state dir when none runs yet. */
async function openUnasked(stateDir: string, mcp: readonly Scope[] | undefined, link: LinkForm): Promise<InviteFile> {
  const answer = await requestControl(stateDir, { op: "pair", mcp, auto: true, link });
  if (answer !== undefined) return inviteFileFromWire(answer);
  if (anyPaired(new DeviceStore(stateDir), new MeshStore(stateDir, { log: () => {} }))) throw new Error(PAIRED_ALREADY);
  const pairing = new PairingStore(stateDir);
  const offer = pairing.offer(undefined, false, false, AUTO_OFFER_TTL_MS, undefined, mcp, "auto");
  return intoInviteFile({ identity: loadHostIdentity(stateDir), pairing }, offer, link);
}

/** Asks the running host to open the pairing: it registers the relay slot first. */
async function openOffer(stateDir: string, mcp: readonly Scope[] | undefined): Promise<PendingPairing> {
  const answer = await requestControl(stateDir, { op: "pair", mcp });
  if (answer === undefined)
    throw new Error("doriface-host is not running on this state dir: it asks here before a device connects");
  const offer = pendingFromWire(answer);
  // An older host does not ask here: its link is not shown.
  if (Object(answer).asks !== true) throw new Error(OLDER_HOST);
  // A host started before --mcp existed answers with an ordinary offer: its link is not shown, so nobody pairs on it.
  if (mcp !== undefined && offer.mcp === undefined) throw new Error(OLDER_HOST);
  return offer;
}

const SLOT_NOTES = {
  registered: "",
  unavailable: "  (no relay slot: pair with the link or QR code)",
  pending: "  (not registered with the relay yet: start doriface-host, or pair with the link or QR code)",
} as const;

function opensWith(opens: PairingArtifact["opens"]): string {
  switch (opens) {
    case "web":
      return "Open this link in a browser";
    case "desktop":
      return "Open this link in the Doriterm desktop app";
  }
}

/** Opens a single-use pairing (replacing any pending one) and prints its link, QR code, typed code and fingerprint. */
export async function pairCommand(args: readonly string[], out: (text: string) => void): Promise<void> {
  const { values } = parseArgs({
    args: [...args],
    strict: true,
    allowPositionals: false,
    options: {
      "web-origin": { type: "string" },
      relay: { type: "string", default: DEFAULT_RELAY_URL },
      "state-dir": { type: "string" },
      "no-qr": { type: "boolean", default: false },
      "wait-host": { type: "string" },
      mcp: { type: "string" },
      auto: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) return out(`${PAIR_USAGE}\n`);
  const webOrigin = values["web-origin"];
  if (webOrigin !== undefined) pairingWebOrigin(webOrigin);
  relayWebSocketUrl(values.relay);
  const mcp = values.mcp === undefined ? undefined : scopesOf(values.mcp.split(","));
  if (!values.auto && process.stdin.isTTY !== true)
    throw new Error("pair asks here before a device connects: run it in a terminal");
  const wait = values["wait-host"] === undefined ? undefined : waitSeconds(values["wait-host"]);
  const stateDir = values["state-dir"] ?? defaultStateDir();
  const deadline = wait === undefined ? undefined : Date.now() + wait * 1000;
  if (deadline !== undefined) await waitForHost(stateDir, deadline, out);
  if (values.auto) return out(inviteFileText(await openUnasked(stateDir, mcp, { relay: values.relay, webOrigin })));
  const identity = loadHostIdentity(stateDir);
  const opening = async (): Promise<{ readonly offer: PendingPairing; readonly text: string }> => {
    const opened = await openOffer(stateDir, mcp);
    const offer = deadline === undefined ? opened : await waitForSlot(stateDir, opened, deadline, out);
    const target = {
      hostId: identity.hostId,
      noiseStaticPub: identity.noise.publicKey,
      signPub: identity.sign.publicKey,
      linkSecret: offer.linkSecret,
      relayUrl: values.relay,
      ...(offer.agent ? { agent: true } : {}),
    };
    const artifact = pairingArtifact(target, webOrigin);
    const noQr = values["no-qr"] || mcp !== undefined;
    const ways = noQr ? "or type the code" : "scan the QR code with a phone, or type the code";
    const how =
      mcp === undefined
        ? `${opensWith(artifact.opens)} on the device you want to pair, ${ways}.`
        : `On the assistant's computer, run doriface-host connect --mcp with this link in quotes. It may: ${mcp.join(", ")}.`;
    const lines = [
      `${how} It works once, for ${PAIRING_TTL_MS / 60_000} minutes.`,
      "",
      ...(noQr ? [] : [renderUnicodeCompact(phonePairingLink(target, webOrigin), { ecc: "L", border: 2 }), ""]),
      artifact.url,
      "",
      `code        ${formatPairingCode(offer.code)}${SLOT_NOTES[offer.slot]}`,
      `fingerprint ${fingerprintOf(identity.noise.publicKey)}`,
      `host        ${identity.hostId}`,
      `expires     ${new Date(offer.expiresAt).toISOString()}`,
    ];
    return { offer, text: `${lines.join("\n")}\n` };
  };
  const { offer, text } = await opening();
  out(text);
  await answerDevice(stateDir, offer.expiresAt, out);
}

/** Sends the host what the person types until it matches, is empty, or the host ended the request. */
async function typeDigits(stateDir: string, nonce: string, out: (text: string) => void): Promise<boolean> {
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- one try after another
    const code = await typed("Digits:", out);
    try {
      // oxlint-disable-next-line no-await-in-loop -- as above
      const decided = await requestControl(stateDir, { op: "mesh-approve", nonce, approve: code !== "", code });
      if (Object(decided).decided !== true) throw new Error("the device left or the offer expired before the answer");
      return code !== "";
    } catch (error) {
      if (!(error instanceof HostRefused)) throw error;
      out(`${error.message}\n`);
      if (error.message.includes("the request ended")) return false;
    }
  }
}

/** Waits for the device that uses the offer and asks the person at this terminal whether to connect it. */
async function answerDevice(stateDir: string, expiresAt: number, out: (text: string) => void): Promise<void> {
  out("\nKeep this open: it asks here before a device connects.\n");
  const expired = Promise.withResolvers<never>();
  const timer = setTimeout(
    () => expired.reject(new Error("the offer expired and no device connected")),
    expiresAt - Date.now(),
  );
  try {
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- one device after another, until one asks
      const next = Object(await Promise.race([requestControl(stateDir, { op: "pair-next" }), expired.promise]));
      if (typeof next.outdated === "string") {
        out(`"${next.outdated}" cannot connect yet: update the app on it, then use the same link or code again.\n`);
        continue;
      }
      const { nonce, name, via, mcp } = Object(next.join);
      if (typeof nonce !== "string") throw new Error("the running host sent no device");
      out(
        `\nA device that calls itself "${String(name)}" wants to connect ${via === "lan" ? "from this network" : "over the relay"}.\n` +
          (Array.isArray(mcp)
            ? `It asks for: ${mcp.join(", ")}.${mcp.includes("act") ? ` Note: ${ACT_MEANS}.` : ""}\n`
            : "") +
          "Type the six digits your device shows now. If it shows none, or says the link was used, this request is not from it: press Enter to refuse.\n" +
          "Type them yourself, not an assistant.\n",
      );
      // oxlint-disable-next-line no-await-in-loop -- the answer to the one device that asks
      const connected = await typeDigits(stateDir, nonce, out);
      return out(connected ? "connected\n" : "refused: nothing was connected. Run pair again for a new link.\n");
    }
  } finally {
    clearTimeout(timer);
  }
}
