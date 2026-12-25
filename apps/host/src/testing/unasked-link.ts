import { readFileSync } from "node:fs";
import { requestControl } from "../control.ts";
import { inviteFileFromWire } from "../invite-file.ts";

/** Opens an invite that asks nobody, as a script does, and reads its link from the file the running host made. */
export async function unaskedLink(stateDir: string, relay: string): Promise<string> {
  const link = { relay, webOrigin: "https://doriface.example" };
  const answer = await requestControl(stateDir, { op: "mesh-pair", auto: true, link });
  return readFileSync(inviteFileFromWire(answer).file, "utf8").trim();
}
