import { describe, expect, test } from "bun:test";
import { auditCallOf, mcpCallOf } from "./audit-call.ts";
import { argvWords, commandHead, MAX_WORD, optionWord, REDACTED } from "./command-head.ts";
import { shellWords } from "./shell-words.ts";

const R = REDACTED;
const SECRET = "s3cr3t-Canary";
const head = (line: string) => commandHead(shellWords(line));

describe("shellWords splits a line as the shell does", () => {
  test("a quoted value with spaces is one word, its quotes kept as written", () => {
    expect(shellWords(`export PASS="a b ${SECRET}" && go`).map((word) => word.raw)).toEqual([
      "export",
      `PASS="a b ${SECRET}"`,
      "&&",
      "go",
    ]);
  });

  test("escapes, single quotes and operators without spaces", () => {
    expect(shellWords(`a\\ b 'c d'|e;f`).map((word) => word.text)).toEqual(["a b", "c d", "|", "e", ";", "f"]);
  });

  test("a quote never closed takes the rest of the line", () => {
    expect(shellWords(`X="${SECRET} more words`)).toHaveLength(1);
  });
});

describe("optionWord keeps an option's name and drops any value attached to it", () => {
  const cases: readonly (readonly [string, string | undefined])[] = [
    ["--verbose", "--verbose"],
    [`--password=${SECRET}`, `--password=${R}`],
    ["-u", "-u"],
    [`-uuser:${SECRET}`, `-u${R}`],
    [`-p${SECRET}`, `-p${R}`],
    ["-la", `-l${R}`],
    ["--", "--"],
    ["-", undefined],
    ["plain", undefined],
  ];
  for (const [word, kept] of cases) test(word, () => expect(optionWord(word)).toBe(kept));
});

describe("commandHead keeps metadata and redacts every other word", () => {
  test("a program's positional words are payload", () => {
    expect(commandHead(argvWords(["curl", "-H", `Authorization: Bearer ${SECRET}`]))).toEqual(["curl", "-H", R]);
    expect(head(`ls -la /srv/${SECRET}`)).toEqual(["ls", `-l${R}`, R]);
  });
  test("a listed program's subcommand is metadata, the words after it are not", () => {
    expect(head(`git push https://me:${SECRET}@example.invalid`)).toEqual(["git", "push", R]);
    expect(head(`sudo systemctl restart ${SECRET}`)).toEqual(["sudo", "systemctl", "restart"]);
  });
  test("an assignment keeps its name, whole however it is quoted", () => {
    expect(head(`PASS='a b ${SECRET}' make build`)).toEqual([`PASS=${R}`, "make", "build"]);
    expect(head(`env TOKEN="x ${SECRET}" ./deploy`)).toEqual(["env", `TOKEN=${R}`, "./deploy"]);
  });
  test("operators start a new command", () => {
    expect(head(`cd ${SECRET} && git status`)).toEqual(["cd", R, "&&"]);
  });
  test("a kept word is cut and backstopped", () => {
    expect(commandHead(argvWords(["a".repeat(500)]))[0]).toHaveLength(MAX_WORD);
    expect(commandHead(argvWords([`ghp_${SECRET}x`]))).toEqual([R]);
  });
});

describe("auditCallOf copies only named fields", () => {
  test("an exec keeps its head, argc and cwd; env and input never", () => {
    expect(
      auditCallOf("machine.exec", {
        argv: ["ls", "-l", "/srv", SECRET],
        cwd: "/srv",
        env: { K: SECRET },
        input: SECRET,
      }),
    ).toEqual({ op: "exec", argv: ["ls", "-l", R], argc: 4, cwd: "/srv" });
  });
  test("a shell line is split as the shell splits it, and marked", () => {
    expect(auditCallOf("terminal.run", { line: `PASS="${SECRET} x" make  build`, on: "studio" })).toEqual({
      op: "spawn",
      argv: [`PASS=${R}`, "make", "build"],
      argc: 3,
      shell: true,
      on: "studio",
    });
  });
  test("a put in pieces is kept once, with its terminal; its pieces name neither", () => {
    const begin = { terminal: "t1", name: SECRET, bytes: 9, transfer: "ab".repeat(16) };
    expect(auditCallOf("terminal.put_begin", begin)).toEqual({ op: "input", terminal: "t1" });
    expect(auditCallOf("terminal.put_chunk", { transfer: begin.transfer, offset: 0, data: SECRET })).toBeUndefined();
  });
  test("file and input calls keep where, never what", () => {
    expect(auditCallOf("file.write", { path: "/tmp/a", data: SECRET })).toEqual({ op: "file-write", path: "/tmp/a" });
    expect(auditCallOf("terminal.put", { terminal: "t1", data: SECRET, name: "x" })).toEqual({
      op: "input",
      terminal: "t1",
    });
  });
  test("a method the log does not keep is not a call", () => {
    expect(auditCallOf("terminal.list", {})).toBeUndefined();
    expect(auditCallOf(42, {})).toBeUndefined();
  });
});

describe("mcpCallOf keeps each verb's metadata positions only", () => {
  const cases: readonly (readonly [readonly string[], object])[] = [
    [["send", "t3", SECRET], { argv: ["send", "t3", R] }],
    [["send", "--on", "studio", "t3", SECRET], { argv: ["send", "t3", R], on: "studio" }],
    [["keys", "t3", SECRET, "Enter"], { argv: ["keys", "t3", R] }],
    [["exec", `curl -uuser:${SECRET} https://x`], { argv: ["exec", "curl", `-u${R}`], shell: true }],
    [["exec", "--on", "studio", "mysql", `-p${SECRET}`], { argv: ["exec", "mysql", `-p${R}`], on: "studio" }],
    [["run", "--name", SECRET, "--", "git", "status"], { argv: ["run", "git", "status"] }],
    [["file", "read", "/srv/a.txt", SECRET], { argv: ["file", "read", "/srv/a.txt"] }],
    [["doc", "set", "notes", SECRET], { argv: ["doc", "set", "notes"] }],
    [["mesh", "rename", SECRET], { argv: ["mesh", "rename", R] }],
    [[SECRET, "x"], { argv: [R] }],
  ];
  for (const [args, kept] of cases) {
    test(args.join(" "), () => {
      expect(mcpCallOf(args)).toEqual({ op: "mcp", ...kept, argc: args.length });
      expect(JSON.stringify(mcpCallOf(args))).not.toContain(SECRET);
    });
  }
});
