import { describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { installScript, joinScript } from "../src/remote-scripts.ts";
import { executable } from "./support/remote-box.ts";
import { onCleanUp, scratchDir } from "./support/scratch.ts";

const SHELLS = ["/bin/dash", "/bin/bash"].filter((shell) => Bun.file(shell).size > 0);
const TOOLS = ["sed", "tr", "head", "mktemp", "rm", "cat", "sleep", "ps", "awk"];

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// A remote whose `doriface-host mesh join` hangs after it read the link, as a join does while it
// waits for the inviting host; it prints "ready" once it runs.
const hangingRemote = () => {
  const home = scratchDir();
  const [bin, tmp] = [join(home, "bin"), join(home, "tmp")];
  const state = join(home, ".local", "state", "doriface-host");
  for (const dir of [bin, tmp, state, join(home, ".local", "bin")])
    mkdirSync(dir, { recursive: true });
  writeFileSync(join(state, "host-keys.json"), "{}");
  for (const tool of TOOLS) symlinkSync(Bun.which(tool) ?? `/bin/${tool}`, join(bin, tool));
  executable(
    join(home, ".local", "bin", "doriface-host"),
    [
      'if [ "$2" = status ]; then exit 1; fi',
      'sleep 31 & echo $! > "$HOME/grandchild-pid"',
      'echo $$ > "$HOME/host-pid"',
      "echo ready",
      "wait",
    ].join("\n"),
  );
  return { home, bin, tmp };
};

// Gone, or a zombie its new parent has not reaped yet: either way it runs no more.
const gone = async (pid: number): Promise<boolean> => {
  if (!alive(pid)) return true;
  const ps = Bun.spawn(["ps", "-o", "stat=", "-p", String(pid)], {
    stdout: "pipe",
    stderr: "ignore",
  });
  const [stat] = await Promise.all([new Response(ps.stdout).text(), ps.exited]);
  // No line at all: it was reaped between the two looks.
  return stat.trim() === "" || stat.trim().startsWith("Z");
};

const startJoin = async (shell: string) => {
  const remote = hangingRemote();
  const child = Bun.spawn([shell, "-c", joinScript()], {
    env: { HOME: remote.home, PATH: remote.bin, TMPDIR: remote.tmp, DORIFACE_REMOTE_PY: "none" },
    stdin: new Blob(["doriface://pair#p=secret\n"]),
    stdout: "pipe",
    stderr: "ignore",
  });
  onCleanUp(() => {
    if (alive(child.pid)) process.kill(child.pid, "SIGKILL");
  });
  const reader = child.stdout.getReader();
  let said = "";
  while (!said.includes("ready")) {
    const chunk = await reader.read();
    if (chunk.done) break;
    said += Buffer.from(chunk.value).toString();
  }
  const [hostPid, grandchildPid] = ["host-pid", "grandchild-pid"].map((name) =>
    Number(readFileSync(join(remote.home, name), "utf8")),
  );
  // A pid file that holds anything but a real pid would make every check below pass by itself.
  for (const pid of [hostPid, grandchildPid]) {
    if (pid === undefined || !Number.isInteger(pid) || pid <= 1)
      throw new Error(`the fake host recorded no usable pid: ${String(pid)}`);
  }
  onCleanUp(() => {
    for (const pid of [hostPid, grandchildPid])
      if (pid !== undefined && pid > 1 && alive(pid)) process.kill(pid, "SIGKILL");
  });
  // The join command holds the script's stdout, so the stream ends only once it is gone too.
  const outputClosed = async (): Promise<void> => {
    while (!(await reader.read()).done);
  };
  return { remote, child, hostPid: hostPid ?? 0, grandchildPid: grandchildPid ?? 0, outputClosed };
};

// A remote with no host, whose curl hangs mid-download; it says "ready" on stderr once it runs.
const downloadingRemote = () => {
  const home = scratchDir();
  const [bin, tmp] = [join(home, "bin"), join(home, "tmp")];
  for (const dir of [bin, tmp]) mkdirSync(dir, { recursive: true });
  for (const tool of TOOLS) symlinkSync(Bun.which(tool) ?? `/bin/${tool}`, join(bin, tool));
  executable(join(bin, "curl"), 'echo $$ > "$HOME/curl-pid"\necho ready >&2\nexec sleep 30');
  return { home, bin, tmp };
};

describe("the install script under a signal", () => {
  test.each(SHELLS)(
    "%s ended by SIGTERM mid-download removes the installer file and stops the download",
    async (shell) => {
      const remote = downloadingRemote();
      const child = Bun.spawn([shell, "-c", installScript()], {
        env: {
          HOME: remote.home,
          PATH: remote.bin,
          TMPDIR: remote.tmp,
          DORIFACE_REMOTE_PY: "none",
        },
        stdin: new Blob(["doriface://pair#p=secret\n"]),
        stdout: "ignore",
        stderr: "pipe",
      });
      onCleanUp(() => {
        if (alive(child.pid)) process.kill(child.pid, "SIGKILL");
      });
      const reader = child.stderr.getReader();
      let said = "";
      while (!said.includes("ready")) {
        const chunk = await reader.read();
        if (chunk.done) break;
        said += Buffer.from(chunk.value).toString();
      }
      const curlPid = Number(readFileSync(join(remote.home, "curl-pid"), "utf8"));
      if (!Number.isInteger(curlPid) || curlPid <= 1)
        throw new Error("the fake curl recorded no pid");
      onCleanUp(() => {
        if (alive(curlPid)) process.kill(curlPid, "SIGKILL");
      });
      const during = readdirSync(remote.tmp).length;

      child.kill("SIGTERM");
      const code = await child.exited;
      // curl holds the script's stderr, so the stream ends only once it is gone too.
      while (!(await reader.read()).done);

      expect(during).toBe(1);
      expect(code).toBe(143);
      expect(readdirSync(remote.tmp)).toEqual([]);
      expect(await gone(curlPid)).toBe(true);
    },
  );
});

describe("the join script under a signal", () => {
  test.each(SHELLS)(
    "%s ended by SIGTERM mid-join stops the join and everything it started",
    async (shell) => {
      const { child, hostPid, grandchildPid, outputClosed } = await startJoin(shell);

      child.kill("SIGTERM");
      const code = await child.exited;
      await outputClosed();

      expect(code).not.toBe(0);
      expect(await gone(hostPid)).toBe(true);
      expect(await gone(grandchildPid)).toBe(true);
    },
  );

  test.each(SHELLS)(
    "%s killed outright mid-join leaves the link in no file: it never wrote one",
    async (shell) => {
      const { remote, child } = await startJoin(shell);
      const whileJoining = readdirSync(remote.tmp);

      child.kill("SIGKILL");
      await child.exited;

      expect(whileJoining).toEqual([]);
      expect(readdirSync(remote.tmp)).toEqual([]);
    },
  );
});
