import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { enroll } from "../src/enroll.ts";
import type { Control } from "../src/host.ts";
import { meshApi } from "../src/mesh.ts";
import { box } from "./support/remote-box.ts";
import { scratchDir } from "./support/scratch.ts";

const countingMesh = () => {
  const file = join(scratchDir(), "invite");
  writeFileSync(file, "doriface://pair#p=secret\n");
  let openings = 0;
  const control: Control = async () => {
    openings += 1;
    return { file, fingerprint: "1A2B", expiresAt: 0 };
  };
  return { mesh: meshApi(control), openings: () => openings };
};

const everyMicrotaskRun = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe("the one offer a host holds", () => {
  test("is not replaced by an invite or another enrollment while it is in use", async () => {
    const { mesh, openings } = countingMesh();
    const [using, joined] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const first = mesh.offered(async () => {
      using.resolve();
      await joined.promise;
    });
    await using.promise;

    const waiting = [mesh.invite(), mesh.offered(async () => undefined)];
    await everyMicrotaskRun();

    expect(openings()).toBe(1);
    joined.resolve();
    await Promise.all([first, ...waiting]);
    expect(openings()).toBe(3);
  });

  test("is free again after an enrollment that failed", async () => {
    const { mesh } = countingMesh();
    const failed = mesh.offered(async () => {
      throw new Error("the remote step failed");
    });

    const invited = mesh.invite();

    expect(await failed.catch(String)).toContain("the remote step failed");
    expect(await Bun.file((await invited).file).text()).toStartWith("doriface://pair#");
  });

  test("is in use until the remote step has ended", async () => {
    const { deps } = box({ hostInstalled: true });
    const { hc, offered } = deps;
    const events: string[] = [];

    await enroll(
      {
        ...deps,
        offered: async (use) => {
          events.push("opened");
          const used = await offered(use);
          events.push("done");
          return used;
        },
        hc: {
          ...hc,
          machine: {
            ...hc.machine,
            exec: async (params) => {
              const ran = await hc.machine.exec(params);
              if (typeof params?.input === "string") events.push("remote step ended");
              return ran;
            },
          },
        },
      },
      "box.invalid",
    );

    expect(events).toEqual(["opened", "remote step ended", "done"]);
  });
});
