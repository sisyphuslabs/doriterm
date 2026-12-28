import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, watch, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { controlSocketPathLimit, controlSocketPathProblem, NO_HOST_LINE } from "../../host/src/control-socket-path.ts";
import { listenControl } from "../../host/src/control.ts";
import { stateDirWithSocketLength } from "../../host/src/testing/socket-path.ts";
import { requestRunningHost } from "../src/main/running-host.ts";

/** Only Windows asks through the host's program. */
const UNUSED = { file: "never-started", args: [] };

const bases: string[] = [];
afterEach(() => {
  for (const base of bases.splice(0)) rmSync(base, { recursive: true, force: true });
});

describe("asking a running host over its control socket", () => {
  test("a state folder whose socket path is too long names the limit and remedy instead of no host (#5390)", async () => {
    const limit = controlSocketPathLimit();
    if (limit === undefined) return;
    const long = stateDirWithSocketLength(limit + 1);
    bases.push(long.base);
    const reply = await requestRunningHost(long.dir, { op: "pair-state" }, UNUSED);
    const problem = controlSocketPathProblem(long.dir);
    if (problem === undefined) throw new Error("expected a socket path problem");
    expect(reply).toEqual({ kind: "unavailable", reason: problem.message });
  });

  test("at the limit a missing host still reads as no host, as it does today", async () => {
    const limit = controlSocketPathLimit();
    if (limit === undefined) return;
    const at = stateDirWithSocketLength(limit);
    bases.push(at.base);
    await expect(requestRunningHost(at.dir, { op: "pair-state" }, UNUSED)).resolves.toEqual({ kind: "no-host" });
  });
});

const folder = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "dd-5370-"));
  bases.push(dir);
  return dir;
};
/** The host's program from source, which carries the question on Windows. */
const PROGRAM = { file: process.execPath, args: [join(import.meta.dir, "..", "..", "host", "src", "cli.ts")] };

test.each(["linux", "win32"] as const)(
  "on %s the digits of a join are shown, and the join goes on",
  async (platform) => {
    const dir = folder();
    const host = listenControl(dir, async (_request, _closed, confirm) => ({ confirmed: await confirm("123 456") }));
    const shown: string[] = [];
    const request = { op: "mesh-join", target: "a-link", yes: true };
    const show = (digits: string): void => void shown.push(digits);
    try {
      expect(await requestRunningHost(dir, { ...request, ask: true }, PROGRAM, undefined, platform, show)).toEqual({
        kind: "ok",
        result: { confirmed: true },
      });
      expect(await requestRunningHost(dir, request, PROGRAM, undefined, platform)).toMatchObject({
        result: { confirmed: false },
      });
      expect(shown).toEqual(["123 456"]);
    } finally {
      host.stop();
    }
  },
);

/** A stand-in for the program: `body` runs with the request line and the arguments it was given. */
const standIn = (dir: string, body: string) => {
  const file = join(dir, "stand-in.ts");
  writeFileSync(
    file,
    `const { value } = await Bun.stdin.stream().getReader().read();
     const line = new TextDecoder().decode(value).trimEnd(); const args = process.argv.slice(2);
     ${body}`,
  );
  return { file: process.execPath, args: [file] };
};
const ask = (dir: string, command: { file: string; args: readonly string[] }, timeoutMs?: number) =>
  requestRunningHost(dir, { op: "mesh-join", link: "a-secret" }, command, timeoutMs, "win32");

describe("asking a running host on Windows, through the bundled host's program (#5370)", () => {
  test("the request travels on stdin alone, and the reply is the host's", async () => {
    const dir = folder();
    const command = standIn(dir, `console.log(JSON.stringify({ ok: true, result: { line: JSON.parse(line), args } }))`);
    expect(await ask(dir, command)).toEqual({
      kind: "ok",
      result: { line: { op: "mesh-join", link: "a-secret" }, args: ["control-request", dir] },
    });
  });

  test("a real host answers through the real command, and none reads as no host", async () => {
    const dir = folder();
    const command = { file: process.execPath, args: [join(import.meta.dir, "..", "..", "host", "src", "cli.ts")] };
    expect(await requestRunningHost(dir, { op: "pair-state" }, command, undefined, "win32")).toEqual({
      kind: "no-host",
    });
    const listener = listenControl(dir, (request) => Promise.resolve({ asked: request.op }));
    const reply = await requestRunningHost(dir, { op: "pair-state" }, command, undefined, "win32");
    listener.stop();
    expect(reply).toEqual({ kind: "ok", result: { asked: "pair-state" } });
  });

  test("no host only when the program says that nobody listens", async () => {
    const dir = folder();
    expect(await ask(dir, standIn(dir, `console.log(${JSON.stringify(NO_HOST_LINE)})`))).toEqual({ kind: "no-host" });
  });

  test.each([
    ["refuses", `console.log('{"ok":false,"error":"refused: another user"}')`, "error"],
    ["fails", `console.error("no such socket"); process.exit(1)`, "unavailable"],
    ["prints nothing", "process.exit(0)", "unavailable"],
    ["prints what is no answer", `console.log("hello")`, "unavailable"],
    ["prints too much", `process.stdout.write("x".repeat(3 * 1024 * 1024)); await Bun.sleep(60_000)`, "unavailable"],
  ])("a program that %s never reads as no host", async (_what, body, kind) => {
    const dir = folder();
    expect(await ask(dir, standIn(dir, body))).toMatchObject({ kind });
  });

  test("a failure is told in the program's own words, and one that cannot start is named", async () => {
    const dir = folder();
    const failed = await ask(dir, standIn(dir, `console.error("no such socket"); process.exit(1)`));
    expect(failed).toMatchObject({ reason: expect.stringContaining("no such socket") });
    const missing = await ask(dir, { file: join(dir, "missing-program"), args: [] });
    expect(missing).toMatchObject({ kind: "unavailable", reason: expect.stringContaining("ENOENT") });
  });

  test("a silent program is ended at the time limit", async () => {
    const dir = folder();
    const ended = join(dir, "ended");
    const written = Promise.withResolvers<void>();
    const watching = watch(dir, () => void (existsSync(ended) && written.resolve()));
    const command = standIn(
      dir,
      `process.on("SIGTERM", () => { require("node:fs").writeFileSync(${JSON.stringify(ended)}, ""); process.exit(0); }); await Bun.sleep(60_000)`,
    );
    expect(await ask(dir, command, 1_500)).toEqual({
      kind: "unavailable",
      reason: "This computer's host did not answer in time.",
      hostUnknown: true,
    });
    if (!existsSync(ended)) await written.promise;
    watching.close();
  });
});
