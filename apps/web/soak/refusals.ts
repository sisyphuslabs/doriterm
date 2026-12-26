/**
 * Whether every connection the soak set apart as a refused question about the mesh was one: the host says for each it closes
 * what it was for. Exits 1 when a page counted one that the host did not refuse as such, or when a file is missing.
 *
 *   bun soak/refusals.ts <results dir> <host dir>
 *
 * The host dir holds one <client>.txt a client: the lines of its host's log with "source=roster".
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROSTER_REFUSED = "mesh: close code=4401 source=roster:";
/** The page's clock against the host's, on two of GitHub's machines, and the way through the relay. */
const APART_MS = 5_000;

const [results = "", hosts = ""] = process.argv.slice(2);
if (hosts === "") throw new Error("usage: refusals.ts <results dir> <host dir>");
const clients = readdirSync(results).flatMap((name) => /^soak-result-(.*)\.json$/.exec(name)?.[1] ?? []);
if (clients.length === 0) throw new Error("no soak results");

const strangers = clients.flatMap((client) => {
  const { sockets } = JSON.parse(readFileSync(join(results, `soak-result-${client}.json`), "utf8")) as {
    readonly sockets: { readonly refusedAsks: readonly string[] };
  };
  const refused = readFileSync(join(hosts, `${client}.txt`), "utf8")
    .split("\n")
    .filter((line) => line.includes(ROSTER_REFUSED))
    .map((line) => Date.parse(line.split(" ", 1)[0] ?? ""));
  return sockets.refusedAsks.flatMap((at) => {
    // Each line of the host answers for one connection.
    const found = refused.findIndex((time) => Math.abs(time - Date.parse(at)) <= APART_MS);
    if (found === -1) return [`${client}: the connection closed at ${at} was not a refused question about the mesh`];
    refused.splice(found, 1);
    return [];
  });
});
for (const line of strangers) console.log(`::error::${line}`);
if (strangers.length === 0) console.log("Every refused connection was a question about the mesh, by the host's log.");
process.exit(strangers.length === 0 ? 0 : 1);
