import { afterAll, expect, test } from "bun:test";
import { DEFAULT_PUSH_PREFS, type SkillStatus } from "@doriface/protocol";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateToken } from "./auth.ts";
import { startHost } from "./host.ts";
import { LOOPBACK_OWNER, SubscriptionStore } from "./push/subscriptions.ts";
import { SKILL_RECHECK_MS } from "./skill/skill-recheck.ts";
import type { AgentSkill } from "./skill/skill-host.ts";
import type { StartTimer } from "./telemetry/daily-active.ts";
import { ENDPOINT } from "./testing/push-rig.ts";
import { receiverKeys } from "./testing/push-receiver.ts";

const scratch = mkdtempSync(join(tmpdir(), "dh-host-stop-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

test("stop ends a push feed whose hc connect ignores a closed stdin", async () => {
  const hc = join(scratch, "deaf-hc");
  writeFileSync(
    hc,
    '#!/bin/sh\n[ "$1" = "--version" ] && echo "hc 0.1.99" && exit 0\necho $$ > "$0.pid"\nexec sleep 60\n',
    {
      mode: 0o755,
    },
  );
  const stateDir = join(scratch, "state");
  const { p256dh, auth } = await receiverKeys();
  // A subscription kept from an earlier run: the feed starts with the host.
  new SubscriptionStore(stateDir).put(LOOPBACK_OWNER, { endpoint: ENDPOINT, p256dh, auth }, DEFAULT_PUSH_PREFS);
  const host = await startHost({
    listen: { hostname: "127.0.0.1", port: 0 },
    token: generateToken(),
    hc,
    stateDir,
    log: () => undefined,
  });
  await host.stop();
  const pid = Number(await Bun.file(`${hc}.pid`).text());
  expect(() => process.kill(pid, 0)).toThrow("ESRCH");
});

test("the host's stop ends a waiting skill update's recheck", async () => {
  const hc = join(scratch, "version-hc");
  writeFileSync(hc, '#!/bin/sh\necho "hc 0.1.99"\n', { mode: 0o755 });
  const armed = new Map<number, () => void>();
  let next = 0;
  const timer: StartTimer = (run, ms) => {
    expect(ms).toBe(SKILL_RECHECK_MS);
    const id = ++next;
    armed.set(id, run);
    return () => void armed.delete(id);
  };
  const status: SkillStatus = { bundled: "0.1.37", dirs: [] };
  const skill: AgentSkill = {
    status: async () => status,
    install: async () => ({ status, failures: [] }),
    refreshOutdated: async () => [
      { skill: "doriterm-dsp", results: [{ dir: "~/.omo/agent/extensions", action: "waiting" as const }] },
    ],
  };
  const host = await startHost({
    listen: { hostname: "127.0.0.1", port: 0 },
    token: generateToken(),
    hc,
    log: () => undefined,
    skill,
    skillAtStart: "update",
    skillTimer: timer,
  });
  await new Promise((resolve) => setImmediate(resolve));
  expect(armed.size).toBe(1);

  await host.stop();

  expect(armed.size).toBe(0);
});
