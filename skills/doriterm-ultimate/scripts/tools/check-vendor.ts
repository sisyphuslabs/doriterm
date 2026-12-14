// `bun tools/check-vendor.ts` fails when a file under a vendor/<name> or src/vendor/<name> folder differs from the
// sha256 that folder's SOURCE.json recorded when it was copied, or when a file is missing or extra.
// vendor/surface comes from agent-skills skill-creator/surface
// (`bun <skill-creator>/surface/vendor.ts vendor/surface`); src/vendor/doriterm-layout from the Doriterm
// app (`bun tools/vendor-layout.ts <doriterm checkout> [ref]`). Never edit a copy.
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { isRaw, parseJson, rawOf } from "../src/json.ts";

const ROOTS = [join(import.meta.dir, "..", "vendor"), join(import.meta.dir, "..", "src", "vendor")];
const sha = async (path: string): Promise<string> =>
  new Bun.CryptoHasher("sha256").update(await Bun.file(path).text()).digest("hex");

const check = async (dir: string): Promise<readonly string[]> => {
  const name = relative(join(import.meta.dir, ".."), dir);
  const recorded = rawOf(
    rawOf(parseJson(await Bun.file(join(dir, "SOURCE.json")).text()))["files"],
  );
  if (!isRaw(recorded)) return [`${name}: SOURCE.json lists no files`];
  const present = readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".ts"))
    .map((file) => file.split("\\").join("/"));
  const missing = Object.keys(recorded)
    .filter((file) => !present.includes(file))
    .map((file) => `${name}: missing ${file}`);
  const changed = await Promise.all(
    present.map(async (file) =>
      recorded[file] === (await sha(join(dir, file))) ? "" : `${name}: changed ${file}`,
    ),
  );
  return [...missing, ...changed.filter((line) => line !== "")];
};

const folders = ROOTS.flatMap((root) =>
  readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(root, entry.name)),
);
const wrong = (await Promise.all(folders.map(check))).flat();
if (wrong.length > 0) {
  console.error(`vendored code was edited in place:\n  ${wrong.join("\n  ")}`);
  process.exit(1);
}
console.log(
  `vendored code matches SOURCE.json (${folders.map((dir) => relative(join(import.meta.dir, ".."), dir)).join(", ")})`,
);
