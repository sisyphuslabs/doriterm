import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hostAgentSkill } from "../commands/skill.ts";
import {
  extensionBundle,
  extensionFile,
  installBundles,
  liveChild,
  makeScratch,
  recordFor,
  removeScratch,
  type Scratch,
  setupOld,
  skillBundle,
  writeHolderIn,
} from "./omo-extension.test-support.ts";

let scratch: Scratch;
let savedAgentDir: string | undefined;
const stopping: (() => Promise<void>)[] = [];

beforeEach(() => {
  savedAgentDir = process.env["OMO_CODING_AGENT_DIR"];
  delete process.env["OMO_CODING_AGENT_DIR"];
  scratch = makeScratch();
});
afterEach(async () => {
  await Promise.all(stopping.splice(0).map((stop) => stop()));
  if (savedAgentDir !== undefined) process.env["OMO_CODING_AGENT_DIR"] = savedAgentDir;
  else delete process.env["OMO_CODING_AGENT_DIR"];
  removeScratch(scratch);
});

const writeHolder = (name: string, value: unknown): string => writeHolderIn(scratch.omoAgent, name, value);

describe("installing the omo extension while an omo session is open (#5249)", () => {
  test("agent skills are not deferred while an omo session is open", async () => {
    await setupOld(scratch);
    const child = await liveChild(stopping);
    writeHolder(`${child.pid}.json`, recordFor(child));
    writeHolderIn(join(scratch.home, ".agents"), `${child.pid}.json`, recordFor(child));
    const host = hostAgentSkill(undefined, scratch.home, [skillBundle("0.1.37"), extensionBundle("0.1.37")]);

    await host.refreshOutdated();

    expect(readFileSync(join(scratch.home, ".agents", "skills", "doriterm", "SKILL.md"), "utf8")).toContain("0.1.37");
    expect(readFileSync(extensionFile(scratch), "utf8")).toContain("0.1.36");
    expect(
      (await host.status()).skills?.map((each) => [each.name, each.dirs[0]?.state, each.dirs[0]?.waiting]),
    ).toEqual([
      ["doriterm", "installed", undefined],
      ["doriterm-dsp", "outdated", "open-session"],
    ]);
  });

  test("the app's Install or Update writes at once while an omo session is open", async () => {
    await setupOld(scratch);
    const child = await liveChild(stopping);
    writeHolder(`${child.pid}.json`, recordFor(child));
    const host = hostAgentSkill(undefined, scratch.home, [extensionBundle("0.1.37")]);

    const outcome = await host.install();

    expect(outcome.failures).toEqual([]);
    expect(readFileSync(extensionFile(scratch), "utf8")).toContain("0.1.37");
    expect(outcome.status.dirs).toEqual([{ dir: "~/.omo/agent/extensions", state: "installed", version: "0.1.37" }]);
  });

  test("doriface-host skill install writes at once while an omo session is open", async () => {
    await setupOld(scratch);
    const child = await liveChild(stopping);
    writeHolder(`${child.pid}.json`, recordFor(child));

    expect(await installBundles(scratch, "0.1.37")).toBe(0);
    expect(readFileSync(extensionFile(scratch), "utf8")).toContain("0.1.37");
  });

  test("a missing extension the person installs is written at once while an omo session is open", async () => {
    mkdirSync(scratch.omoAgent, { recursive: true });
    const child = await liveChild(stopping);
    writeHolder(`${child.pid}.json`, recordFor(child));
    const host = hostAgentSkill(undefined, scratch.home, [extensionBundle("0.1.37")]);

    const outcome = await host.install();

    expect(outcome.failures).toEqual([]);
    expect(readFileSync(extensionFile(scratch), "utf8")).toContain("0.1.37");
    expect(outcome.status.dirs).toEqual([{ dir: "~/.omo/agent/extensions", state: "installed", version: "0.1.37" }]);
  });

  test("a session in the default agent directory does not hold an extension OMO_CODING_AGENT_DIR names", async () => {
    const elsewhere = join(scratch.root, "elsewhere");
    process.env["OMO_CODING_AGENT_DIR"] = elsewhere;
    mkdirSync(elsewhere, { recursive: true });
    expect(await installBundles(scratch, "0.1.36")).toBe(0);
    const child = await liveChild(stopping);
    writeHolderIn(join(scratch.home, ".omo", "agent"), `${child.pid}.json`, recordFor(child));
    const host = hostAgentSkill(undefined, scratch.home, [extensionBundle("0.1.37")]);

    await host.refreshOutdated();

    expect(readFileSync(join(elsewhere, "extensions", "doriterm-dsp", "index.ts"), "utf8")).toContain("0.1.37");
  });

  test("a session in the directory OMO_CODING_AGENT_DIR names holds the update", async () => {
    const elsewhere = join(scratch.root, "elsewhere");
    process.env["OMO_CODING_AGENT_DIR"] = elsewhere;
    mkdirSync(elsewhere, { recursive: true });
    expect(await installBundles(scratch, "0.1.36")).toBe(0);
    const child = await liveChild(stopping);
    writeHolderIn(elsewhere, `${child.pid}.json`, recordFor(child));
    const host = hostAgentSkill(undefined, scratch.home, [extensionBundle("0.1.37")]);

    await host.refreshOutdated();

    expect(readFileSync(join(elsewhere, "extensions", "doriterm-dsp", "index.ts"), "utf8")).toContain("0.1.36");
    expect((await host.status()).dirs[0]?.waiting).toBe("open-session");
  });

  test("an edited extension stays untouched while an omo session is open", async () => {
    await setupOld(scratch);
    writeFileSync(extensionFile(scratch), "export default () => 'mine';\n");
    const child = await liveChild(stopping);
    writeHolder(`${child.pid}.json`, recordFor(child));
    const host = hostAgentSkill(undefined, scratch.home, [extensionBundle("0.1.37")]);

    await host.refreshOutdated();

    expect(readFileSync(extensionFile(scratch), "utf8")).toContain("mine");
    expect((await host.status()).dirs).toEqual([
      { dir: "~/.omo/agent/extensions", state: "foreign", version: "0.1.36", kept: "edited" },
    ]);
  });
});
