import {
  DEFAULT_RELAY_URL,
  fingerprintOf,
  formatPairingCode,
  pairingWebOrigin,
  relayWebSocketUrl,
} from "@doriface/crypto";
import { parseArgs } from "node:util";
import { renderUnicodeCompact } from "uqr";
import { parseTarget } from "../connect/target.ts";
import { controlIsLive, requestControl } from "../control.ts";
import { noHostReason } from "../host-unreached.ts";
import { readHcCore } from "../mesh/hc-core.ts";
import { alreadyJoined, joinMesh, meshLeaveCommand } from "../mesh/join-dial.ts";
import { linkInFile } from "../mesh/link-file.ts";
import { openReadOnlyRelayPasses } from "../relay/relay-passes.ts";
import { resolveRelayTraffic } from "../relay/traffic.ts";
import { defaultStateDir, isRecord } from "../state/files.ts";
import { loadHostIdentity } from "../state/host-keys.ts";
import { pendingFromWire, type PendingPairing } from "../state/pairing.ts";
import { waitForHost, waitSeconds } from "./wait-host.ts";
import { pairingArtifact } from "../pair-link.ts";
import { typed, typeDigits, typeWhat } from "./digits.ts";
import { inviteFileFromWire, inviteFileText } from "../invite-file.ts";

export const MESH_JOIN_USAGE = `usage: doriface-host mesh pair [--auto] [--no-qr] [--web-origin <url>] [--relay <url>]
       doriface-host mesh join <mesh link | code> [--fingerprint <fp>] [--name <mesh name>] [--yes] [--wait-host <secs>]
       doriface-host mesh join --from-file <file> [options as above]

  mesh pair opens a single-use offer (10 minutes) for another machine to join this host's mesh. The running host
  serves the join and asks here before it admits the machine (--auto admits without asking, for
  scripts: the host puts the link in a file only you can read, and this prints the file's path).
  mesh join shows six digits that are typed on the inviting machine. --yes trusts a one-line machine invite; it never
  answers a question in a terminal, and without one it shows the digits and waits. --fingerprint adds a pin from another channel on every kind of invite.

  --state-dir <dir>  the host's state (default $DORIFACE_HOST_STATE_DIR, else $XDG_STATE_HOME/doriface-host)
  --web-origin <url> print <url>/pair#… instead of doriface://pair#… (both are mesh join arguments)
  --hc <path>        mesh join without a running host: the herdr-core binary (default hc)
  --session <name>   mesh join without a running host: the hc session this host serves
  --wait-host <secs> mesh join: wait up to <secs> for the running host (a service still starting), and fail if none answers
  --from-file <file> mesh join: read the link or code from the first non-blank line of <file>, so it is never on the
                     command line where other local users can read it`;

/** What `mesh join` says when the join withdrew this host's own open mesh invite (#2117). */
export const OFFER_WITHDRAWN_NOTICE =
  "withdrew this host's own open mesh invite: a host cannot invite into its mesh while it joins another\n";

/** The link or code to join: the argument, or the first non-blank line of `--from-file`, never both (#821, #1200). */
export function joinTargetOf(positional: string | undefined, fromFile: string | undefined): string {
  if (positional !== undefined && fromFile !== undefined) {
    throw new Error("mesh join takes a link or code, or --from-file, not both");
  }
  if (fromFile === undefined) {
    if (positional === undefined) throw new Error("mesh join needs a mesh pairing link or code");
    return positional;
  }
  const given = linkInFile(fromFile);
  if (given === "") throw new Error(`${fromFile} holds no mesh pairing link or code`);
  return given;
}

const noHost = (stateDir: string): Error =>
  new Error(`doriface-host is not running on this state dir (${noHostReason(stateDir)}): it serves the join`);

const ask = async (question: string, out: (text: string) => void): Promise<boolean> =>
  /^y(es)?$/i.test(await typed(`${question} [y/N]`, out));

async function pair(args: readonly string[], out: (text: string) => void): Promise<void> {
  const { values } = parseArgs({
    args: [...args],
    strict: true,
    options: {
      auto: { type: "boolean", default: false },
      "no-qr": { type: "boolean", default: false },
      "web-origin": { type: "string" },
      relay: { type: "string", default: DEFAULT_RELAY_URL },
      "state-dir": { type: "string" },
    },
  });
  const webOrigin = values["web-origin"];
  if (webOrigin !== undefined) pairingWebOrigin(webOrigin);
  relayWebSocketUrl(values.relay);
  const stateDir = values["state-dir"] ?? defaultStateDir();
  if (values.auto) {
    const link = { relay: values.relay, webOrigin };
    const answer = await requestControl(stateDir, { op: "mesh-pair", auto: true, link });
    if (answer === undefined) throw noHost(stateDir);
    return out(inviteFileText(inviteFileFromWire(answer)));
  }
  const identity = loadHostIdentity(stateDir);
  const opening = async (): Promise<{
    readonly offer: PendingPairing;
    readonly link: string;
    readonly text: string;
  }> => {
    const answer = await requestControl(stateDir, { op: "mesh-pair", auto: false });
    if (answer === undefined) throw noHost(stateDir);
    const offer = pendingFromWire(answer);
    const artifact = pairingArtifact(
      {
        hostId: identity.hostId,
        noiseStaticPub: identity.noise.publicKey,
        signPub: identity.sign.publicKey,
        linkSecret: offer.linkSecret,
        relayUrl: values.relay,
        mesh: true,
      },
      webOrigin,
    );
    const text = [
      "On the machine that joins, run: doriface-host mesh join '<this link>' (or the code with --fingerprint).",
      "This link is a mesh join argument, not a page to open; it will reach every machine in the mesh, and so will every device paired to it.",
      "",
      ...(values["no-qr"] ? [] : [renderUnicodeCompact(artifact.url, { ecc: "L", border: 2 }), ""]),
      artifact.url,
      "",
      `code        ${formatPairingCode(offer.code)}`,
      `fingerprint ${fingerprintOf(identity.noise.publicKey)}`,
      `host        ${identity.hostId}`,
      `expires     ${new Date(offer.expiresAt).toISOString()}`,
      "",
    ].join("\n");
    return { offer, link: artifact.url, text };
  };
  const { offer, text } = await opening();
  out(text);
  const expired = Promise.withResolvers<never>();
  const timer = setTimeout(
    () => expired.reject(new Error("the offer expired with no join")),
    offer.expiresAt - Date.now(),
  );
  const pending = await Promise.race([requestControl(stateDir, { op: "mesh-pending" }), expired.promise]).finally(() =>
    clearTimeout(timer),
  );
  if (!isRecord(pending) || typeof pending["nonce"] !== "string") throw new Error("the running host sent no join");
  const { nonce, name, kind } = pending;
  const what = kind === "client" ? "browser" : "machine";
  out(
    `\nA ${what} that calls itself "${String(name)}" wants to join your mesh.\n` +
      "Learn its digits by a call or in person, not in the chat that carried the link.\n" +
      typeWhat(`that ${what} shows`),
  );
  const approved = await typeDigits(stateDir, nonce, out);
  out(approved ? `approved; now confirm on that ${what}\n` : "refused: nothing joined\n");
}

async function join(args: readonly string[], out: (text: string) => void, log: (line: string) => void): Promise<void> {
  const { values, positionals } = parseArgs({
    args: [...args],
    strict: true,
    allowPositionals: true,
    options: {
      fingerprint: { type: "string" },
      name: { type: "string" },
      yes: { type: "boolean", default: false },
      relay: { type: "string" },
      "relay-traffic": { type: "string" },
      hc: { type: "string", default: "hc" },
      session: { type: "string" },
      "state-dir": { type: "string" },
      "wait-host": { type: "string" },
      "from-file": { type: "string" },
    },
  });
  const given = joinTargetOf(positionals[0], values["from-file"]);
  const wait = values["wait-host"] === undefined ? undefined : waitSeconds(values["wait-host"]);
  const target = parseTarget(given);
  const stateDir = values["state-dir"] ?? defaultStateDir();
  if (wait !== undefined) await waitForHost(stateDir, Date.now() + wait * 1000, out);
  const yes = values.yes;
  const canAsk = process.stdin.isTTY === true;
  // With nobody to answer here, the invite's own key is what this machine goes by: it shows the digits and waits.
  const shows = !canAsk && yes && target.kind === "link";
  const inviter = target.kind === "link" ? target.link.hostId : "the inviting machine";
  const confirm = async (code: string): Promise<boolean> => {
    if (shows) {
      out(
        `This machine shows ${code}. Type these digits on the machine that made the invite, which lets this one in.\n`,
      );
      return true;
    }
    out(
      `This machine shows ${code}. Have these digits typed on ${inviter}, told by a call or in person, not in the chat that carried the link.\n` +
        "Say yes here only once it says approved: if it asks for no digits or refuses them, the link leads somewhere else.\n" +
        "An older inviting machine shows a code instead: say yes only if it is the same.\n",
    );
    return ask("does the inviting machine say approved?", out);
  };
  const request = {
    target: given,
    fingerprint: values.fingerprint,
    name: values.name,
    relay: values.relay,
    yes,
    ask: canAsk || shows,
  };
  if (await controlIsLive(stateDir)) {
    const joined = await requestControl(stateDir, { op: "mesh-join", ...request }, confirm);
    const meshId = isRecord(joined) ? joined["meshId"] : undefined;
    if (isRecord(joined) && joined["already"] === true) return out(alreadyReport(String(meshId), stateDir));
    return out(joinedReport(String(meshId), isRecord(joined) && joined["withdrewOffer"] === true, true));
  }
  const identity = loadHostIdentity(stateDir);
  const already = alreadyJoined({ stateDir, identity, target, log });
  if (already !== undefined) return out(alreadyReport(already.meshId, stateDir));
  const core = await readHcCore({ hc: values.hc, session: values.session });
  const joined = await joinMesh({
    stateDir,
    identity,
    target,
    fingerprint: values.fingerprint,
    name: values.name ?? core.name,
    hcId: core.id,
    yes,
    ask: canAsk || shows,
    confirm,
    relayUrl: values.relay,
    defaultRelayUrl: DEFAULT_RELAY_URL,
    proofs: await openReadOnlyRelayPasses(stateDir, identity, log),
    traffic: resolveRelayTraffic({ cli: values["relay-traffic"], env: process.env, stateDir }),
    log,
  });
  joined.secure.close();
  out(joinedReport(joined.meshId, joined.withdrewOffer, false));
}

/**
 * What `mesh join` prints for an invite into the mesh this host is in: nothing was left to do, so it succeeds. The
 * local view may be stale after a disconnect while offline, so it names the way to leave and join again (#5263).
 */
export const alreadyReport = (meshId: string, stateDir: string): string =>
  `already in mesh ${meshId}; nothing changed\n` +
  `If this computer was disconnected from that mesh, run mesh leave, then join again: ${meshLeaveCommand(stateDir)}\n`;

/** What a finished `mesh join` prints, through the running host or without one. */
export const joinedReport = (meshId: string, withdrewOffer: boolean, running: boolean): string =>
  `${withdrewOffer ? OFFER_WITHDRAWN_NOTICE : ""}joined mesh ${meshId}; ${
    running ? "the running host keeps the session for sync" : "start doriface-host to take part"
  }\n`;

export async function meshJoinCommand(
  args: readonly string[],
  out: (text: string) => void,
  log: (line: string) => void,
): Promise<void> {
  const [sub, ...rest] = args;
  if (sub === "pair") return pair(rest, out);
  if (sub === "join") return join(rest, out, log);
  throw new Error(`unknown mesh command ${JSON.stringify(sub ?? "")}`);
}
