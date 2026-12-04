// `bun tools/vendor-layout.ts <doriterm checkout> [ref]` copies the Doriterm app's layout tree
// (packages/protocol/src: json.ts, layout/node.ts, layout/tree.ts) at `ref` (default origin/dev)
// into src/vendor/doriterm-layout (inside SDK code, so its lint rules hold there too) and records each file's sha256 and the commit in SOURCE.json. The
// SDK splits, resizes and rearranges panes with the app's own tree code, so a tab the SDK edits
// reads exactly as one the person edited by hand. Never edit the copy: change it in Doriterm, then
// copy it again.
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

const FILES = ["json.ts", "layout/node.ts", "layout/tree.ts"];
const FROM = "packages/protocol/src";
const [checkout, ref = "origin/dev"] = process.argv.slice(2);
if (checkout === undefined) {
  console.error("usage: bun tools/vendor-layout.ts <doriterm checkout> [ref]");
  process.exit(2);
}

const git = async (...args: string[]): Promise<string> => {
  const run = Bun.spawn(["git", "-C", checkout, ...args], { stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = [
    await new Response(run.stdout).text(),
    await new Response(run.stderr).text(),
    await run.exited,
  ];
  if (code !== 0) throw new Error(`git ${args.join(" ")}: ${err.trim()}`);
  return out;
};

const DIR = join(import.meta.dir, "..", "src", "vendor", "doriterm-layout");
const commit = (await git("rev-parse", `${ref}^{commit}`)).trim();
const files: Record<string, string> = {};
for (const file of FILES) {
  const text = await git("show", `${commit}:${FROM}/${file}`);
  mkdirSync(dirname(join(DIR, file)), { recursive: true });
  await Bun.write(join(DIR, file), text);
  files[file] = new Bun.CryptoHasher("sha256").update(text).digest("hex");
}
const source = { repo: "sisyphuslabs/doriterm", commit, path: FROM, files };
await Bun.write(join(DIR, "SOURCE.json"), `${JSON.stringify(source, null, 2)}\n`);
console.log(`vendor/doriterm-layout: ${FILES.length} files from ${commit}`);
