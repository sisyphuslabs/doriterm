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
  const { status, stdout, stderr } = spawnSync(program, args, { encoding: "utf8", timeout: 60_000 });
  return { status, text: `${stdout ?? ""}${stderr ?? ""}`.trim() };
};
const heard = (): string[] => (existsSync(HEARD) ? readFileSync(HEARD, "utf8").split("\n").filter(Boolean) : []);
const running = (app: string): boolean => run("/usr/bin/pgrep", ["-f", `${app}/Contents/MacOS/`]).status === 0;
function endAll(): void {
  for (const app of [APP, COPY])
    for (const pid of run("/usr/bin/pgrep", ["-f", `${app}/Contents/MacOS/`])
      .text.split("\n")
      .filter(Boolean))
      run("/bin/kill", ["-9", pid]);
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

// About as large as Doriterm, and built the same way.
const chrome = "/Applications/Google Chrome.app";
const large = existsSync(chrome) ? chrome : "/Applications/Safari.app";
await proofCase("dry run: how long the copy takes, on this disk and on one that cannot clone", async () => {
  const [from, to] = [join(temporary, "Large.app"), join(temporary, "Large copy.app")];
  execFileSync("/bin/cp", ["-cRp", large, from]);
  const time = (target: string): string => {
    const start = performance.now();
    macBundles.copy(from, target);
    return `${Math.round(performance.now() - start)} ms`;
  };
  const size = Math.round(macBundles.size(from) / 1024 ** 2);
  const apfs = time(to);
  const image = join(temporary, "hfs.dmg");
  execFileSync("/usr/bin/hdiutil", ["create", "-quiet", "-size", "3g", "-fs", "HFS+", "-volname", "ProofHFS", image]);
  execFileSync("/usr/bin/hdiutil", ["attach", "-quiet", "-nobrowse", image]);
  mkdirSync("/Volumes/ProofHFS/Applications", { recursive: true });
  const across = time("/Volumes/ProofHFS/Applications/Large.app");
  const start = performance.now();
  execFileSync("/bin/cp", [
    "-cRp",
    "/Volumes/ProofHFS/Applications/Large.app",
    "/Volumes/ProofHFS/Applications/Copy.app",
  ]);
  const hfs = `${Math.round(performance.now() - start)} ms`;
  run("/usr/bin/hdiutil", ["detach", "-force", "/Volumes/ProofHFS"]);
  for (const app of [from, to]) rmSync(app, { recursive: true, force: true });
  return {
    seen: `${size} MB (${large}) | APFS: ${apfs} | onto HFS+: ${across} | within HFS+: ${hfs}`,
    wrong: [size < 1 && "nothing was copied"],
  };
});
for (const app of [APP, COPY]) rmSync(app, { recursive: true, force: true });
appendFileSync(HEARD, "");
finish();
