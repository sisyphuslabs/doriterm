import { describe, expect, test } from "bun:test";
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { enroll } from "../src/enroll.ts";
import { DoritermError } from "../src/errors.ts";
import { box, type Setup } from "./support/remote-box.ts";

const refusal = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => "resolved",
    (error: unknown) =>
      error instanceof DoritermError ? { code: error.code, message: error.message } : error,
  );

const WHY = "mesh state unreadable: /home/me/mesh.json (JSON Parse error); fix or remove it";
const CASES: readonly { readonly name: string; readonly setup: Setup; readonly says: string }[] = [
  {
    name: "a damaged mesh.json, asked through python",
    setup: { hostInstalled: true, python: "answers", unreadable: WHY },
    says: WHY,
  },
  {
    name: "a damaged mesh.json, asked through the host CLI",
    setup: { hostInstalled: true, unreadable: WHY },
    says: WHY,
  },
  {
    name: "a host that takes the request and never answers",
    setup: { hostInstalled: true, python: "silent" },
    says: "no host answered a mesh-status request",
  },
  {
    name: "a host CLI that never ends",
    setup: { hostInstalled: true, cliHangs: true },
    says: "did not end in 60 s",
  },
];

describe("a remote host that does not tell its mesh state", () => {
  test.each(CASES)(
    "$name is refused with that reason before an invite is opened",
    async ({ setup, says }) => {
      const remote = box(setup);

      expect(await refusal(enroll(remote.deps, "ok.invalid"))).toEqual({
        code: "host_unreadable",
        message: expect.stringContaining(says),
      });

      expect(remote.offers()).toBe(0);
    },
  );

  test("two stuck hosts on one machine are both asked within the probe's time", async () => {
    const remote = box({ hostInstalled: true, staleMeshDir: true, python: "silent" });
    const state = join(remote.home, ".local", "state");
    symlinkSync(
      join(state, "doriface-host", "host.sock"),
      join(state, "doriface-host-mesh", "host.sock"),
    );

    expect(await refusal(enroll(remote.deps, "ok.invalid"))).toEqual({
      code: "host_unreadable",
      message: expect.stringContaining("no host answered a mesh-status request"),
    });
  });
});
