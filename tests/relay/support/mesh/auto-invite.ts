import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { MeshHost } from "./mesh-host.ts";

const OFFER_URL = /https:\/\/web\.example\/pair#\S+/;

/** A mesh invite that admits without asking, from the file `mesh pair --auto` writes it to. */
export async function autoInvite(from: Pick<MeshHost, "cli" | "stateDir">, relayUrl: string): Promise<string> {
  const file = join(from.stateDir, `invite-${crypto.randomUUID()}`);
  const words = ["--auto", "--out", file, "--no-qr", "--web-origin", "https://web.example", "--relay", relayUrl];
  const run = await from.cli("mesh", "pair", ...words);
  if (run.exit !== 0) throw new Error(`mesh pair failed: ${run.stderr}${run.stdout}`);
  const link = OFFER_URL.exec(readFileSync(file, "utf8"))?.[0];
  rmSync(file);
  if (link === undefined) throw new Error("mesh pair wrote no link");
  return link;
}
