import { describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileJournal, type JournalClock } from "../src/journal.ts";
import { endGroup, startShell, type Proc } from "./support/local-procs.ts";
import { scratchDir } from "./support/scratch.ts";

const SRC = join(import.meta.dir, "..", "src");

const script = async (dir: string, name: string, body: string): Promise<string> => {
  const file = join(dir, name);
  await Bun.write(file, body);
  return file;
};

const run = (file: string, args: readonly string[]): Proc => {
  const home = scratchDir();
  const quoted = [process.execPath, file, ...args].map(
    (each) => `'${each.replaceAll("'", `'\\''`)}'`,
  );
  // exec: the child is the program itself on every shell, so its exit is the lock owner's exit.
  return startShell(`exec ${quoted.join(" ")}`, home, home, {});
};

const waitFor = async (proc: Proc, line: string): Promise<void> => {
  const decoder = new TextDecoder();
  let seen = "";
  for await (const chunk of proc.stdout) {
    seen += decoder.decode(chunk, { stream: true });
    if (seen.includes(line)) return;
  }
  throw new Error(`the child ended before printing ${line}: ${seen}`);
};

const RECORDER = `import { fileJournal } from ${JSON.stringify(join(SRC, "journal.ts"))};
const [path = "", machine = "", count = "0"] = process.argv.slice(2);
const journal = fileJournal(path);
for (let index = 0; index < Number(count); index += 1) {
  await journal.record(machine, \`\${machine}-\${index}\`, []);
}
`;

const HOLDER = `import { SYSTEM_CLOCK, SYSTEM_PROCESSES, withLock } from ${JSON.stringify(join(SRC, "journal-lock.ts"))};
setInterval(() => undefined, 1 << 30);
await withLock(process.argv[2] ?? "", SYSTEM_CLOCK, SYSTEM_PROCESSES, async () => {
  console.log("HELD");
  await new Promise(() => undefined);
});
`;

describe("sessions in separate processes", () => {
  test("every change recorded by several processes at once is kept", async () => {
    const dir = scratchDir();
    const path = join(dir, "journal.json");
    const recorder = await script(scratchDir(), "recorder.ts", RECORDER);
    const machines = Array.from({ length: 6 }, (_, index) => `m${index}`);

    const children = machines.map((machine) => run(recorder, [path, machine, "15"]));
    const codes = await Promise.all(children.map((child) => child.exited));

    expect(codes).toEqual(machines.map(() => 0));
    const journal = fileJournal(path);
    for (const machine of machines) {
      expect((await journal.stacks(machine)).done).toHaveLength(15);
    }
    expect(await readdir(dir)).toEqual(["journal.json"]);
  });

  test("a session killed while it holds the lock does not stop the next write", async () => {
    const dir = scratchDir();
    const path = join(dir, "journal.json");
    const holder = run(await script(scratchDir(), "holder.ts", HOLDER), [path]);
    await waitFor(holder, "HELD");
    endGroup(holder);
    await holder.exited;
    let slept = 0;
    const clock: JournalClock = {
      now: () => new Date(Date.now() + slept),
      sleep: (ms) => {
        slept += ms;
        return new Promise((resolve) => setImmediate(resolve));
      },
    };

    await fileJournal(path, clock).record("local", "after the crash", []);

    expect(slept).toBe(0);
    expect((await fileJournal(path).stacks("local")).done).toHaveLength(1);
  });
});
