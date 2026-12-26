import type { Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { RUN_DIR } from "./run-dir.ts";

/** The page-side entry: src/mesh and what it needs, reachable from a page. Nothing under src/ imports it, so no build ships it. */
const ENTRY = join(import.meta.dirname, "mesh-join-page.ts");
/** The path a spec serves that entry on: the app's build writes no such file, and only the joining page asks for it. */
export const JOIN_ENTRY_URL = "/__mesh-join-page.js";

/** Serves the entry to the page as it will run it: built for the browser by bun, so every one of its modules is page code. */
export async function serveJoinEntry(page: Page): Promise<void> {
  const bundle = join(RUN_DIR, `mesh-join-page-${process.pid}.js`);
  execFileSync(
    "bun",
    ["build", ENTRY, "--target=browser", "--format=esm", "--outfile", bundle, "--define", "import.meta.env.DEV=false"],
    { stdio: "pipe" },
  );
  const body = readFileSync(bundle, "utf8");
  await page.route(`**${JOIN_ENTRY_URL}`, (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", body }),
  );
}
