import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { PassThrough } from "node:stream";
import { keepAppLog } from "./app-log.ts";

test("the app log includes the last unterminated line from both pipes before teardown returns", async () => {
  const path = test.info().outputPath("main.log");
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const saved = keepAppLog({ stdout, stderr }, path);
  stdout.end("starting\nlast output");
  stderr.write("uplink ");
  stderr.end("closed");
  expect(await saved).toBeUndefined();
  const log = await readFile(path, "utf8");
  expect(log).toMatch(/^\+\d+ms out starting$/m);
  expect(log).toMatch(/^\+\d+ms out last output$/m);
  expect(log).toMatch(/^\+\d+ms err uplink closed$/m);
});

test("a failed log write reaches the test even when the app has no pipes", async () => {
  const failure = await keepAppLog({ stdout: null, stderr: null }, test.info().outputPath("missing", "main.log"));
  expect(failure).toMatchObject({ code: "ENOENT" });
});
