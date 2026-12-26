import { describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkout, checkouts } from "../examples/checkout.ts";
import { connect } from "../sdk.ts";
import { localCore } from "./support/local-core.ts";

const GIT = "git -c user.name=t -c user.email=t@example.com -c init.defaultBranch=main";

const rig = async () => {
  const core = localCore();
  const dt = connect({ rpc: core.rpc });
  const box = await dt.machines.get("box");
  const home = core.home("box");
  const run = async (script: string): Promise<string> => {
    const result = await box.exec(script, { cwd: home });
    if (result.exitCode !== 0) throw new Error(`${script}: ${result.stderr}`);
    return result.stdout.trim();
  };
  await run(
    `${GIT} init -q origin && ${GIT} -C origin commit -q --allow-empty -m one && ${GIT} clone -q origin work`,
  );
  return { dt, box, home, run };
};

describe("checkout state", () => {
  test("a clean clone: head, branch, upstream, nothing behind", async () => {
    const { box, home, run } = await rig();

    const state = await checkout(box, join(home, "work"));

    expect(state).toEqual({
      path: join(home, "work"),
      repo: true,
      root: realpathSync(join(home, "work")),
      head: await run(`${GIT} -C work rev-parse HEAD`),
      branch: "main",
      dirty: false,
      changed: 0,
      upstream: "origin/main",
      behind: 0,
      ahead: 0,
    });
  });

  test("a fetched upstream commit is behind, and an untracked file is dirty", async () => {
    const { box, home, run } = await rig();
    await run(
      `${GIT} -C origin commit -q --allow-empty -m two && ${GIT} -C work fetch -q && touch work/new`,
    );

    const state = await checkout(box, join(home, "work"));

    expect(state).toMatchObject({ behind: 1, ahead: 0, dirty: true, changed: 1 });
  });

  test("a detached head has no branch and no upstream", async () => {
    const { box, home, run } = await rig();
    await run(`${GIT} -C work checkout -q --detach`);

    expect(await checkout(box, join(home, "work"))).toMatchObject({
      branch: undefined,
      upstream: undefined,
      behind: undefined,
    });
  });

  test("a folder that is not a repository, and one that is missing, each say so", async () => {
    const { dt, home } = await rig();
    mkdirSync(join(home, "plain"));

    const plain = await checkouts(dt, ["box"], join(home, "plain"));
    const missing = await checkouts(dt, ["box"], join(home, "absent"));

    expect(plain.fulfilled).toEqual([
      { machine: "box", value: { path: join(home, "plain"), repo: false, exists: true } },
    ]);
    expect(missing.fulfilled[0]?.value).toEqual({
      path: join(home, "absent"),
      repo: false,
      exists: false,
    });
  });

  test("a path that is a file exists, and is no repository", async () => {
    const { box, home } = await rig();
    writeFileSync(join(home, "file"), "");

    expect(await checkout(box, join(home, "file"))).toMatchObject({ repo: false, exists: true });
  });

  test("a path under ~/ is read from the machine's home", async () => {
    const { box } = await rig();

    expect(await checkout(box, "~/work")).toMatchObject({ repo: true, branch: "main" });
  });
});
