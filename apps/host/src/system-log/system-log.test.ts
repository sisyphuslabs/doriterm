import { existsSync } from "node:fs";
import { expect, setDefaultTimeout, test } from "bun:test";
import { type JoinMark, markIn, markLine } from "./join-mark.ts";
import { systemLogOf } from "./system-log.ts";

// Reading the unified log of a Mac takes longer than a test's usual time.
setDefaultTimeout(60_000);

const HOST = "4belvqxk2mja7ntd3r5c6wyezu";
const mark = (name: string, at = new Date().toISOString()): JoinMark => ({
  at,
  name,
  fingerprint: "0723 2115 F960 F2B0 9FDE 12AD B736 B333 02A1 51EB",
});

test("an entry is one line of the time, the name, the key's fingerprint and this host's id, and reads back as it was", () => {
  const phone = mark('Anna\'s "phone" & <tablet>', "2026-12-27T09:00:00.000Z");
  const line = markLine(HOST, phone);
  expect(line).toBe(
    `doriterm-join v1 host=${HOST} at=2026-12-27T09:00:00.000Z key=07232115F960F2B09FDE12ADB736B33302A151EB name="Anna's \\"phone\\" & <tablet>"`,
  );
  expect(markIn(HOST, line)).toEqual(phone);
  expect(markIn("another-host", line)).toBeUndefined();
  expect(markLine(HOST, mark("two\nlines"))).not.toContain("\n");
});

test("a name that holds a link or a word as long as a secret is not written", () => {
  for (const name of ["doriface://pair#h=x&p=y", `token ${"a1B2".repeat(11)}`])
    expect(markLine(HOST, mark(name))).toEndWith('name="(not shown)"');
});

test("DORIFACE_SYSTEM_LOG=off and a platform without a log write nothing", () => {
  expect(systemLogOf("linux", { DORIFACE_SYSTEM_LOG: "off" })).toBeUndefined();
  expect(systemLogOf("freebsd", {})).toBeUndefined();
});

/** A container has no journal; every other machine this runs on has its system's log. */
const HAS_LOG = process.platform !== "linux" || existsSync("/run/systemd/journal/socket");
test.skipIf(!HAS_LOG)(
  "this system's own log takes an entry from the user who runs this and gives it back in clear text",
  async () => {
    const system = systemLogOf(process.platform, {}, "doriterm-join-test");
    if (system === undefined) throw new Error("this platform has no log");
    const since = new Date(Date.now() - 60_000);
    const own = mark(`test ${crypto.randomUUID().slice(0, 8)}`);
    await system.write(HOST, own);
    // The system files an entry a moment after it took it.
    const filed = async (): Promise<JoinMark> => {
      const read = await system.read(HOST, since);
      if ("unavailable" in read) throw new Error(read.unavailable);
      return read.marks.find(({ name }) => name === own.name) ?? filed();
    };
    expect(await filed()).toEqual(own);
  },
);
