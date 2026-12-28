import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  constants,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { connect } from "../sdk.ts";
import { taskFiles } from "../src/task-files.ts";
import { KEEP_MS, newSecret, newTaskId } from "../src/task-seal.ts";
import { heldFor, ticketFolder, ticketScript } from "../src/task-ticket.ts";
import { scratchDir } from "./support/scratch.ts";

const NOW = 5_000;
const CLI = join(import.meta.dir, "..", "cli.ts");
const mode = (path: string): string => (statSync(path).mode & 0o777).toString(8);

/** Runs what the worker's machine runs, with a state folder of its own. */
const onWorker = async (state: string, id: string, act: "add" | "drop" = "add") => {
  const secret = newSecret();
  const shell = Bun.spawn(["sh", "-c", `umask 022; ${ticketScript(process.execPath, CLI, act)}`], {
    env: { PATH: process.env["PATH"], HOME: state, XDG_STATE_HOME: state, DT_TASK: id },
    stdin: new TextEncoder().encode(JSON.stringify({ secret, atMs: NOW })),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, out, err] = await Promise.all([
    shell.exited,
    new Response(shell.stdout).text(),
    new Response(shell.stderr).text(),
  ]);
  return { secret, code, said: out + err };
};
const folderOf = (state: string): string => join(state, "doriterm", "tickets");

describe("the ticket written on the worker's machine", () => {
  test("is private, says nothing, is found by the task's id alone, and can be taken back", async () => {
    const state = scratchDir();
    const id = newTaskId();
    mkdirSync(folderOf(state), { recursive: true });
    chmodSync(folderOf(state), 0o755);

    const { secret, code, said } = await onWorker(state, id);

    expect([code, said]).toEqual([0, ""]);
    expect([mode(folderOf(state)), mode(join(folderOf(state), id))]).toEqual(["700", "600"]);
    expect(ticketFolder({ XDG_STATE_HOME: state })).toBe(folderOf(state));
    expect(await heldFor(folderOf(state), id, NOW)).toEqual({ secret });

    expect((await onWorker(state, id, "drop")).code).toBe(0);
    expect(readdirSync(folderOf(state))).toEqual([]);
  });

  test("is never written over one that is there", async () => {
    const state = scratchDir();
    const id = newTaskId();
    const { secret } = await onWorker(state, id);

    expect((await onWorker(state, id)).code).not.toBe(0);

    expect(await heldFor(folderOf(state), id, NOW)).toEqual({ secret });
  });

  test.each([
    "../../escaped",
    "r/../../../escaped",
    "",
    `r${"0".repeat(15)}/`,
    `r${"0".repeat(16)}\nx`,
    `r${"A".repeat(16)}`,
  ])("is not written for %p, which is no id", async (id) => {
    const state = scratchDir();

    expect((await onWorker(state, id)).code).toBe(2);
    expect((await onWorker(state, id, "drop")).code).toBe(2);

    expect(readdirSync(state)).toEqual([]);
  });
});

test("connect({ home }) keeps to that home's tickets, whatever folder the environment names", async () => {
  const state = scratchDir();
  const id = newTaskId();
  await onWorker(state, id);
  const { XDG_STATE_HOME: before } = process.env;
  process.env["XDG_STATE_HOME"] = state;
  try {
    const dt = connect({ home: scratchDir(), rpc: async () => ({ version: 0, value: null }) });
    await expect(
      dt.agents.report({ task: id, state: "completed", summary: "done" }),
    ).rejects.toMatchObject({ code: "no_ticket" });
  } finally {
    if (before === undefined) delete process.env["XDG_STATE_HOME"];
    else process.env["XDG_STATE_HOME"] = before;
  }
  expect(readdirSync(folderOf(state))).toEqual([id]);
});

describe("a folder with a private file per task", () => {
  const VALUE = { atMs: NOW, secret: "s" };
  const kept = async () => {
    const folder = join(scratchDir(), "tasks");
    const id = newTaskId();
    const files = taskFiles(folder);
    await files.add(id, VALUE, NOW);
    return { folder, id, files, path: join(folder, id) };
  };

  test.each(["../escaped", "r/../../escaped", "/etc/passwd", "__proto__"])(
    "builds no path from %p",
    async (id) => {
      const { folder, files } = await kept();
      const outside = join(folder, "..", "escaped");
      writeFileSync(outside, JSON.stringify(VALUE), { mode: 0o600 });

      for (const work of [
        files.read(id, NOW),
        files.add(id, VALUE, NOW),
        files.replace(id, VALUE),
        files.drop(id),
      ]) {
        await expect(work).rejects.toMatchObject({ code: "bad_task" });
      }

      expect(existsSync(outside)).toBe(true);
    },
  );

  test("a file others can open, or that is a link, is not read", async () => {
    const { files, id, path } = await kept();
    expect(await files.read(id, NOW)).toEqual({ kind: "found", value: VALUE });

    chmodSync(path, 0o640);
    expect(await files.read(id, NOW)).toEqual({ kind: "not_private" });

    chmodSync(path, 0o600);
    renameSync(path, `${path}.elsewhere`);
    symlinkSync(`${path}.elsewhere`, path);
    expect(await files.read(id, NOW)).toEqual({ kind: "not_private" });
  });

  test("a folder others can open, or that is a link, is not read; a link is not written to", async () => {
    const { files, id, folder } = await kept();
    chmodSync(folder, 0o750);
    expect(await files.read(id, NOW)).toEqual({ kind: "not_private" });

    chmodSync(folder, 0o700);
    renameSync(folder, `${folder}.elsewhere`);
    symlinkSync(`${folder}.elsewhere`, folder);
    expect(await files.read(id, NOW)).toEqual({ kind: "not_private" });
    await expect(files.add(newTaskId(), VALUE, NOW)).rejects.toMatchObject({ code: "not_private" });
    await files.drop(id);
    expect(readdirSync(`${folder}.elsewhere`)).toEqual([id]);
  });

  test("a folder exchanged between the look and the use is neither read nor kept in", async () => {
    const { id, folder } = await kept();
    const files = taskFiles(folder, async (path, flags, perm) => {
      if (path !== folder && existsSync(folder)) {
        renameSync(folder, `${folder}.${randomUUID()}`);
        mkdirSync(folder, { mode: 0o700 });
        if ((Number(flags) & constants.O_CREAT) === 0)
          writeFileSync(path, JSON.stringify({ ...VALUE, secret: "other" }), { mode: 0o600 });
      }
      return open(path, flags, perm);
    });

    expect(await files.read(id, NOW)).toEqual({ kind: "not_private" });
    await expect(files.add(newTaskId(), VALUE, NOW)).rejects.toMatchObject({ code: "not_private" });
    expect(readdirSync(folder)).toEqual([]);
  });

  test("a folder or file of another user is not read", async () => {
    const { files, id } = await kept();
    const own = process.getuid;
    if (own === undefined) return;
    process.getuid = () => own() + 1;
    try {
      expect(await files.read(id, NOW)).toEqual({ kind: "not_private" });
      await expect(files.add(newTaskId(), VALUE, NOW)).rejects.toMatchObject({
        code: "not_private",
      });
    } finally {
      process.getuid = own;
    }
  });

  test("a new value takes the place of the old one whole, and one past its time is gone", async () => {
    const { files, id, path, folder } = await kept();
    await files.replace(id, { ...VALUE, secret: "t" });
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ ...VALUE, secret: "t" });
    expect([mode(path), readdirSync(folder)]).toEqual(["600", [id]]);

    expect(await files.read(id, NOW + KEEP_MS)).toEqual({ kind: "expired" });
    expect(await files.read(id, NOW + KEEP_MS)).toEqual({ kind: "none" });
  });
});
