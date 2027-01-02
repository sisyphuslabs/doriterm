import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ownLineOptions, sshConfigOf } from "./ssh-line.ts";

// With this computer's own ssh. The workflow old-openssh.yml runs the same tests with OpenSSH 8.4, where CheckHostIP is on
// unless somebody turns it off; from 8.5 on it is off.
const ssh = Bun.which("ssh");

/** Whether a line over ssh to `box` goes through the host's own program, with these files for the person and the computer. */
async function ownLine(person: string, computer = ""): Promise<boolean> {
  const dir = mkdtempSync(join(tmpdir(), "ssh-set-"));
  try {
    const files = [join(dir, "person"), join(dir, "computer")];
    writeFileSync(files[0] ?? "", person.replaceAll("@dir@", dir));
    writeFileSync(files[1] ?? "", computer);
    mkdirSync(join(dir, "more"));
    writeFileSync(join(dir, "more", "checks"), "CheckHostIP yes\n");
    // ssh alone reads one file with -F: the two that it reads by itself are included in one.
    const both = join(dir, "both");
    writeFileSync(both, files.map((file) => `Include ${file}\n`).join(""));
    const config = await sshConfigOf(["--", "box"], new AbortController().signal, {
      ssh: [ssh ?? "ssh", "-F", both],
      files,
    });
    return ownLineOptions(config, "/host", "linux") !== null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

for (const [what, person, computer] of [
  ["nothing", ""],
  ["a name for the machine", "Host box\n  HostName real.lan\n  User me\n"],
  ["no check, by hand", "CheckHostIP no\n"],
  ["a check for another machine", "Host other\n  CheckHostIP yes\n"],
  ["no check, before one for all", "Host box\n  CheckHostIP no\nHost *\n  CheckHostIP yes\n"],
  ["the person's no, before the computer's yes", "CheckHostIP no\n", "CheckHostIP yes\n"],
] as const)
  test.skipIf(ssh === null)(
    `ssh's settings have ${what}: the line can be cut off, whatever ssh's own default is (#5322)`,
    async () => {
      expect(await ownLine(person, computer)).toBe(true);
    },
  );

for (const [what, person, computer] of [
  ["for this machine", "Host box\n  CheckHostIP yes\n"],
  ["for all", "checkhostip=yes\n"],
  ["for its real name", "Host box\n  HostName real.lan\nMatch host real.lan\n  CheckHostIP yes\n"],
  ["when a command says so", "Match host box exec true\n  CheckHostIP yes\n"],
  ["in ssh's final reading", "Match final host box\n  CheckHostIP yes\n"],
  ["in an included file", "Include @dir@/more/*\n"],
  ["for the whole computer", "Host box\n  User me\n", "CheckHostIP yes\n"],
] as const)
  test.skipIf(ssh === null)(`a check of the address that somebody asked for, ${what}, stays (#5322)`, async () => {
    expect(await ownLine(person, computer)).toBe(false);
  });

test.skipIf(ssh === null)(
  "a check that is on stays when ssh cannot be asked once more, and the line still opens (#5322)",
  async () => {
    const before = process.env["TMPDIR"];
    const dir = mkdtempSync(join(tmpdir(), "ssh-set-"));
    try {
      writeFileSync(join(dir, "set"), "CheckHostIP yes\n");
      process.env["TMPDIR"] = join(dir, "gone");
      const config = await sshConfigOf(["--", "box"], new AbortController().signal, {
        ssh: [ssh ?? "ssh", "-F", join(dir, "set")],
      });
      expect(config).toMatch(/^checkhostip yes$/m);
    } finally {
      if (before === undefined) delete process.env["TMPDIR"];
      else process.env["TMPDIR"] = before;
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
