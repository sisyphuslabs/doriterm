import { DEFAULT_PUSH_PREFS } from "@doriface/protocol";
import { afterEach, expect, test } from "bun:test";
import { ENDPOINT, type Rig, rig, statusEvent, terminal } from "../testing/push-rig.ts";

const rigs: Rig[] = [];
afterEach(() => {
  for (const each of rigs.splice(0)) each.close();
});

const PERMISSION = { state: "blocked", kind: "permission", app: "claude", msg: "Run the tests?" };

test("each notice a push service took counts as sent, and one it refused or that went nowhere as failed", async () => {
  const r = await rig();
  rigs.push(r);
  const keys = { endpoint: ENDPOINT, p256dh: r.keys.p256dh, auth: r.keys.auth };
  expect(await r.service.subscribe("device-a", keys, DEFAULT_PUSH_PREFS)).toBe(true);
  const notice = async (address: string, status: number): Promise<void> => {
    r.status = status;
    r.core.terminals.set(address, terminal(address, PERMISSION));
    await r.service.event(statusEvent(address, PERMISSION));
  };
  await notice("t1", 201);
  await notice("t2", 500);
  await notice("t3", 410);
  expect(r.counted).toEqual(["notices_sent", "notices_failed", "notices_failed"]);
});
