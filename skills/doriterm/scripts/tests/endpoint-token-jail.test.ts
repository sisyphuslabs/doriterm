import { describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { jailDenial, nodeJailFs } from "../endpoint/tokens/path-jail.ts";
import { scratchDir } from "./support/scratch.ts";

const layout = () => {
  const root = scratchDir();
  const jail = join(root, "jail");
  const outside = join(root, "outside");
  mkdirSync(join(jail, "sub"), { recursive: true });
  mkdirSync(outside);
  writeFileSync(join(jail, "sub", "file"), "x");
  writeFileSync(join(outside, "secret"), "x");
  return { root, jail, outside };
};

const reasonOf = (op: string, args: unknown, jail: string, cwd = "/") => {
  const denial = jailDenial(
    op,
    args,
    jail,
    nodeJailFs(() => cwd),
  );
  return denial === undefined ? "inside" : denial.denied;
};

describe("a path is resolved on the machine before the jail check", () => {
  test("a symlink inside the jail that points out of it escapes", () => {
    const { jail, outside } = layout();
    symlinkSync(outside, join(jail, "door"));
    expect(reasonOf("fs.read", { path: join(jail, "door", "secret") }, jail)).toBe(
      "path_outside_jail",
    );
    expect(reasonOf("fs.write", { path: join(jail, "door", "new") }, jail)).toBe(
      "path_outside_jail",
    );
    expect(reasonOf("fs.edit", { path: join(jail, "door", "secret") }, jail)).toBe(
      "path_outside_jail",
    );
  });

  test("a symlink outside the jail that points into it is inside", () => {
    const { jail, outside } = layout();
    symlinkSync(join(jail, "sub"), join(outside, "way-in"));
    expect(reasonOf("fs.read", { path: join(outside, "way-in", "file") }, jail)).toBe("inside");
  });

  test("a name is judged by where it leads", () => {
    const { root, jail, outside } = layout();
    symlinkSync(join(outside, "new"), join(jail, "absolute"));
    symlinkSync("../outside/new", join(jail, "relative"));
    symlinkSync("absolute", join(jail, "twice"));
    symlinkSync("sub/new", join(jail, "stays"));
    symlinkSync("loop", join(jail, "loop"));
    const at = (name: string) => reasonOf("fs.write", { path: join(jail, name) }, jail, root);

    for (const name of ["absolute", "relative", "twice", "loop"])
      expect([name, at(name)]).toEqual([name, "path_outside_jail"]);
    expect(at("stays")).toBe("inside");
  });

  test("a search is judged by the folder it starts in", () => {
    const { jail, outside } = layout();
    symlinkSync(outside, join(jail, "door"));
    const by = (pattern: string, cwd = jail) => reasonOf("fs.glob", { pattern }, jail, cwd);

    expect(by(join(outside, "*"))).toBe("path_outside_jail");
    expect(by(`${jail}/../outside/*`)).toBe("path_outside_jail");
    expect(by(join(jail, "door", "*"))).toBe("path_outside_jail");
    expect(by("*.ts", outside)).toBe("path_outside_jail");
    expect(by(join(jail, "**", "*.ts"))).toBe("inside");
    expect(by("sub/*")).toBe("inside");
  });

  test("a path that does not exist yet resolves through its nearest existing folder", () => {
    const { jail } = layout();
    expect(reasonOf("fs.write", { path: join(jail, "sub", "new", "deeper") }, jail)).toBe("inside");
    expect(reasonOf("fs.write", { path: `${jail}/sub/../../outside/x` }, jail)).toBe(
      "path_outside_jail",
    );
    expect(reasonOf("fs.read", { path: `${jail}/sub/../sub/file` }, jail)).toBe("inside");
    expect(reasonOf("fs.write", { path: join(jail, "missing") + "/.." }, jail)).toBe(
      "path_outside_jail",
    );
  });

  test("a relative path and a left-out cwd resolve against the worker's directory", () => {
    const { jail, outside } = layout();
    expect(reasonOf("fs.read", { path: "sub/file" }, jail, jail)).toBe("inside");
    expect(reasonOf("fs.read", { path: "sub/file" }, jail, outside)).toBe("path_outside_jail");
    expect(reasonOf("exec_command", {}, jail, join(jail, "sub"))).toBe("inside");
    expect(reasonOf("exec.command", {}, jail, outside)).toBe("path_outside_jail");
    expect(reasonOf("release", { deployRoot: outside }, jail)).toBe("path_outside_jail");
  });

  test("the jail itself is canonical: one given through a symlink still holds its contents", () => {
    const { root, jail } = layout();
    symlinkSync(jail, join(root, "jail-link"));
    expect(
      reasonOf("fs.read", { path: join(realpathSync(jail), "sub") }, join(root, "jail-link")),
    ).toBe("inside");
    expect(reasonOf("fs.read", { path: `${jail}x` }, jail)).toBe("path_outside_jail");
  });

  test("a jail that does not exist is refused for every op", () => {
    const { root } = layout();
    expect(reasonOf("echo", {}, join(root, "nowhere"))).toBe("invalid_path_jail");
  });
});
