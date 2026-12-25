import { afterAll, expect, test } from "bun:test";
import { DEFAULT_PUSH_PREFS } from "@doriface/protocol";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateToken } from "./auth.ts";
import { startHost } from "./host.ts";
import { LOOPBACK_OWNER, SubscriptionStore } from "./push/subscriptions.ts";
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
