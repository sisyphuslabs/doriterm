#!/usr/bin/env bun
/**
 * What macOS does with two apps of one bundle id, and how our steps on bundles behave there, before anybody waits for
 * Doriterm to be built (#5076). The apps are tiny ones that write down when they are started or given a link.
 */
import { execFileSync, spawnSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { macBundles, partOf, previousOf } from "../../src/main/mac-bundles.ts";
import { openWithMacOS } from "../../src/main/mac-previous-app.ts";
import { finish, proofCase, record, sleep, within } from "./proof-kit.ts";
import { endPaused, pauseAt } from "./proof-stepper.ts";

const temporary = process.env["RUNNER_TEMP"] ?? "/tmp";
const CHAIN = join(temporary, "proof.keychain-db");
const HEARD = join(temporary, "heard.txt");
const LSREGISTER =
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";
const APP = "/Applications/Keeper Proof.app";
const COPY = previousOf(APP);
const SCHEME = "keeperproof";
const ID = "proof.keeper";

const run = (program: string, args: readonly string[]) => {
  const { status, stdout, stderr } = spawnSync(program, args, {
    encoding: "utf8",
    timeout: 60_000,
    maxBuffer: 512 * 1024 ** 2,
  });
  return { status, text: `${stdout ?? ""}${stderr ?? ""}`.trim() };
};
const heard = (): string[] => (existsSync(HEARD) ? readFileSync(HEARD, "utf8").split("\n").filter(Boolean) : []);
/** pgrep takes a pattern, and the previous version's name has parentheses. */
const pidsOf = (app: string): string[] =>
  run("/usr/bin/pgrep", ["-f", `${app.replaceAll(/[().]/g, "\\$&")}/Contents/MacOS/`])
    .text.split("\n")
    .filter(Boolean);
const running = (app: string): boolean => pidsOf(app).length > 0;
function endAll(): void {
  for (const pid of [...pidsOf(APP), ...pidsOf(COPY)]) run("/bin/kill", ["-9", pid]);
}

/** An applet that stays open and writes its own path, its version and what it was given. */
function build(app: string, version: string): void {
  rmSync(app, { recursive: true, force: true });
  const script = join(temporary, "applet.applescript");
  writeFileSync(
    script,
    `on writeDown(what)
  do shell script "echo " & quoted form of (what & " " & (POSIX path of (path to me))) & " >> ${HEARD}"
end writeDown
on run
  writeDown("${version} started")
end run
on open location theLink
  writeDown("${version} link " & theLink)
end open location
`,
  );
  execFileSync("/usr/bin/osacompile", ["-s", "-o", app, script]);
  const plist = join(app, "Contents", "Info.plist");
  const set = (...args: string[]) => execFileSync("/usr/bin/plutil", [...args, plist]);
  run("/usr/bin/plutil", ["-remove", "CFBundleIdentifier", plist]);
  set("-insert", "CFBundleIdentifier", "-string", ID);
  for (const key of ["CFBundleShortVersionString", "CFBundleVersion"]) {
    run("/usr/bin/plutil", ["-remove", key, plist]);
    set("-insert", key, "-string", version);
  }
  set("-insert", "CFBundleURLTypes", "-json", JSON.stringify([{ CFBundleURLName: ID, CFBundleURLSchemes: [SCHEME] }]));
  execFileSync("/usr/bin/codesign", ["--force", "--deep", "--keychain", CHAIN, "--sign", "Doriterm proof", app]);
}

/** Does something and answers which app wrote what within a few seconds. */
async function listen(act: () => unknown): Promise<string> {
  const before = heard().length;
  await act();
  await within(8_000, () => heard().length > before);
  await sleep(1_000);
  return heard().slice(before).join(" + ").replaceAll(APP, "APP").replaceAll(COPY, "COPY") || "nobody heard it";
}
const open = (...args: string[]) => run("/usr/bin/open", args);

const requirement = (app: string) => /designated => (.+)/.exec(run("/usr/bin/codesign", ["-d", "-r-", app]).text)?.[1];

await proofCase("dry run: a process is stopped in a gap of two milliseconds", async () => {
  const folder = join(temporary, "gap");
  const [here, old, next] = ["app", "old", "next"].map((name) => join(folder, name)) as [string, string, string];
  const mover = `const { renameSync } = require("node:fs"); const wait = (ms) => { const end = performance.now() + ms; while (performance.now() < end); }; wait(400); renameSync(process.argv[1], process.argv[2]); wait(2); renameSync(process.argv[3], process.argv[1]); wait(200);`;
  let hits = 0;
  for (let i = 0; i < 10; i++) {
    rmSync(folder, { recursive: true, force: true });
    for (const path of [here, next]) mkdirSync(path, { recursive: true });
    const moving = Bun.spawn(["node", "-e", mover, here, old, next]);
    const paused = pauseAt(
      () => [moving.pid],
      () => !existsSync(here),
      10_000,
    );
    if (paused !== undefined) endPaused(paused);
    // oxlint-disable-next-line no-await-in-loop -- one try after the other
    await moving.exited;
    if (!existsSync(here)) hits++;
  }
  rmSync(folder, { recursive: true, force: true });
  return { seen: `${hits} of 10`, wrong: [hits < 5 && "too seldom"] };
});

rmSync(HEARD, { force: true });
build(APP, "1.0.0");
await proofCase("dry run: a kept version is made, whole, with the same signature", async () => {
  const start = performance.now();
  macBundles.copy(APP, partOf(APP));
  macBundles.rename(partOf(APP), COPY);
  const ms = Math.round(performance.now() - start);
  return {
    seen: `${ms} ms | whole: ${macBundles.whole(COPY)} | requirement: ${requirement(COPY) ?? "none"}`,
    wrong: [!macBundles.whole(COPY) && "not whole", requirement(COPY) !== requirement(APP) && "another signature"],
  };
});

// The ordinary case: the new version is in place, the old one lies beside it until the new one has started.
build(APP, "1.1.0");
await sleep(3_000);
for (const [when, prepare] of [
  ["just copied", () => undefined],
  ["after macOS has registered both", () => void run(LSREGISTER, ["-f", APP, COPY])],
  [
    "the old one registered last",
    () => {
      run(LSREGISTER, ["-f", APP]);
      run(LSREGISTER, ["-f", COPY]);
    },
  ],
] as const) {
  // oxlint-disable-next-line no-await-in-loop -- one Mac, one question after the other
  await (async () => {
    prepare();
    await sleep(1_500);
    const link = await listen(() => open(`${SCHEME}://one`));
    endAll();
    await sleep(500);
    const byId = await listen(() => open("-b", ID));
    endAll();
    await sleep(500);
    record(`which app macOS takes, ${when}`, `link: ${link} | open -b: ${byId}`);
  })();
}
record(
  "what macOS has registered",
  run(LSREGISTER, ["-dump"])
    .text.split("\n")
    .filter((line) => /^path:.*Keeper Proof/.test(line))
    .join(" + "),
);
await sleep(5_000);
record(
  "what Spotlight finds",
  run("/usr/bin/mdfind", [`kMDItemCFBundleIdentifier == "${ID}"`]).text.replaceAll("\n", " + ") || "nothing",
);

await proofCase("dry run: an app is opened by its path while one of the same id runs", async () => {
  const copyRuns = await listen(() => execFileSync("/usr/bin/open", ["-n", COPY]));
  if (!running(COPY)) throw new Error(`MISSED: the copy does not run: ${copyRuns}`);
  const plain = await listen(() => openWithMacOS(APP));
  const both = running(APP);
  endAll();
  await sleep(1_000);
  await listen(() => execFileSync("/usr/bin/open", ["-n", COPY]));
  const link = await listen(() => open("-a", APP, `${SCHEME}://two`));
  endAll();
  return {
    seen: `the copy runs: ${copyRuns} | open APP: ${plain}, it runs: ${both} | open APP with a link: ${link}`,
    wrong: [
      !(both && plain.includes("1.1.0 started")) && "the app was not opened",
      !link.includes("1.1.0 link") && "the link did not reach the app",
    ],
  };
});

await proofCase("dry run: half an app, and one a person changed", async () => {
  const half = join(temporary, "Half.app");
  const judge = (change: () => void): string => {
    rmSync(half, { recursive: true, force: true });
    cpSync(APP, half, { recursive: true });
    change();
    return `${macBundles.whole(half)} (${run("/usr/bin/codesign", ["--verify", "--verbose=2", half]).text.split("\n").slice(0, 4).join(" / ").replaceAll(half, "HALF")})`;
  };
  const untouched = judge(() => undefined);
  const noProgram = judge(() => rmSync(join(half, "Contents", "MacOS"), { recursive: true }));
  const noResource = judge(() => rmSync(join(half, "Contents", "Resources", "Scripts"), { recursive: true }));
  const noSeal = judge(() => rmSync(join(half, "Contents", "_CodeSignature"), { recursive: true }));
  const cut = judge(() => truncateSync(join(half, "Contents", "Resources", "Scripts", "main.scpt"), 10));
  const icon = judge(() => writeFileSync(join(half, "Icon\r"), ""));
  const added = judge(() => writeFileSync(join(half, "Contents", "Resources", "mine.txt"), "x"));
  rmSync(half, { recursive: true, force: true });
  return {
    seen: `untouched ${untouched} | no program ${noProgram} | a resource gone ${noResource} | no seal ${noSeal} | a file cut short ${cut} | own icon ${icon} | own file ${added}`,
    wrong: [
      !untouched.startsWith("true") && "a whole app is refused",
      [noProgram, noResource, noSeal, cut].some((answer) => answer.startsWith("true")) && "half an app passes",
      [icon, added].some((answer) => answer.startsWith("false")) && "a changed app counts as half",
    ],
  };
});

await proofCase("dry run: a rename never replaces an app that is there", async () => {
  const part = partOf(APP);
  macBundles.copy(COPY, part);
  let said = "it replaced the app";
  try {
    macBundles.rename(part, APP);
  } catch (error) {
    said = (error as NodeJS.ErrnoException).code ?? String(error);
  }
  macBundles.remove(part);
  return { seen: said, wrong: [said === "it replaced the app" && said, !macBundles.whole(APP) && "the app is broken"] };
});

const timeCopy = (source: string, target: string): string => {
  const start = performance.now();
  macBundles.copy(source, target);
  return `${Math.round(performance.now() - start)} ms`;
};

// About as large as Doriterm. An app of the system itself has files that nobody may copy as they are.
const LARGE = ["Google Chrome", "Firefox", "Microsoft Edge"].map((name) => `/Applications/${name}.app`);
await proofCase("dry run: how long the copy takes, on this disk and on one that cannot clone", async () => {
  const large = LARGE.find((app) => existsSync(app));
  if (large === undefined) throw new Error("MISSED: no large app on this Mac");
  const from = join(temporary, "Large.app");
  const first = timeCopy(large, from);
  const size = Math.round(macBundles.size(from) / 1024 ** 2);
  const apfs = timeCopy(from, join(temporary, "Large copy.app"));
  const image = join(temporary, "hfs.sparseimage");
  const room = `${size * 2 + 1024}m`;
  const disk = ["-type", "SPARSE", "-size", room, "-fs", "HFS+", "-volname", "ProofHFS"];
  const made = run("/usr/bin/hdiutil", ["create", ...disk, image]);
  const attached = run("/usr/bin/hdiutil", ["attach", "-nobrowse", image]);
  if (attached.status !== 0) throw new Error(`MISSED: no second disk: ${made.text} / ${attached.text}`);
  const other = "/Volumes/ProofHFS/Applications";
  mkdirSync(other, { recursive: true });
  // The app is only ever copied within its own folder: this one just has to lie on the other disk.
  execFileSync("/bin/cp", ["-Rp", from, join(other, "Large.app")]);
  let inside: string;
  try {
    inside = timeCopy(join(other, "Large.app"), join(other, "Large copy.app"));
  } catch (error) {
    // A finding about the cure, for a disk few Macs start from: it must not hold back the long run.
    inside = `THE CURE CANNOT COPY THERE: ${String(error)}`;
  }
  run("/usr/bin/hdiutil", ["detach", "-force", "/Volumes/ProofHFS"]);
  for (const app of [from, join(temporary, "Large copy.app")]) rmSync(app, { recursive: true, force: true });
  return {
    seen: `${size} MB (${large}) | first copy: ${first} | APFS: ${apfs} | within HFS+: ${inside}`,
    wrong: [size < 100 && "too small to tell"],
  };
});
for (const app of [APP, COPY]) rmSync(app, { recursive: true, force: true });
appendFileSync(HEARD, "");
finish();
