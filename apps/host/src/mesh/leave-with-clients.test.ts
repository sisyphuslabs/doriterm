import { afterEach, expect, test } from "bun:test";
import { clearPropagation, twoHosts } from "../testing/client-propagation-harness.ts";
import { MeshCommands } from "./commands.ts";
import { syncHooks } from "./sync-hooks.ts";

afterEach(clearPropagation);

test("leaving waits for the computers only: the browsers that leave with this one cannot confirm (#5490)", async () => {
  const f = await twoHosts(true);
  const commands = new MeshCommands({
    store: f.a.mesh,
    stateDir: f.a.dir,
    identity: f.a.m.identity,
    closeRevoked: () => undefined,
    hooks: syncHooks(f.syncA, f.clock, () => []),
    log: () => undefined,
  });
  const before = f.clock.now();
  let reply: Awaited<ReturnType<MeshCommands["leave"]>> | undefined;
  void commands.leave().then((value) => (reply = value));
  await f.clock.until(() => reply !== undefined, 40_000);
  expect(f.clock.now() - before).toBeLessThan(5_000);
  expect(reply?.members.map((member) => member.name)).toEqual(["beta"]);
  expect(reply?.confirmed.map((member) => member.name)).toEqual(["beta"]);
});
