import { describe, expect, test } from "bun:test";
import { HubTransportError, MachineNotFoundError } from "../src/bunshin/errors.ts";
import { realClock } from "../endpoint/clock.ts";
import { localHandlers } from "../endpoint/handlers.ts";
import { POLICY_DOC } from "../src/bunshin/policy-store.ts";
import { rawOf, text } from "../src/json.ts";
import { localCore } from "./support/local-core.ts";

const rejection = async (work: () => Promise<unknown>): Promise<unknown> => {
  try {
    await work();
    return undefined;
  } catch (error) {
    return error;
  }
};

describe("a device policy through the client", () => {
  test("what setPolicy saved is what getPolicy reads, and a machine never given one has none", async () => {
    const core = localCore([{ name: "box" }, { name: "other" }]);
    const box = await core.bunshin.machines.get("box");
    const other = await core.bunshin.machines.get("other");
    const saved = await core.bunshin.setPolicy(box.id, { tags: ["gpu"], alias: "builder" });
    expect(saved).toEqual({ tags: ["gpu"], alias: "builder" });
    expect(await core.bunshin.getPolicy(box.id)).toEqual({ tags: ["gpu"], alias: "builder" });
    expect(await core.bunshin.getPolicy(other.id)).toEqual({});
  });

  test("the policy's tags and alias show on that machine's row and nowhere else", async () => {
    const core = localCore([{ name: "box" }, { name: "other" }]);
    const box = await core.bunshin.machines.get("box");
    await core.bunshin.setPolicy(box.id, { tags: ["gpu"], alias: "builder" });
    const rows = await core.bunshin.machines.list();
    expect(rows.filter((row) => row.tags.includes("gpu")).map((row) => row.id)).toEqual([box.id]);
    expect(rows.find((row) => row.id === box.id)?.alias).toBe("builder");
    expect((await core.bunshin.machines.get("builder")).id).toBe(box.id);
    expect((await core.bunshin.machines.get("box")).id).toBe(box.id);
  });

  test("fanout by a policy's tag reaches exactly the machine that carries it", async () => {
    const core = localCore([{ name: "box" }, { name: "other" }]);
    const box = await core.bunshin.machines.get("box");
    await core.bunshin.setPolicy(box.id, { tags: ["gpu"] });
    const fan = await core.bunshin.machines.fanout("all", (machine) => machine.exec("echo hit"), {
      tag: "gpu",
    });
    expect(fan.fulfilled.map((each) => each.machine)).toEqual([box.alias]);
    expect(fan.rejected).toEqual([]);
  });

  test("a shell call runs with pathAppend at the end of PATH and the alias in BUNSHIN_ALIAS", async () => {
    const core = localCore();
    const box = await core.bunshin.machines.get("box");
    await core.bunshin.setPolicy(box.id, { alias: "builder", pathAppend: ["/opt/policy-bin"] });
    const under = await core.bunshin.machines.get("box");
    const ran = await under.exec('printf "%s|%s" "$PATH" "$BUNSHIN_ALIAS"');
    const [path = "", alias = ""] = ran.stdout.split("|");
    expect(path.endsWith(":/opt/policy-bin")).toBe(true);
    expect(alias).toBe("builder");
  });

  test("a machine with no policy runs the command text as it was given", async () => {
    const core = localCore();
    const box = await core.bunshin.machines.get("box");
    await box.exec("echo plain");
    expect(core.execLines.at(-1)).toBe("echo plain");
  });

  test("a refused policy carries bunshin's code and leaves the stored one as it was", async () => {
    const core = localCore();
    const box = await core.bunshin.machines.get("box");
    await core.bunshin.setPolicy(box.id, { tags: ["kept"] });
    const refused = await rejection(() => core.bunshin.setPolicy(box.id, { tags: [""] }));
    expect(refused).toBeInstanceOf(HubTransportError);
    expect(refused instanceof HubTransportError ? refused.code : "").toBe("invalid_tags");
    expect(await core.bunshin.getPolicy(box.id)).toEqual({ tags: ["kept"] });
  });

  test("a machine id nobody has is not found", async () => {
    const core = localCore();
    expect(await rejection(() => core.bunshin.getPolicy("no-such-id"))).toBeInstanceOf(
      MachineNotFoundError,
    );
  });
});

describe("the worker's shell", () => {
  test("applies the policy its own core holds at the time of the call", async () => {
    const core = localCore();
    const handlers = localHandlers({
      env: {},
      rpcOf: () => core.rpc,
      now: Date.now,
      recorder: { bun: process.execPath, main: "main.ts", clock: realClock },
    });
    const shell = handlers.get("shell");
    const pathOf = async (): Promise<string> =>
      text(rawOf(await shell?.({ command: 'printf "%s" "$PATH"' })), "stdout") ?? "";
    expect((await pathOf()).endsWith(":/opt/worker-bin")).toBe(false);
    await core.rpc("doc.set", {
      name: POLICY_DOC,
      version: 0,
      value: { pathAppend: ["/opt/worker-bin"] },
    });
    expect((await pathOf()).endsWith(":/opt/worker-bin")).toBe(true);
  });
});
