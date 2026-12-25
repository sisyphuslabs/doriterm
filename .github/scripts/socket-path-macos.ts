// Run on macOS (temporary check for #5390): compares the desktop app's message with the host's log at a control socket
// path of 104 and 105 characters, and checks that no host at 104 still reads as no-host.
import { rmSync } from "node:fs";
import { controlSocketPathProblem } from "../../apps/host/src/control-socket-path.ts";
import { stateDirWithSocketLength } from "../../apps/host/src/testing/socket-path.ts";
import { requestRunningHost } from "../../apps/desktop/src/main/running-host.ts";

const configured = process.env["HC_BIN"];
if (configured === undefined || configured === "") throw new Error("HC_BIN must point at hc 0.1.22");
const hc: string = configured;

interface HostRun {
  readonly lines: string[];
  stop(): Promise<void>;
}

async function startHost(stateDir: string): Promise<HostRun> {
  const child = Bun.spawn(
    [
      process.execPath,
      "apps/host/src/cli.ts",
      "--state-dir",
      stateDir,
      "--listen",
      "127.0.0.1:0",
      "--no-relay",
      "--hc",
      hc,
    ],
    { stdin: "ignore", stdout: "pipe", stderr: "pipe" },
  );
  const lines: string[] = [];
  const listening = Promise.withResolvers<void>();
  const add = (line: string): void => {
    if (line.trim() === "") return;
    lines.push(line.trim());
    if (line.includes("listening on")) listening.resolve();
  };
  const pump = (async () => {
    let buffer = "";
    const decoder = new TextDecoder();
    for await (const chunk of child.stderr) {
      buffer += decoder.decode(chunk, { stream: true });
      const parts = buffer.split("\n");
      buffer = parts.pop() ?? "";
      for (const part of parts) add(part);
    }
    add(buffer);
  })();
  const ended = pump.then(() => {
    throw new Error(`the host exited before listening:\n${lines.join("\n")}`);
  });
  const late = Promise.withResolvers<never>();
  const timer = setTimeout(
    () => late.reject(new Error(`the host did not listen within 30 s:\n${lines.join("\n")}`)),
    30_000,
  );
  try {
    await Promise.race([listening.promise, ended, late.promise]);
  } catch (error) {
    child.kill("SIGTERM");
    throw error;
  } finally {
    clearTimeout(timer);
    ended.catch(() => undefined);
  }
  return {
    lines,
    async stop() {
      child.kill("SIGTERM");
      await child.exited;
      await pump;
    },
  };
}

const report: string[] = [];

async function compareAt(length: 104 | 105): Promise<void> {
  const { dir, base } = stateDirWithSocketLength(length);
  try {
    const host = await startHost(dir);
    try {
      const problem = controlSocketPathProblem(dir, "darwin");
      const reply = await requestRunningHost(dir, { op: "pair-state" });
      if (length === 104) {
        if (problem !== undefined) throw new Error("104 characters: the state folder should be accepted");
        if (reply.kind !== "ok") throw new Error(`104 characters: the app should reach the host, got ${reply.kind}`);
        const warning = host.lines.find((line) => line.includes("too long a path"));
        if (warning !== undefined) throw new Error(`104 characters: the host should not warn, logged: ${warning}`);
        report.push(`104 characters: app reached the host (${reply.kind}); host log had no path warning`);
      } else {
        if (problem === undefined) throw new Error("105 characters: the state folder should be refused");
        if (reply.kind !== "unavailable") {
          throw new Error(`105 characters: the app should be unavailable, got ${reply.kind}`);
        }
        if (reply.reason !== problem.message) {
          throw new Error(`105 characters: app message differs from the shared message:\n${reply.reason}`);
        }
        const logged = host.lines.find((line) => line.endsWith(problem.message));
        if (logged === undefined) {
          throw new Error(`105 characters: the host log has no matching line:\n${host.lines.join("\n")}`);
        }
        report.push(`105 characters: app message = ${reply.reason}`);
        report.push(`105 characters: host log    = ${logged.slice(logged.indexOf(problem.message))}`);
        report.push("105 characters: the app message and the host log are identical");
      }
    } finally {
      await host.stop();
    }
    if (length === 104) {
      const missing = await requestRunningHost(dir, { op: "pair-state" });
      if (missing.kind !== "no-host") {
        throw new Error(`104 characters without a host: expected no-host, got ${missing.kind}`);
      }
      report.push("104 characters without a host: the app reads no-host, as before");
    }
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

await compareAt(104);
await compareAt(105);
console.log(report.join("\n"));
