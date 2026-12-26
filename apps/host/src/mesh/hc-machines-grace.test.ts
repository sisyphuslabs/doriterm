import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type PushService } from "../push/push-service.ts";
import { startCoreFeed } from "../push/core-feed.ts";
import { type ChildByteLink, HC_STOP_GRACE_MS, spawnChildLink, spawnHcLink } from "./hc-machines.ts";

const dirs: string[] = [];
const links: ChildByteLink[] = [];
afterEach(() => {
  for (const link of links.splice(0)) link.kill("SIGKILL");
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** An hc whose connect never answers and outlives its closed stdin, as one does whose core is frozen. */
function stuckHc(): string {
  const dir = mkdtempSync(join(tmpdir(), "stuck-hc-"));
  dirs.push(dir);
  const hc = join(dir, "hc");
  writeFileSync(hc, "#!/bin/sh\nexec sleep 60\n", { mode: 0o755 });
  return hc;
}

/** The error the link closed with, and how long after this call that was. */
async function closing(link: ChildByteLink): Promise<{ readonly error: Error | undefined; readonly ms: number }> {
  links.push(link);
  const from = performance.now();
  const error = await new Promise<Error | undefined>((resolve) => link.onClose(resolve));
  return { error, ms: performance.now() - from };
}

// The stuck hc is a shell script, and Windows starts none.
const posix = process.platform === "win32" ? test.skip : test;

posix("a closed hc connect that ignores its closed stdin is killed after the stop's grace (#5004)", async () => {
  const logged = spyOn(console, "error").mockImplementation(() => undefined);
  try {
    const link = spawnHcLink({ hc: stuckHc() });
    const closed = closing(link);
    link.close();
    const { error, ms } = await closed;
    expect(error?.message).toContain("exited with status");
    expect(ms).toBeGreaterThanOrEqual(HC_STOP_GRACE_MS - 50);
    expect(logged.mock.calls).toEqual([
      [`doriface-host: killed hc connect pid ${link.pid}, which outlived its closed stdin`],
    ]);
  } finally {
    logged.mockRestore();
  }
});

posix("a closed hc connect that exits by itself is not waited for", async () => {
  const link = spawnChildLink(["cat"], process.env, HC_STOP_GRACE_MS);
  const closed = closing(link);
  link.close();
  const { error, ms } = await closed;
  expect(error).toBeUndefined();
  expect(ms).toBeLessThan(HC_STOP_GRACE_MS);
});

posix("a push feed's failed attempt leaves no hc connect behind (#5004)", async () => {
  const service = { attach: () => undefined } as unknown as PushService;
  const spawned = Promise.withResolvers<ChildByteLink>();
  const feed = startCoreFeed(
    { hc: stuckHc(), handshakeTimeoutMs: 50 },
    service,
    () => undefined,
    (core) => {
      const link = spawnHcLink(core);
      spawned.resolve(link);
      return link;
    },
  );
  const closed = closing(await spawned.promise);
  // Settles once the first attempt has failed; nothing stops the feed or kills its child from here.
  await feed.ready;
  expect((await closed).error?.message).toContain("exited with status");
  await feed.stop();
});
