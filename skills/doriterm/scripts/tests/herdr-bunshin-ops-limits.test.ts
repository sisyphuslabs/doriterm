import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { invokeBudgetMs, INVOKE_RESPONSE_MARGIN_MS } from "../src/bunshin/invoke-deadline.ts";
import { rawOf } from "../src/json.ts";
import { boxWith, invokes, SHELL } from "./support/fake-endpoint.ts";
import { localCore, type Limits } from "./support/local-core.ts";
import { scratchDir } from "./support/scratch.ts";

const boxed = async (limits: Limits = {}) => {
  const core = localCore([{ name: "box" }], limits);
  return { core, box: await core.bunshin.machines.get("box"), home: core.home("box") };
};

test("a command is waited for as long as it may run", () => {
  const hours = (count: number) => count * 3_600_000;

  expect(
    ["shell", "exec.command"].map((op) => invokeBudgetMs(op, { timeoutMs: hours(4) })),
  ).toEqual([hours(4) + INVOKE_RESPONSE_MARGIN_MS, hours(4) + INVOKE_RESPONSE_MARGIN_MS]);
  expect(invokeBudgetMs("shell", {})).toBe(Number.POSITIVE_INFINITY);
});

test("an argv runs its program, not the shell's own command of that name", async () => {
  const { box } = await boxed();
  const slashes = "C:\\new\\table";

  const echoed = await box.exec(["echo", slashes]);
  // macOS ships programs named cd, command and more; no system ships this one.
  const exported = await box.exec(["export", "X=1"]);

  expect(echoed.stdout).toBe(`${slashes}\n`);
  expect(exported.exitCode).toBe(127);
});

test("a handle of another machine is told to its executor by its bare id", async () => {
  const { endpoint, box } = await boxWith({
    shell: () => SHELL,
    "process.info": () => ({ pid: 1, startedAtMs: 0, cpuTimeMs: 0, rssBytes: 0, command: "x" }),
  });

  await box.processInfo({ handleId: "box/t2" });
  await box.invoke("process.info", { handleId: "box/t2" });

  expect(
    invokes(endpoint.requests)
      .filter((sent) => sent.op === "process.info")
      .map((sent) => sent.args),
  ).toEqual([{ handleId: "t2" }, { handleId: "t2" }]);
});

describe("a topic's inbox", () => {
  test("takes messages sent at once, each numbered", async () => {
    const { box } = await boxed();

    const sent = await Promise.all([1, 2, 3, 4].map((body) => box.message("builds", body)));

    expect(new Set(sent.map((each) => each.seq))).toEqual(new Set([1, 2, 3, 4]));
  });

  test("is not blocked by a sender that was ended while it held the inbox", async () => {
    const { box } = await boxed();
    const { inboxPath } = await box.message("builds", 1);
    // What the ended sender of an older version left behind.
    mkdirSync(`${inboxPath}.lock`);

    const next = await box.message("builds", 2);

    expect(next.seq).toBe(2);
    expect(readFileSync(inboxPath, "utf8").trim().split("\n")).toHaveLength(2);
  });
});

test("fs.list starts no process per entry", async () => {
  const { box, home } = await boxed();
  const folder = join(home, "many");
  mkdirSync(folder);
  for (let at = 0; at < 300; at += 1) writeFileSync(join(folder, `f${at}`), "ab");
  const bin = scratchDir();
  const real = Bun.which("stat") ?? "";
  writeFileSync(join(bin, "stat"), `#!/bin/sh\necho x >> '${bin}/ran'\nexec '${real}' "$@"\n`);
  chmodSync(join(bin, "stat"), 0o755);
  const before = process.env["PATH"];
  process.env["PATH"] = `${bin}:${before ?? ""}`;

  const listed = rawOf(await box.invoke("fs.list", { path: folder, limit: 10 }));
  process.env["PATH"] = before;

  expect(listed).toMatchObject({ truncated: true });
  expect(rawOf(Array.from(Object(listed["entries"]))[0])).toMatchObject({
    name: "f0",
    sizeBytes: 2,
  });
  expect(existsSync(join(bin, "ran"))).toBe(true);
  expect(readFileSync(join(bin, "ran"), "utf8").split("x").length - 1).toBeLessThan(5);
});

test("output cut on either stream is said", async () => {
  const { box } = await boxed({ stdoutBytes: 10 });

  const cut = rawOf(await box.invoke("exec.command", { cwd: "/", command: "echo 0123456789abc" }));
  const whole = rawOf(await box.invoke("exec.command", { cwd: "/", command: "echo 0" }));

  expect([cut["truncated"], "truncated" in whole]).toEqual([true, false]);
});
