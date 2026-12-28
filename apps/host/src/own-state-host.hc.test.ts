import { rawStaticKey } from "@doriface/crypto";
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateToken } from "./auth.ts";
import { startHost } from "./host.ts";
import { loadHostIdentity } from "./state/host-keys.ts";
import { openE2eeClient } from "./testing/e2ee-client.ts";
import { peerHello } from "./testing/gateway-harness.ts";
import { createHcSession, rpcFrame } from "./testing/hc-session.ts";
import { machine, MeshFixture } from "./testing/mesh-history.ts";

test("a host keeps the state folder it runs on, wherever that is, out of another machine's file commands", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dh-own-host-"));
  const stateDir = join(dir, "somewhere", "else");
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  symlinkSync(stateDir, join(dir, "link"), "junction");
  writeFileSync(join(dir, "notes.txt"), "open to a member");
  const identity = loadHostIdentity(stateDir);
  const member = machine("member");
  const mesh = new MeshFixture(stateDir, { ...machine("host"), identity });
  mesh.admit(mesh.founder, member);
  const session = createHcSession("dh-own-state");
  const host = await startHost({
    listen: { hostname: "127.0.0.1", port: 0 },
    token: generateToken(),
    hc: session.hc,
    session: session.name,
    env: session.env,
    stateDir,
    log: () => undefined,
  });
  try {
    const { link, reader } = await openE2eeClient(host.e2ee?.url ?? "", {
      hostId: identity.hostId,
      staticKey: rawStaticKey(member.identity.noise),
      remoteStatic: identity.noise.publicKey,
    });
    link.send(new TextEncoder().encode(peerHello(member.hcId)));
    await reader.line();
    const reads = async (path: string): Promise<string> => {
      link.send(rpcFrame(1, "file.read", { path }));
      return new TextDecoder().decode(await reader.frame());
    };
    for (const path of [join(stateDir, "host-keys.json"), join(dir, "link", "mesh.json")])
      // oxlint-disable-next-line no-await-in-loop -- one call after another on one line
      expect(await reads(path)).toContain("that path is the host's private state");
    expect(await reads(join(dir, "notes.txt"))).toContain("open to a member");
    link.close();
  } finally {
    await host.stop();
    await session.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});
