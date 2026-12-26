import type { HostIdentity } from "@doriface/crypto";
import { afterAll, describe, expect, test } from "bun:test";
import { type Dialed, dialAs } from "./support/mesh/dial.ts";
import { seedDevices } from "./support/mesh/devices.ts";
import { identityOf, mintIdentity } from "./support/mesh/identity.ts";
import { type Mesh, startMesh, TEARDOWN_MS } from "./support/mesh/mesh.ts";
import type { MeshHost } from "./support/mesh/mesh-host.ts";
import { viewOf } from "./support/mesh/status.ts";
import { setUpOnce } from "./support/set-up-once.ts";

let running: Mesh | undefined;
const mesh = (): Mesh => {
  if (running === undefined) throw new Error("setup failed");
  return running;
};
/** Opens a session to `target` as `who` and asks for its hello, as a client does. */
async function session(who: HostIdentity, target: MeshHost): Promise<Extract<Dialed, { kind: "open" }>> {
  const dialed = await dialAs(mesh(), who, target);
  if (dialed.kind === "refused") throw new Error(`refused with ${dialed.code}`);
  dialed.hello();
  return dialed;
}

/** What the sessions got while the machine's questions to the others were held, and after they were answered. */
let whileAsking: readonly number[] | undefined;
let afterwards: readonly number[] | undefined;
/** The machines it knew when it answered the first of them. */
let known: readonly string[] | undefined;

setUpOnce(async () => {
  running = await startMesh({ names: ["a", "b", "c", "new"] });
  await running.join("a", "b");
  await running.join("a", "c");
  const [a, b, c] = [mesh().host("a"), mesh().host("b"), mesh().host("c")];
  const phone = mintIdentity();
  await c.stop();
  seedDevices(c, [{ key: phone.noise.publicKey, name: "phone" }]);
  // While it is away, a machine joins.
  await running.join("a", "new");
  const joined = running.host("new").hostId;
  await running.until("the other machines know it", async () =>
    (await Promise.all([a, b].map(viewOf))).every((view) => view.some(({ hostId }) => hostId === joined)),
  );
  const releases = [a, b, running.host("new")].map((host) => c.tap?.hold(host.hostId));
  const connected = c.nextLog(/relay: connected/, "the uplink");
  const started = c.start();
  await connected;
  // A paired phone is no member of the mesh: it never waits, so its answer shows that the others had their turn. All
  // three dial together: the machine waits for its questions no longer than the round's limit.
  const [first, second, outsider] = await Promise.all([
    session(identityOf(b), c),
    session(identityOf(a), c),
    session(phone, c),
  ]);
  await mesh().until("the phone's hello", () => outsider.received() > 0, 4_000);
  const received = (): readonly number[] => [first.received(), second.received()];
  whileAsking = received();
  for (const release of releases) release?.();
  await mesh().until("an answer", () => received().some((bytes) => bytes > 0), 15_000);
  known = (await viewOf(c)).map(({ name }) => name);
  await mesh().until("both answers", () => received().every((bytes) => bytes > 0), 15_000);
  afterwards = received();
  await started;
}, 240_000);
afterAll(async () => {
  await running?.dispose();
}, TEARDOWN_MS);

describe("a machine that comes back", () => {
  test("refreshes its membership records before it accepts members' sessions, while a paired phone does not wait", () => {
    expect(whileAsking).toEqual([0, 0]);
  });

  test("knows every machine of the mesh once it answers, one that joined meanwhile included", () => {
    expect(known).toContain("new");
  });

  test("answers on the sessions that were opened meanwhile", () => {
    expect(afterwards?.every((bytes) => bytes > 0)).toBe(true);
  });
});
