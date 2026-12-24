import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { install, SDK_ROOT, treeOf } from "../src/bunshin/endpoint-install.ts";
import type { Remote } from "../src/bunshin/remote.ts";
import { hcClient } from "../src/hc/client.ts";
import { localCore } from "./support/local-core.ts";
import { scratchDir } from "./support/scratch.ts";

const MAIN = 'import { a } from "../src/a.ts";\nconsole.log(a);\n';

const sdkRoot = (): string => {
  const root = scratchDir();
  for (const [path, body] of [
    ["endpoint/main.ts", MAIN],
    ["src/a.ts", "export const a = 1;\n"],
    ["src/window.ts", "export const w = 1;\n"],
  ] as const) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
};

const boxes = () => {
  const core = localCore([{ name: "one" }, { name: "two" }]);
  return (name: string): Remote => ({ hc: hcClient(core.rpc), on: name, alias: name });
};

const thrownBy = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => undefined,
    (error: unknown) => error,
  );

describe("the code tree a machine gets", () => {
  test("is every file the endpoint loads and no other", async () => {
    const built = await Bun.build({
      entrypoints: [join(SDK_ROOT, "endpoint", "main.ts")],
      root: SDK_ROOT,
      target: "bun",
      metafile: true,
    });
    const loaded = Object.keys(built.metafile?.inputs ?? {}).map((path) =>
      path.replace(/^.*?(?=(?:endpoint|src|schema)\/)/, ""),
    );

    const { files } = await treeOf(SDK_ROOT);

    expect(loaded).toContain("endpoint/worker.ts");
    expect([...files.keys()].toSorted()).toEqual(loaded.toSorted());
  });

  test("keeps its name when a file the endpoint never loads changes", async () => {
    const [before, after, other] = [sdkRoot(), sdkRoot(), sdkRoot()];
    writeFileSync(join(after, "src/window.ts"), "export const w = 2;\n");
    writeFileSync(join(other, "src/a.ts"), "export const a = 2;\n");

    const hashes = await Promise.all(
      [before, after, other].map(async (root) => (await treeOf(root)).hash),
    );

    expect(hashes[1]).toBe(hashes[0] ?? "");
    expect(hashes[2]).not.toBe(hashes[0]);
  });

  test("holds what its name says on a machine first reached after the skill was updated", async () => {
    const root = sdkRoot();
    const on = boxes();
    await install(on("one"), root);
    writeFileSync(join(root, "src/added.ts"), "export const added = 1;\n");
    writeFileSync(
      join(root, "endpoint/main.ts"),
      `import { added } from "../src/added.ts";\nvoid added;\n${MAIN}`,
    );

    const placed = await install(on("two"), root);

    expect(readFileSync(join(placed.tree, "endpoint/main.ts"), "utf8")).toBe(MAIN);
    expect((await treeOf(placed.tree)).hash).toBe(placed.hash);
  });

  test("is read again after a read that failed", async () => {
    const root = sdkRoot();
    const remote = boxes()("one");
    renameSync(root, `${root}-away`);
    const failed = await thrownBy(install(remote, root));
    renameSync(`${root}-away`, root);

    const placed = await install(remote, root);

    expect(failed instanceof Error ? failed.message : "").toContain("ENOENT");
    expect(readFileSync(join(placed.tree, "endpoint/main.ts"), "utf8")).toBe(MAIN);
  });
});
