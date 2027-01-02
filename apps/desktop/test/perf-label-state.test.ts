import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { labelState } from "../scripts/perf/app-session.ts";

test("a probe restores its own core across scales but a fresh state starts with a separate core (#4389)", () => {
  const root = mkdtempSync(join(tmpdir(), "probe-label-"));
  const previous = process.env["HC_SOCKET"];
  try {
    process.env["HC_SOCKET"] = join(root, "outside.sock");
    const first = labelState("a1", "app", join(root, "first"), "hc");
    const again = labelState("a1", "app", join(root, "first"), "hc");
    const next = labelState("a1", "app", join(root, "next"), "hc");
    const peer = labelState("a2", "app", join(root, "first"), "hc");
    expect(first.core.session).not.toBe(next.core.session);
    expect(first.core.session).not.toBe(peer.core.session);
    expect(first.core.session).toBe(again.core.session);
    for (const label of [first, again, next, peer]) {
      expect(label.env["HC_SESSION"]).toBe(label.core.session);
      expect(label.env["HC_SOCKET"]).toBeUndefined();
    }
  } finally {
    if (previous === undefined) delete process.env["HC_SOCKET"];
    else process.env["HC_SOCKET"] = previous;
    rmSync(root, { recursive: true, force: true });
  }
});
