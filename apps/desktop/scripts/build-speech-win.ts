import { existsSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { quote, runWithVisualStudio } from "./visual-studio.ts";

/** Where the addon's build reads from and writes to. */
export interface AddonBuild {
  /** apps/desktop */
  readonly root: string;
  /** node-api-headers' include directory. */
  readonly headers: string;
  /** Electron's node.lib for this CPU. */
  readonly library: string;
  /** dist/native: cl.exe's working directory, where the objects and speech.node go. */
  readonly outdir: string;
}

/**
 * cl.exe's arguments: the compile of both sources in one call, and what `/link` passes to the linker. Electron's
 * node.lib binds the Node-API imports to node.exe, while Electron exports them from its own executable, which
 * electron-builder names Doriterm.exe; so node.exe is delay-loaded and the hook in win-delay-load-hook.cc answers that
 * load with the running executable, as node-gyp does for every addon it builds. Without it the packaged app failed to
 * load the addon and reported it can't dictate (#749).
 */
export function compilerArguments({ root, headers, library, outdir }: AddonBuild): {
  readonly compile: readonly string[];
  readonly link: readonly string[];
} {
  const sources = join(root, "native", "speech");
  return {
    compile: [
      "/nologo",
      "/std:c++17",
      "/EHsc",
      "/O2",
      "/W4",
      "/WX",
      // The C++ runtime goes into the addon: a PC without the Visual C++ redistributable has no copy to load.
      "/MT",
      "/LD",
      "/DNODE_GYP_MODULE_NAME=speech",
      `/I${headers}`,
      join(sources, "speech-win.cc"),
      join(sources, "win-delay-load-hook.cc"),
    ],
    link: [
      `/OUT:${join(outdir, "speech.node")}`,
      library,
      "/DELAYLOAD:node.exe",
      "delayimp.lib",
      "sapi.lib",
      "ole32.lib",
      "uuid.lib",
    ],
  };
}

/**
 * The command file cl.exe reads (`cl.exe @file`). In a command file `/link` passes the rest of its line to the linker,
 * so the linker's arguments are a line of their own.
 */
export function compilerCommandFile({ compile, link }: ReturnType<typeof compilerArguments>): string {
  return `${compile.map(quote).join(" ")}\n/link ${link.map(quote).join(" ")}\n`;
}

/**
 * Builds the Windows dictation addon (native/speech/speech-win.cc, #749) with MSVC for the CPU this runs on, through
 * scripts/visual-studio.ps1 (which finds the toolchain) from the command file written beside the output. MSVC and
 * the Windows SDK come with the Windows CI images and with Visual Studio's C++ desktop workload; without them, or
 * without Electron's import library, the build fails.
 */
export async function buildWindowsSpeech(root: string): Promise<boolean> {
  if (process.arch !== "x64" && process.arch !== "arm64") throw new Error("SAPI builds support x64 and arm64");
  const require = createRequire(import.meta.url);
  const headers = join(dirname(require.resolve("node-api-headers/package.json")), "include");
  const version = (require("electron/package.json") as { version: string }).version;
  const outdir = join(root, "dist", "native");
  mkdirSync(outdir, { recursive: true });
  // The import library must target Electron's node.exe exports, not a different Node runtime; one per version and CPU.
  const library = join(outdir, `node-v${version}-${process.arch}.lib`);
  if (!existsSync(library)) {
    const response = await fetch(
      `https://artifacts.electronjs.org/headers/dist/v${version}/win-${process.arch}/node.lib`,
      { signal: AbortSignal.timeout(60_000) },
    );
    if (!response.ok) throw new Error(`Electron import library: HTTP ${response.status}`);
    await Bun.write(library, response);
  }
  const commandFile = join(outdir, "speech.rsp");
  await Bun.write(commandFile, compilerCommandFile(compilerArguments({ root, headers, library, outdir })));
  const built = await runWithVisualStudio(root, outdir, [["cl.exe", `@${commandFile}`]]);
  if (built) console.log(`built dist/native/speech.node (${process.arch})`);
  return built;
}

/**
 * Builds one of the dictation programs on a contributor's PC, and when it can't (no compiler, no network) says why
 * instead of failing the build (#749); the app then tells the user what it can't do. `warn` prints the one line.
 */
export async function buildWindowsSpeechOptional(
  root: string,
  build: (root: string) => Promise<boolean>,
  warn: (line: string) => void,
  { missing, without }: { readonly missing: string; readonly without: string },
): Promise<void> {
  let why: string;
  try {
    if (await build(root)) return;
    why = "the compiler exited non-zero";
  } catch (error) {
    why = error instanceof Error ? error.message : String(error);
  }
  warn(`Windows dictation: ${missing} was not built (${why}); the app packages without it and says ${without}`);
}
