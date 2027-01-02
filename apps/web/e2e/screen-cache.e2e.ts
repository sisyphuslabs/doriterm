import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { RUN_DIR } from "./run-dir.ts";

// #3232: the encrypted screen cache on a real engine's IndexedDB and WebCrypto, which the unit tests only stand in for.
const ENTRY = join(import.meta.dirname, "screen-cache-page.ts");
const PAGE_URL = "/__screen-cache";

/** A blank page of the app's origin that runs the entry and nothing else. */
async function open(page: Page, bundle: string): Promise<void> {
  await page.route(`**${PAGE_URL}`, (route) =>
    route.fulfill({ contentType: "text/html", body: `<script type="module" src="${PAGE_URL}.js"></script>` }),
  );
  await page.route(`**${PAGE_URL}.js`, (route) => route.fulfill({ contentType: "text/javascript", body: bundle }));
  await page.goto(PAGE_URL);
  await page.waitForFunction(() => Reflect.has(globalThis, "screenCache"));
}

const call = (page: Page, name: string, ...args: readonly (string | number)[]): Promise<unknown> =>
  page.evaluate(
    async ([method, values]) => {
      const cache: object = Reflect.get(globalThis, "screenCache");
      const answer: unknown = await Reflect.apply(Reflect.get(cache, method), cache, values);
      return answer;
    },
    [name, [...args]] as const,
  );

test.use({ serviceWorkers: "block" });

test("a screen outlives a reload, is bounded, and goes with its terminal or the device (#3232)", async ({
  context,
  page,
}, info) => {
  const out = join(RUN_DIR, `screen-cache-page-${info.workerIndex}.js`);
  execFileSync(
    "bun",
    ["build", ENTRY, "--target=browser", "--format=esm", "--outfile", out, "--define", "import.meta.env.DEV=false"],
    { stdio: "pipe" },
  );
  const bundle = readFileSync(out, "utf8");
  await open(page, bundle);
  await call(page, "write", "t1", "first screen", 1);
  await call(page, "write", "t2", "b".repeat(2000), 2);
  await page.reload();
  await page.waitForFunction(() => Reflect.has(globalThis, "screenCache"));
  expect(await call(page, "read", "t1")).toBe("first screen");

  // t3 does not fit beside both others: the one shown longest ago goes.
  await call(page, "write", "t3", "c".repeat(2800), 3);
  expect(await call(page, "read", "t1")).toBeNull();
  expect(await call(page, "read", "t2")).toBe("b".repeat(2000));
  await call(page, "remove", "t2");
  expect(await call(page, "read", "t2")).toBeNull();
  expect(await call(page, "read", "t3")).toBe("c".repeat(2800));

  // Another tab leaves the mesh while this one still has the database open.
  const other = await context.newPage();
  await open(other, bundle);
  await call(other, "forget");
  await expect.poll(() => call(other, "databases")).toBe(false);
  await call(page, "write", "t3", "written after the device was forgotten", 4);
  expect(await call(page, "read", "t3")).toBeNull();
  await page.reload();
  await page.waitForFunction(() => Reflect.has(globalThis, "screenCache"));
  expect(await call(page, "read", "t3")).toBeNull();
});
