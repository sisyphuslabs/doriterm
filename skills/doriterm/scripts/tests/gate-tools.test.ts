import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { count, parseJson, rawOf, text } from "../src/json.ts";
import { missingCalls } from "../tools/check-docs.ts";
import { codeLines } from "../tools/check-loc.ts";
import { pidsFromPs, sessionFromStat } from "../tools/process-sessions.ts";
import { fakePeer } from "./support/fake-peer.ts";
import { scratchDir } from "./support/scratch.ts";

const ROOT = join(import.meta.dir, "..");

const CASE = 'import { expect, test } from "bun:test";\n';
const LEAKS: Readonly<Record<string, { readonly body: string; readonly left: string }>> = {
  "a file in the temp folder": {
    body: 'import { writeFileSync } from "node:fs";\nimport { tmpdir } from "node:os";\ntest("x", () => { writeFileSync(tmpdir() + "/left-behind", "x"); expect(1).toBe(1); });',
    left: "temp: ",
  },
  "a file in the home folder": {
    body: 'import { writeFileSync } from "node:fs";\ntest("x", () => { writeFileSync(process.env["HOME"] + "/.left", "x"); expect(1).toBe(1); });',
    left: "home: ",
  },
  "a child it did not detach": {
    body: 'import { writeFileSync } from "node:fs";\ntest("x", () => { const child = Bun.spawn(["sleep", "30"], { stdio: ["ignore", "ignore", "ignore"] }); writeFileSync(process.env["LEAK_PID"] ?? "", String(child.pid)); expect(1).toBe(1); });',
    left: "a process the test run started is still alive",
  },
  "a detached child it reported": {
    body: 'import { appendFileSync, writeFileSync } from "node:fs";\ntest("x", () => { const child = Bun.spawn(["sleep", "30"], { detached: true, stdio: ["ignore", "ignore", "ignore"] }); appendFileSync(process.env["DORITERM_TEST_PGIDS"] ?? "", child.pid + "\\n"); writeFileSync(process.env["LEAK_PID"] ?? "", String(child.pid)); expect(1).toBe(1); });',
    left: "a process group a test started is still alive",
  },
};

// A test that tells the peer at GATE_PEER who runs it and where the gate keeps its folders, then
// never ends, so the gate can be interrupted while it runs.
const SLOW = [
  'import { dirname } from "node:path";',
  'test("x", async () => {',
  '  const peer = await Bun.connect({ unix: process.env["GATE_PEER"] ?? "", socket: { data() {} } });',
  '  const ledger = dirname(process.env["DORITERM_TEST_PGIDS"] ?? "");',
  '  const sockets = process.env["DORITERM_TEST_SOCKETS"];',
  '  peer.write(JSON.stringify({ pid: process.pid, sockets, ledger }) + "\\n");',
  "  await new Promise(() => {});",
  "  expect(1).toBe(1);",
  "}, 600000);",
].join("\n");

// `set -m` gives the background sleep a group of its own; its session stays the run's.
const SESSION_LEAK = [
  'import { writeFileSync } from "node:fs";',
  'test("x", async () => {',
  '  const sh = Bun.spawn(["sh", "-c", "set -m; sleep 30 >/dev/null 2>&1 & echo $!"], { stdout: "pipe" });',
  "  const pid = (await new Response(sh.stdout).text()).trim();",
  '  writeFileSync(process.env["LEAK_PID"] ?? "", pid);',
  '  expect(pid).not.toBe("");',
  "});",
].join("\n");

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const groupAlive = (pgid: number): boolean => alive(-pgid);

// A pid of 0 or 1 would signal this whole process group or init, so only a real child is ended.
const endLeak = (pid: number): void => {
  if (Number.isInteger(pid) && pid > 1 && alive(pid)) process.kill(pid, "SIGKILL");
};

const startGate = (body: string, env: Readonly<Record<string, string>> = {}) => {
  const dir = scratchDir();
  writeFileSync(join(dir, "case.test.ts"), CASE + body);
  const pidFile = join(dir, "leak-pid");
  const gate = Bun.spawn(["bun", join(ROOT, "tools", "test-clean.ts"), "./case.test.ts"], {
    cwd: dir,
    env: { ...process.env, ...env, LEAK_PID: pidFile },
    stdout: "ignore",
    stderr: "pipe",
  });
  return { gate, pidFile };
};

const gateOn = async (body: string) => {
  const { gate, pidFile } = startGate(body);
  const [said, code] = await Promise.all([new Response(gate.stderr).text(), gate.exited]);
  // End the child the fixture left behind now, before its pid can be reused on the host.
  endLeak(existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8")) : 0);
  return { code, said };
};

describe("the test gate", () => {
  test("a run that leaves nothing behind passes", async () => {
    const { code } = await gateOn('test("x", () => { expect(1).toBe(1); });');

    expect(code).toBe(0);
  });

  test.each(Object.entries(LEAKS))(
    "a run that leaves %s behind fails and says what",
    async (_, leak) => {
      const { code, said } = await gateOn(leak.body);

      expect(said).toContain(leak.left);
      expect(code).toBe(1);
    },
  );

  test("a background child that took its own group but kept the run's session fails the run", async () => {
    const { code, said } = await gateOn(SESSION_LEAK);

    expect(said).toContain("a process is still alive in the test run's session");
    expect(code).toBe(1);
  });

  test("a process listing that failed is an error, not an empty session", () => {
    expect(pidsFromPs(0, "  12\n 345\n\n", "")).toEqual([12, 345]);
    expect(() => pidsFromPs(1, "", "ps: sess: keyword not found")).toThrow(
      "ps exited 1, so the session check cannot run: ps: sess: keyword not found",
    );
  });

  test("the session is read from a stat line whose command name holds spaces and brackets", () => {
    expect(sessionFromStat("41 (a b) c) S 1 41 77 0 -1")).toBe(77);
    expect(sessionFromStat("41 (sh)")).toBeUndefined();
  });

  test("Ctrl-C on the gate ends the test run's group and removes the gate's folders", async () => {
    const peer = fakePeer(() => undefined);
    const { gate } = startGate(SLOW, { GATE_PEER: peer.path });
    const run = rawOf(parseJson(await peer.request));
    const pid = count(run, "pid") ?? 0;
    const folders = [text(run, "sockets") ?? "", text(run, "ledger") ?? ""];

    process.kill(gate.pid, "SIGINT");
    const code = await gate.exited;
    const runAlive = pid > 1 && groupAlive(pid);
    const left = folders.filter((folder) => folder !== "" && existsSync(folder));
    if (runAlive) process.kill(-pid, "SIGKILL");
    for (const folder of left) rmSync(folder, { recursive: true, force: true });
    peer.stop();

    expect({ runAlive, left }).toEqual({ runAlive: false, left: [] });
    expect(code).not.toBe(0);
  });
});

describe("counting code lines", () => {
  test("multibyte text does not move comment boundaries or merge code on separate lines", () => {
    expect(codeLines('const label = "한글 🎯"; /* first\nsecond */ const other = 2;\n// 삼')).toBe(
      2,
    );
  });

  test("a syntax error cannot lower the measured line count", () => {
    expect(() => codeLines("const missing = ;")).toThrow();
  });

  test("only blank lines and comments are left out", () => {
    const source = [
      "// a comment",
      "",
      "/* a block",
      "   still the block */ const afterBlock = 1;",
      "const text = `",
      "// inside a template, so code",
      "`;",
      'const url = "http://x"; // trailing comment',
      "/* alone */",
    ].join("\n");

    expect(codeLines(source)).toBe(5);
  });

  test("code after a comment on its line still counts toward the limit", () => {
    const source = Array.from({ length: 300 }, (_, n) => `/* */ export const v${n} = ${n};`).join(
      "\n",
    );

    expect(codeLines(source)).toBe(300);
  });

  test("a regex literal is code, whatever slashes, stars or quotes it holds", () => {
    const body = Array.from({ length: 300 }, (_, n) => `export const v${n} = ${n};`).join("\n");

    expect(codeLines(`const trim = (s: string) => s.replace(/^\\/*/, "");\n${body}`)).toBe(301);
    expect(codeLines('const q = /"/;\n// one\n// two\nconst z = 1;')).toBe(2);
    expect(codeLines("const r = a / b / c;\n/* x */\nconst y = [/[/]/, x];\n// c")).toBe(2);
    expect(codeLines(`if (s) /\\/*/.test(s);\n${body}`)).toBe(301);
    expect(codeLines('if (ok) /"/.test(s);\n// one\n// two\nconst z = 1;')).toBe(2);
    expect(codeLines("/** a doc\n * comment\n */\nexport const a = 1;")).toBe(1);
  });

  test("a template inside a template's expression ends where it should", () => {
    const source = 'const t = `a ${`b ${"}"} c`} d`;\n/* x\n y */\nconst z = 1;';

    expect(codeLines(source)).toBe(2);
    expect(codeLines("const u = `a ${x} // still text\n/* still text */\n`;")).toBe(3);
  });
});

describe("checking the calls a document names", () => {
  const receivers = { dt: { mesh: { status: () => undefined }, hc: { call: 1, callAny: 1 } } };

  test("a call that exists passes; a misspelt, inherited or unknown one is named", () => {
    const doc = [
      "Call `dt.mesh.status()` first.",
      "Then `dt.mesh.staus()`, `dt.mesh.toString()` and `helper.run(1)`.",
      "Prose such as dt.mesh.nothing() outside code is not read, nor is `host.sock`.",
      "```js\nawait dt.hc.callAny('x')\nconsole.log(process.env.HOME)\n```",
    ].join("\n");

    expect(missingCalls(doc, receivers, ["x"])).toEqual([
      "dt.mesh.staus",
      "dt.mesh.toString",
      "helper.run( on an unknown receiver",
    ]);
  });

  test("optional chains, bracket access, broken chains and hc method names are read too", () => {
    const doc = [
      "`dt?.mesh?.nope()`",
      '`dt["mesh"].nope2()`',
      "```js\nawait dt.mesh\n  .nope3()\n```",
      "`dt.hc.call(\"terminal.nope\")` and `dt.hc.callAny('terminal.run')`",
    ].join("\n");

    expect(missingCalls(doc, receivers, ["terminal.run"])).toEqual([
      "dt.mesh.nope",
      "dt.mesh.nope2",
      "dt.mesh.nope3",
      'dt.hc.call("terminal.nope") names no hc method',
    ]);
  });
});
