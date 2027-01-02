import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ownLineOptions, readSshConfig } from "./ssh-line.ts";

const PLAIN = "addressfamily any\ncontrolmaster false\nproxyusefdpass no\nhostname box\n";
for (const [what, more] of [
  ["a jump", "proxyjump a@b"],
  ["a command", "proxycommand nc %h %p"],
  ["one shared connection", "controlmaster auto\ncontrolpath /tmp/x"],
  ["one shared by path alone", "controlpath /tmp/x"],
  ["an address family", "addressfamily inet6"],
  ["an address to connect from", "bindaddress 10.0.0.9"],
  ["an interface to connect from", "bindinterface tun0"],
  ["names to complete", "canonicalizehostname true"],
  ["names to complete, always", "canonicalizehostname always"],
  ["a check of the address", "checkhostip yes"],
] as const)
  test(`a person's own ssh configuration names ${what}: it is left alone (#5322)`, () => {
    expect(ownLineOptions(`${PLAIN}${more}\n`, "/bin/host", "linux")).toBeNull();
  });

test("any other goes through the host's own program, whatever its path holds (#5322)", () => {
  expect(ownLineOptions(PLAIN, "/a b/50%'s/host", "linux")).toEqual([
    "-o",
    "ProxyCommand='/a b/50%%'\\''s/host' ssh-line %h %p",
  ]);
  const unset = "controlpath none\nproxyjump none\ncanonicalizehostname false\ncheckhostip no\n";
  expect(ownLineOptions(`${PLAIN}${unset}`, "/host", "linux")).not.toBeNull();
});

test("a system that cannot cut a silent line off keeps ssh as it was (#5322)", () => {
  // Windows has such a setting too; that it cuts a silent line off is not shown yet.
  expect(
    ["win32", "linux", "darwin"].map((each) => ownLineOptions(PLAIN, "/host", each as NodeJS.Platform) === null),
  ).toEqual([true, false, false]);
});

const own = (hostname: string): boolean => ownLineOptions(`hostname ${hostname}\n`, "/host", "linux") !== null;
const left = async (config: Promise<string>): Promise<boolean> =>
  ownLineOptions(`${PLAIN}${await config}`, "/host", "linux") === null;

test("only plain host names go through the host's own program (#5322)", () => {
  expect(["box", "build-1.lan", "my_box", "10.0.0.7", "2001:db8::7"].map(own)).toEqual([true, true, true, true, true]);
  expect(["", "a b", "a;b", "a$b", "a'b", "fe80::1%eth0"].map(own)).toEqual([false, false, false, false, false, false]);
  expect(ownLineOptions("addressfamily any\n", "/host", "linux")).toBeNull();
});

test("a configuration that ssh cannot say, or not in time, or that nobody waits for any more, is one to leave alone (#5322)", async () => {
  const never = new AbortController().signal;
  expect(await left(readSshConfig(["sh", "-c", "echo user me"], never))).toBe(false);
  expect(await left(readSshConfig(["sh", "-c", "echo user me; exit 1"], never))).toBe(true);
  expect(await left(readSshConfig(["/no/such/ssh"], never))).toBe(true);
  expect(await left(readSshConfig(["sleep", "600"], never, 50))).toBe(true);
  expect(await left(readSshConfig(["sleep", "600"], AbortSignal.abort(), 600_000))).toBe(true);
  const gone = new AbortController();
  const asked = readSshConfig(["sleep", "600"], gone.signal, 600_000);
  gone.abort();
  expect(await left(asked)).toBe(true);
});

test("a command that the configuration runs ends with ssh (#5322)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ssh-config-"));
  const gone = new AbortController();
  try {
    const script = `sleep 600 & echo $! > '${dir}/new'; mv '${dir}/new' '${dir}/pid'; wait`;
    const asked = readSshConfig(["sh", "-c", script], gone.signal, 600_000);
    const pid = async (): Promise<number> => {
      if (existsSync(join(dir, "pid"))) return Number(readFileSync(join(dir, "pid"), "utf8"));
      await Bun.sleep(5);
      return pid();
    };
    const command = await pid();
    expect(process.kill(command, 0)).toBe(true);
    gone.abort();
    await asked;
    const ended = async (): Promise<void> => {
      try {
        process.kill(command, 0);
      } catch {
        return;
      }
      await Bun.sleep(5);
      return ended();
    };
    await ended();
  } finally {
    gone.abort();
    rmSync(dir, { recursive: true, force: true });
  }
});
