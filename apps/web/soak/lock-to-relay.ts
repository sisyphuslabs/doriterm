// Locks a built page to the relay of the soak. A release build dials the production relay alone, whatever relay its host was
// paired over (#389), and a development build is another page than the one people get. So the release build is taken as it
// is, with only that relay's name replaced: `bun soak/lock-to-relay.ts <dist>`, the relay in RELAY_URL.
import { readdirSync } from "node:fs";
import { join } from "node:path";

const PRODUCTION = "relay-doriface.omo.dev";
const [dist] = process.argv.slice(2);
if (dist === undefined) throw new Error("usage: lock-to-relay.ts <dist>");
const { hostname } = new URL(process.env["RELAY_URL"] ?? "");
if (hostname !== PRODUCTION) {
  let changed = 0;
  for (const name of readdirSync(dist, { recursive: true, encoding: "utf8" })) {
    if (!/\.(js|html|json|webmanifest)$/.test(name)) continue;
    const file = Bun.file(join(dist, name));
    // oxlint-disable-next-line no-await-in-loop -- one file after the other
    const text = await file.text();
    if (!text.includes(PRODUCTION)) continue;
    // oxlint-disable-next-line no-await-in-loop -- as above
    await Bun.write(file, text.replaceAll(PRODUCTION, hostname));
    changed += 1;
  }
  // Never the name: the staging relay's address is a secret, and a run's log is public.
  console.log(`the page dials the soak's relay (${changed} files)`);
  if (changed === 0) throw new Error(`${PRODUCTION} is not in the build`);
}
