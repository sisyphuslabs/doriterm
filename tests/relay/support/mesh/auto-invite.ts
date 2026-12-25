import { readFileSync } from "node:fs";
import type { MeshHost } from "./mesh-host.ts";

const FILE = /^link +in (.+), for one use$/m;

/** A mesh invite that admits without asking, from the file the host makes for `mesh pair --auto`. */
export async function autoInvite(from: Pick<MeshHost, "cli">, relayUrl: string): Promise<string> {
  const run = await from.cli("mesh", "pair", "--auto", "--web-origin", "https://web.example", "--relay", relayUrl);
  if (run.exit !== 0) throw new Error(`mesh pair failed: ${run.stderr}${run.stdout}`);
  const file = FILE.exec(run.stdout)?.[1];
  if (file === undefined) throw new Error(`mesh pair named no file: ${run.stdout}`);
  return readFileSync(file, "utf8").trim();
}
