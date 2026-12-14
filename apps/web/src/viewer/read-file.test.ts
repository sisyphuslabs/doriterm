import { expect, test } from "bun:test";
import { readFile, readViewerFile } from "./read-file.ts";

function source(codes: readonly (number | null | Error)[]) {
  const targets: (string | undefined)[] = [];
  const connection = {
    call: async (_method: string, params: { on?: string }) => {
      targets.push(params.on);
      const code = codes[targets.length - 1];
      if (code === undefined) throw new Error("Unexpected extra file read");
      if (code instanceof Error) throw code;
      return { code, stdout: btoa("regular file\t4\t0\ncopy"), stderr: btoa("permission denied") };
    },
  };
  return { connection, targets };
}

test.each([3, 4, 5, 126])("exit %s keeps its structured failure kind", async (code) => {
  const { connection } = source([code]);
  expect((await readFile(connection, "/file", "remote")).kind).toBe(code === 3 ? "not-found" : "refused");
});

test("remote copy wins without a local read", async () => {
  const { connection, targets } = source([0]);
  expect(await readViewerFile(connection, "/file", "remote")).toMatchObject({ on: "remote", kind: "read" });
  expect(targets).toEqual(["remote"]);
});

test.each(["/file", "~/file", "/remote/cwd/relative.txt"])(
  "remote miss reads %s on the connected core",
  async (path) => {
    const { connection, targets } = source([3, 0]);
    expect(await readViewerFile(connection, path, "remote")).toMatchObject({ on: null, kind: "read" });
    expect(targets).toEqual(["remote", undefined]);
  },
);

test("both missing names both targets; a local miss never retries", async () => {
  const both = source([3, 3]);
  expect(await readViewerFile(both.connection, "/file", "remote")).toMatchObject({
    kind: "not-found",
    reason: expect.stringContaining("remote or local"),
  });
  const local = source([3]);
  await readViewerFile(local.connection, "/file", null);
  expect(local.targets).toEqual([undefined]);
});

test("Files and unresolved relative paths stay on their requested machine", async () => {
  const files = source([3]);
  await readViewerFile(files.connection, "/file", "remote", false);
  expect(files.targets).toEqual(["remote"]);
  const relative = source([3]);
  await readViewerFile(relative.connection, "relative.txt", "remote");
  expect(relative.targets).toEqual(["remote"]);
});

test.each([4, 5, 126, null])("exit %s never falls back", async (code) => {
  const { connection, targets } = source([code]);
  expect((await readViewerFile(connection, "/file", "remote")).kind).toBe("refused");
  expect(targets).toEqual(["remote"]);
});

test("RPC errors never fall back", async () => {
  const offline = source([new Error("offline")]);
  await expect(readViewerFile(offline.connection, "/file", "remote")).rejects.toThrow("offline");
  expect(offline.targets).toEqual(["remote"]);
});
