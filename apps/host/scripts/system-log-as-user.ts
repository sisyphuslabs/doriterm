// Run as an ordinary user of Windows (windows-private-state.yml): the Application log takes this user's entry, gives it back,
// and refuses to be cleared by it.
import type { JoinMark } from "../src/system-log/join-mark.ts";
import { systemLogOf } from "../src/system-log/system-log.ts";

const HOST = "4belvqxk2mja7ntd3r5c6wyezu";
const ADMINISTRATORS = "S-1-5-32-544";

const run = (...argv: readonly string[]) => {
  const { exitCode, stdout, stderr } = Bun.spawnSync([...argv]);
  return { exitCode, said: `${stdout.toString()}${stderr.toString()}`.trim() };
};

const groups = run("whoami", "/groups");
if (groups.exitCode !== 0) throw new Error(`whoami failed: ${groups.said}`);
if (groups.said.includes(ADMINISTRATORS)) throw new Error("this user is an administrator, so it proves nothing here");

const system = systemLogOf(process.platform, {}, "doriterm-join-test");
if (system === undefined) throw new Error("this platform has no log");
const since = new Date(Date.now() - 60_000);
const mark: JoinMark = {
  at: new Date().toISOString(),
  name: `user ${crypto.randomUUID().slice(0, 8)}`,
  fingerprint: "0723 2115 F960 F2B0 9FDE 12AD B736 B333 02A1 51EB",
};
const stands = async (): Promise<boolean> => {
  const read = await system.read(HOST, since);
  if ("unavailable" in read) throw new Error(`the log cannot be read: ${read.unavailable}`);
  return read.marks.some(({ at, name, fingerprint }) => Bun.deepEquals({ at, name, fingerprint }, mark));
};

await system.write(HOST, mark);
// The system files an entry a moment after it took it; the workflow ends this program when it never does.
const filed = async (): Promise<void> => ((await stands()) ? undefined : filed());
await filed();
console.log("an ordinary user's entry is in the Application log");

const cleared = run("wevtutil", "cl", "Application");
if (cleared.exitCode === 0) throw new Error("an ordinary user cleared the Application log");
if (!(await stands())) throw new Error("the entry is gone after the refused clearing");
console.log(`clearing it was refused (${cleared.exitCode}: ${cleared.said}), and the entry still stands`);
