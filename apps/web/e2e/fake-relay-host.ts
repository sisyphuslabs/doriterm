// A host across the network for browser specs, without the private relay: doriface-host on its own scratch core, with
// its uplink on an in-process FakeRelay. The page dials the production relay address (a release build dials no other,
// #389); the spec routes those sockets to this relay's client bridge (relay-route.ts).
//
//   bun e2e/fake-relay-host.ts <web origin> <relay address the page dials>
//
// Prints one `{"stage": <name>, "ms": <n>}` line per startup stage it finishes, then `{"bridge": <url>}` once its uplink
// is answered (and, with --machine, its second core is added), then one `{"link": <pairing link>}` per line read on
// stdin. With --direct it also serves `/v1/e2ee` on a LAN listener and the bridge line carries `directUrl`, the address a
// Direct-address spec sets (#446); no other spec pays for that listener. Stops everything it started on SIGTERM, SIGINT
// or the end of stdin, whichever comes first, as before.
import { unaskedLink } from "../../host/src/testing/unasked-link.ts";
import { startHost } from "@doriface/host";
import { createHcSession, FakeRelay, RelayClientBridge } from "@doriface/host/testing";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { IDLE_SHELL } from "./agents.ts";
import { addMachine, DEMO_MACHINE } from "./machine.ts";
import { shellEnv } from "./shell-env.ts";
import { requestControl } from "../../host/src/control.ts";
import { DeviceStore } from "../../host/src/state/devices.ts";
import { pendingFromWire } from "../../host/src/state/pairing.ts";
import { loadHostIdentity } from "../../host/src/state/host-keys.ts";
import { pairingArtifact } from "../../host/src/pair-link.ts";
import { isJsonObject } from "@doriface/protocol";
import { appOffer } from "../../host/src/testing/app-offer.ts";
import { typingOwner } from "../../host/src/testing/typing-owner.ts";

const started = Date.now();
const say = (line: Readonly<Record<string, unknown>>): void => {
  console.log(JSON.stringify(line));
};
const stage = (name: string): void => {
  say({ stage: name, ms: Date.now() - started });
};

const [webOrigin, relayAddress] = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
/** `--log=<file>`: where the host's own log goes, for a spec that reads it. */
const logFile = process.argv.find((arg) => arg.startsWith("--log="))?.slice("--log=".length);
if (webOrigin === undefined || !/^https?:\/\//.test(webOrigin) || relayAddress === undefined) {
  console.error("usage: fake-relay-host.ts <web origin> <relay address the page dials>");
  process.exit(2);
}

const CLI = join(import.meta.dir, "..", "..", "host", "src", "cli.ts");
const stateDir = mkdtempSync(join(tmpdir(), "dw-fake-relay-"));
const relay = new FakeRelay();
stage("relay");
// The code path is an HTTP lookup on the relay, and FakeRelay only speaks the client uplink, so the slot it registered is
// served here: without it a typed code can only ever reach a relay that answers "no host is pairing with this code".
const pairServer = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (request) => {
    const [, , kind, slot = ""] = new URL(request.url).pathname.split("/");
    const record = kind === "pair" ? relay.pairLookup(slot) : undefined;
    return record === undefined ? new Response("not found", { status: 404 }) : Response.json(record);
  },
});
stage("pair lookup");
const bridge = new RelayClientBridge(relay);
const hc = createHcSession("web-e2e-fake-relay");
// herdr-core names its core from this file, defaulting to the OS hostname; a capture must not carry the machine's own.
const coreDir = join(hc.env["XDG_STATE_HOME"] ?? "", "herdr-core", hc.name);
mkdirSync(coreDir, { recursive: true });
writeFileSync(
  join(coreDir, "core.json"),
  JSON.stringify({ id: crypto.randomUUID().replace(/-/g, ""), name: "studio" }),
);
stage("session");
const env = { ...hc.env, DORIFACE_HC_AUTO_UPDATE: "0", ...shellEnv(stateDir) };
let host: Awaited<ReturnType<typeof startHost>> | undefined;
let stopMachine: (() => Promise<void>) | undefined;
/** A second machine that joins this host's mesh (#668): its own core and host, on the same fake relay. */
let joiner:
  | {
      readonly host: Awaited<ReturnType<typeof startHost>>;
      readonly hc: ReturnType<typeof createHcSession>;
      readonly dir: string;
    }
  | undefined;

/** The digits the joining machine prints for the owner, once it is asked for them. */
const shownDigits = (printed: string): string | undefined => /This machine shows (\d{3} \d{3})\./.exec(printed)?.[1];

/** What the one-line command on the Computer tab of Connect a device does on the machine to add, minus the install: its host joins with the link. */
async function joinWith(link: string): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "dw-fake-joiner-"));
  const session = createHcSession("web-e2e-joiner");
  const joinerHost = await startHost({
    listen: { hostname: "127.0.0.1", port: 0 },
    token: `fake-relay-joiner-${crypto.randomUUID()}`,
    hc: session.hc,
    session: session.name,
    env: { ...session.env, DORIFACE_HC_AUTO_UPDATE: "0", ...shellEnv(dir) },
    stateDir: dir,
    relay: { url: relay.url },
    log: () => {},
  });
  joiner = { host: joinerHost, hc: session, dir };
  await relay.answers.next();
  // The command the installer runs, against this running host. The link names the production relay the page dials;
  // this joiner reaches the inviting host through the bridge instead.
  const args = ["mesh", "join", "--wait-host", "30", "--yes", "--name", "joiner", "--relay", bridge.url];
  const proc = Bun.spawn([process.execPath, CLI, ...args, "--state-dir", dir, link], {
    stdout: "pipe",
    stderr: "pipe",
  });
  let stdout = "";
  const said = async (): Promise<void> => {
    for await (const chunk of proc.stdout) {
      const before = shownDigits(stdout);
      stdout += Buffer.from(chunk).toString();
      const digits = shownDigits(stdout);
      if (before === undefined && digits !== undefined) say({ digits });
    }
  };
  const [stderr] = await Promise.all([new Response(proc.stderr).text(), said()]);
  if ((await proc.exited) !== 0) throw new Error(`mesh join failed: ${stdout}${stderr}`);
  return "joiner";
}

async function stopAll(): Promise<void> {
  // Every step is tried even when one fails: a stop that throws half way leaves the core it had not reached running.
  const failures: string[] = [];
  const step = async (name: string, stop: () => Promise<void> | undefined): Promise<void> => {
    try {
      await stop();
    } catch (error) {
      failures.push(`${name}: ${String(error)}`);
    }
  };
  await step("joiner host", () => joiner?.host.stop());
  await step("joiner core", () => joiner?.hc.dispose());
  if (joiner !== undefined) rmSync(joiner.dir, { recursive: true, force: true });
  await step("host", () => host?.stop());
  await step("this core", () => hc.dispose());
  // Stop the dialer before its target: otherwise it can restart the second core during this teardown.
  await step("machine", () => stopMachine?.());
  await step("bridge", () => bridge.stop());
  await step("pair lookup", () => pairServer.stop(true));
  await step("relay", () => relay.stop());
  rmSync(stateDir, { recursive: true, force: true });
  if (failures.length > 0) console.error(`the fake relay host could not stop everything: ${failures.join("; ")}`);
}

let stopping = false;
async function shutdown(code: number): Promise<void> {
  if (stopping) return;
  stopping = true;
  await stopAll();
  process.exit(code);
}
// Before the startup too: a start that is stopped while it runs stops what it already started, as a failed one does.
process.once("SIGTERM", () => void shutdown(0));
process.once("SIGINT", () => void shutdown(0));

/** The owner types the digits of a device on an ordinary offer; on `asking-link` a spec does. */
let ownerLeaves: (() => void) | undefined;

async function pairingOffer(): Promise<{ readonly link: string; readonly code: string }> {
  ownerLeaves ??= typingOwner();
  const { url, code } = await appOffer(stateDir, { webOrigin: webOrigin ?? "", relayUrl: relayAddress ?? "" });
  return { link: url, code };
}

try {
  host = await startHost({
    listen: { hostname: "127.0.0.1", port: 0 },
    // #446: the LAN listener a direct address names; it serves only /v1/e2ee, admitted by the Noise handshake.
    lanListen: { hostname: "127.0.0.1", port: 0 },
    token: `fake-relay-host-${crypto.randomUUID()}`,
    hc: hc.hc,
    session: hc.name,
    env,
    stateDir,
    relay: { url: relay.url },
    log: (line) => (logFile === undefined ? undefined : appendFileSync(logFile, `${line}\n`)),
  });
  stage("host");
  await relay.answers.next();
  stage("uplink");
  // With --terminal, the host's core already runs a shell before any device pairs, as a host in use does (#668): an
  // idle agent's prompt, so the Agents list, which lists no bare shell (#3408), lists it.
  if (process.argv.includes("--terminal")) {
    const ran = Bun.spawnSync([hc.hc, "run", "--bg", "--name", "existing", "--", ...IDLE_SHELL], { env });
    if (ran.exitCode !== 0) throw new Error(`hc run failed: ${ran.stderr.toString()}`);
    stage("terminal");
  }
  // With --machine, the host's core also has an added machine, as a host with more than one computer does.
  if (process.argv.includes("--machine")) {
    stopMachine = await addMachine(hc.hc, env, join(stateDir, "machine"), false, {
      ...DEMO_MACHINE,
      dir: join(stateDir, "machine-files"),
    });
    stage("machine");
  }
  say({
    bridge: bridge.url,
    relayUrl: relay.url,
    pairUrl: `http://127.0.0.1:${pairServer.port}`,
    ...(process.argv.includes("--direct") ? { directUrl: host.e2ee?.lanUrls[0] ?? "" } : {}),
  });
  for await (const line of createInterface({ input: process.stdin })) {
    if (line.startsWith("join ")) say({ joined: await joinWith(line.slice("join ".length)) });
    else if (line === "mesh-link" || line === "asking-link") {
      // `asking-link` is what `doriface-host pair` prints in a terminal: its host asks before it lets the device in.
      const mesh = line !== "asking-link";
      ownerLeaves?.();
      ownerLeaves = undefined;
      const offer = pendingFromWire(
        await requestControl(stateDir, mesh ? { op: "mesh-pair", auto: false } : { op: "pair" }),
      );
      const identity = loadHostIdentity(stateDir);
      const artifact = pairingArtifact(
        {
          hostId: identity.hostId,
          noiseStaticPub: identity.noise.publicKey,
          signPub: identity.sign.publicKey,
          linkSecret: offer.linkSecret,
          relayUrl: relayAddress,
          mesh,
        },
        webOrigin,
      );
      say({ link: artifact.url, code: offer.code });
    } else if (line === "mesh-link-auto") {
      say({ link: await unaskedLink(stateDir, relayAddress ?? "", webOrigin), code: "" });
    } else if (line.startsWith("rename-self ")) {
      // As `doriface-host mesh rename` does: this host's own member takes a mesh name its hc core does not have (#1902).
      const name = line.slice("rename-self ".length);
      await requestControl(stateDir, { op: "mesh-rename", member: loadHostIdentity(stateDir).hostId, name });
      say({ renamed: name });
    } else if (line === "members") {
      const status = await requestControl(stateDir, { op: "mesh-status" });
      // A host in no mesh answers null: since #1635 a first join that is refused or never completed leaves no mesh at all.
      if (status === null) {
        say({ members: [] });
        continue;
      }
      if (!isJsonObject(status) || !Array.isArray(status["members"])) throw new Error("no current mesh status");
      const members = status["members"].map((member) => {
        if (!isJsonObject(member) || typeof member["hostId"] !== "string") throw new Error("invalid member identity");
        return member["hostId"];
      });
      say({ members });
    } else if (line === "devices") {
      say({ devices: new DeviceStore(stateDir).list() });
    } else if (line.startsWith("size ")) {
      // The pty's size as this host's core holds it, read with hc so nothing is typed into the terminal.
      const read = Bun.spawnSync([hc.hc, "get", line.slice("size ".length), "--json"], { env });
      if (read.exitCode !== 0) throw new Error(`hc get failed: ${read.stderr.toString()}`);
      const terminal: unknown = JSON.parse(read.stdout.toString());
      if (!isJsonObject(terminal) || typeof terminal["rows"] !== "number" || typeof terminal["cols"] !== "number")
        throw new Error("hc get printed no size");
      say({ size: `${String(terminal["rows"])} ${String(terminal["cols"])}` });
    } else if (line === "core") {
      const read = Bun.spawnSync([hc.hc, "server", "status"], { env });
      if (read.exitCode !== 0) throw new Error(`hc server status failed: ${read.stderr.toString()}`);
      const status: unknown = JSON.parse(read.stdout.toString());
      const core = isJsonObject(status) ? status["core"] : undefined;
      if (!isJsonObject(core) || typeof core["id"] !== "string") throw new Error("hc server status named no core");
      say({ core: core["id"] });
    } else if (line === "pending") {
      say({ pending: await requestControl(stateDir, { op: "mesh-pending" }) });
    } else if (line.startsWith("answer ")) {
      const answer: unknown = JSON.parse(line.slice(7));
      if (typeof answer !== "object" || answer === null) throw new Error("bad answer");
      const nonce: unknown = Reflect.get(answer, "nonce");
      const code: unknown = Reflect.get(answer, "code");
      const approve: unknown = Reflect.get(answer, "approve");
      if (typeof nonce !== "string" || typeof code !== "string" || typeof approve !== "boolean")
        throw new Error("bad answer");
      say({ answered: await requestControl(stateDir, { op: "mesh-approve", nonce, code, approve }) });
    } else say(await pairingOffer());
  }
} catch (error) {
  // A start that fails, or a pairing that does, stops what it started, so no core outlives it, and exits with the
  // reason on stderr (#502, #503).
  console.error(error);
  await shutdown(1);
}
await shutdown(0);
