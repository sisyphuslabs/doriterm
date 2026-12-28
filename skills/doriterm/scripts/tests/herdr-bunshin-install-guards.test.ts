import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { finalizeScript, isStateRoot } from "../src/bunshin/endpoint-install.ts";
import { rawOf, text } from "../src/json.ts";
import { localCore } from "./support/local-core.ts";

describe("what the install may remove or rename", () => {
  test("only a state root that is absolute and ends in /herdr-bunshin", () => {
    expect(
      ["", "relative/herdr-bunshin", "/home/x", "/a/../herdr-bunshin", "/s/herdr-bunshin"].map(
        isStateRoot,
      ),
    ).toEqual([false, false, false, false, true]);
  });

  test("the finalize script refuses an empty or unexpected root or name before touching anything", async () => {
    const core = localCore();
    const home = core.home("box");
    const root = join(home, "state", "herdr-bunshin");
    const stage = join(root, "endpoint", "tree", ".stage-x");
    mkdirSync(stage, { recursive: true });
    writeFileSync(join(stage, "keep"), "x");
    const run = async (script: string) =>
      rawOf(await core.rpc("machine.exec", { line: script, on: "box" }));
    const cases = [
      finalizeScript("bun", "", "abc", ".stage-x"),
      finalizeScript("bun", join(home, "state"), "abc", ".stage-x"),
      finalizeScript("bun", `${home}/x/../state/herdr-bunshin`, "abc", ".stage-x"),
      finalizeScript("bun", root, "", ".stage-x"),
      finalizeScript("bun", root, "abc", "../../x"),
      finalizeScript("bun", root, "..", ".stage-x"),
    ];

    const replies = await Promise.all(cases.map(run));

    expect(replies.map((reply) => reply["code"])).toEqual([64, 64, 64, 64, 64, 64]);
    expect(
      replies.map((reply) =>
        Buffer.from(text(reply, "stderr") ?? "", "base64")
          .toString()
          .startsWith("refusing"),
      ),
    ).toEqual([true, true, true, true, true, true]);
    expect(existsSync(join(stage, "keep"))).toBe(true);
    expect(existsSync(join(root, "endpoint", "current"))).toBe(false);
  });
});
