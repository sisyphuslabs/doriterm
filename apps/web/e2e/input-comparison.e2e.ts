import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { ACCEPTED } from "./input-accepted.ts";
import { faults, type Outcome } from "./input-verdict.ts";
import { PRIVATE_RELAY_SKIP } from "./private-relay.ts";
import { relayLine } from "./relay-line.ts";
import { pairAndOpenTerminal, type RelayHost, startRelayHost } from "./relay-terminal.ts";
import { declinedTelemetry } from "./telemetry-choice.ts";

/**
 * The same input over the same failing line, on the page of the last published version and on this build's (#5251): #5221
 * lost most of a paste that the version before delivered, and no test asked for the difference. Both pages are on the
 * published version's own host, behind the real relay: that is what people have once this page is live.
 *
 * INPUT_PUBLISHED is a checkout of the published version, installed, with its page built in apps/web/dist. INPUT_NEW may name
 * a built page to take in place of this checkout's.
 */
const PUBLISHED = process.env["INPUT_PUBLISHED"] ?? "";
test.skip(process.env["DORIFACE_RELAY_DIR"] === undefined || PUBLISHED === "", PRIVATE_RELAY_SKIP);
test.setTimeout(240_000);

/** More than the 1 MiB a page keeps to send again. No line breaks, so nobody is asked before it is pasted. */
const LARGE = 4_000_000;
/** Less than that: a new line can bring all of it. */
const SMALL = 640_000;
/** So much has left the page when the line stops: the paste is under way, and most of it is not. */
const LEFT_BYTES = 200_000;
/** Typed two seconds after the line stopped, so its age is the break's less two. Older than 10 s, a key is refused on purpose. */
const TYPED = "typed;";
const TYPED_AFTER_MS = 2_000;

interface Row {
  readonly name: string;
  readonly paste: number;
  readonly keys: boolean;
  readonly line: "stands still" | "is closed";
  readonly seconds: number;
}
const ROWS: readonly Row[] = [
  {
    name: "a large paste and keys, the line stands still for 8 s",
    paste: LARGE,
    keys: true,
    line: "stands still",
    seconds: 8,
  },
  {
    name: "a large paste and keys, the line stands still for 15 s",
    paste: LARGE,
    keys: true,
    line: "stands still",
    seconds: 15,
  },
  {
    name: "a large paste alone, the line stands still for 15 s",
    paste: LARGE,
    keys: false,
    line: "stands still",
    seconds: 15,
  },
  { name: "a paste and keys, the line is closed for 6 s", paste: SMALL, keys: true, line: "is closed", seconds: 6 },
  { name: "a paste and keys, the line is closed for 15 s", paste: SMALL, keys: true, line: "is closed", seconds: 15 },
];

const TYPES: Readonly<Record<string, string>> = {
  ".css": "text/css",
  ".html": "text/html",
  ".js": "text/javascript",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
};
/** A built page as a web server gives it: its files, and the shell for every other path. */
async function serve(dir: string): Promise<{ readonly origin: string; readonly server: Server }> {
  const server = createServer((request, response) => {
    const file = join(dir, normalize(new URL(request.url ?? "/", "http://page").pathname));
    const found = existsSync(file) && statSync(file).isFile() ? file : join(dir, "index.html");
    response.writeHead(200, { "content-type": TYPES[extname(found)] ?? "application/octet-stream" });
    response.end(readFileSync(found));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("the page's server has no port");
  return { origin: `http://127.0.0.1:${address.port}`, server };
}

let folder = "";
let version = "";
const servers: Server[] = [];
const origins = { published: "", next: "" };
test.beforeAll(async ({ baseURL }) => {
  test.setTimeout(120_000);
  folder = mkdtempSync(join(tmpdir(), "input-comparison-"));
  const dist = join(PUBLISHED, "apps", "web", "dist");
  version = `v${String(JSON.parse(readFileSync(join(dist, "build.json"), "utf8")).version)}`;
  const pages = await Promise.all(
    [dist, process.env["INPUT_NEW"]].map((dir) => (dir === undefined ? undefined : serve(dir))),
  );
  for (const page of pages) if (page !== undefined) servers.push(page.server);
  origins.published = pages[0]?.origin ?? "";
  origins.next = pages[1]?.origin ?? baseURL ?? "";
});
// Each page has a host of its own in each row: on a shared one it finds the terminals of the others.
const hosts: RelayHost[] = [];
test.afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.stop()));
});
test.afterAll(() => {
  for (const server of servers) server.close();
  rmSync(folder, { recursive: true, force: true });
});

/** Writes down every notice about input as it appears: one that goes by itself has been told as well. */
const noteNotices = (page: Page): Promise<unknown> =>
  page.addInitScript(() => {
    const told: string[] = [];
    Reflect.set(globalThis, "inputTold", told);
    new MutationObserver(() => {
      for (const notice of document.querySelectorAll<HTMLElement>("[data-held-input], [data-unsent-input]")) {
        const words = notice.innerText.trim().split("\n")[0] ?? "";
        if (words !== "" && !told.includes(words)) told.push(words);
      }
    }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  });
const toldBy = (page: Page): Promise<string[]> => page.evaluate(() => Reflect.get(globalThis, "inputTold") ?? []);

/** The paste in blocks that are told apart, so it is known which arrived, and how often. */
const blocksOf = (bytes: number): string[] =>
  Array.from({ length: bytes / 64 }, (_, at) => `${String(at).padStart(8, "0")}:${"x".repeat(54)};`);

interface Terminal {
  readonly page: Page;
  readonly line: ReturnType<typeof relayLine>;
  readonly received: () => string;
  /** Resolves once `bytes` have gone out from now on, with the line stopped at that moment by `stop`. */
  readonly stopAfter: (bytes: number, stop: () => void) => Promise<void>;
}

async function open(browser: Browser, build: keyof typeof origins, row: number): Promise<Terminal> {
  const host = await startRelayHost({ repo: PUBLISHED });
  hosts.push(host);
  const origin = origins[build];
  const context = await browser.newContext({
    baseURL: origin,
    serviceWorkers: "block",
    storageState: declinedTelemetry(origin),
  });
  const page = await context.newPage();
  await noteNotices(page);
  const line = relayLine();
  let left = Number.NEGATIVE_INFINITY;
  let reached: (() => void) | undefined;
  const observer = {
    ...line.observer,
    toRelay: (bytes: number): void => {
      left += bytes;
      if (left < 0) return;
      left = Number.NEGATIVE_INFINITY;
      reached?.();
    },
  };
  const terminal = await pairAndOpenTerminal(page, host, { phone: false, observer });
  await terminal.click();
  const file = join(folder, `${build}-${row}`);
  await page.keyboard.type(`stty raw -echo; echo ready-$((40+2)); cat > ${file}`);
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("ready-42", { timeout: 30_000 });
  return {
    page,
    line,
    received: () => (existsSync(file) ? readFileSync(file, "latin1") : ""),
    stopAfter: (bytes, stop) =>
      new Promise((resolve) => {
        reached = () => {
          stop();
          resolve();
        };
        left = -bytes;
      }),
  };
}

const type = async (page: Page, text: string): Promise<void> => {
  await page.locator("[data-terminal]:visible").last().getByRole("textbox").focus();
  await page.keyboard.type(text);
};

async function give(
  { page, line, received, stopAfter }: Terminal,
  row: Row,
  blocks: readonly string[],
): Promise<Outcome> {
  const stopped = stopAfter(LEFT_BYTES, row.line === "stands still" ? line.pause : line.close);
  await page
    .locator("[data-terminal]:visible")
    .last()
    .getByRole("textbox")
    .evaluate((field, text) => {
      const clipboard = new DataTransfer();
      clipboard.setData("text/plain", text);
      field.dispatchEvent(new ClipboardEvent("paste", { clipboardData: clipboard, bubbles: true, cancelable: true }));
    }, blocks.join(""));
  await stopped;
  // How long the line is away, and when in that time a person types, is what is compared.
  await page.waitForTimeout(TYPED_AFTER_MS);
  if (row.keys) await type(page, TYPED);
  await page.waitForTimeout(row.seconds * 1_000 - TYPED_AFTER_MS);
  if (row.line === "stands still") line.goOn();
  else line.back();

  const whole = blocks.join("").length + (row.keys ? TYPED.length : 0);
  // All of it, or a word about what is missing; neither, and the build is judged by what arrived.
  await expect
    .poll(async () => received().length >= whole || (await toldBy(page)).length > 0, { timeout: 75_000 })
    .toBe(true)
    .catch(() => undefined);
  // Behind a key typed now nothing older comes: what is not there then is lost. A terminal that is held takes none before "Type on".
  const typeOn = page.getByRole("button", { name: "Type on", exact: true });
  let ends = 0;
  const works = await expect
    .poll(
      async () => {
        if (await typeOn.isVisible()) await typeOn.click({ timeout: 5_000 }).catch(() => undefined);
        if (!received().includes(`end${ends};`)) await type(page, `end${(ends += 1)};`);
        return received().includes(`end${ends};`);
      },
      { timeout: 60_000, intervals: [1_000] },
    )
    .toBe(true)
    .then(
      () => true,
      () => false,
    );
  const arrived = new Map<string, number>();
  for (const [part] of received().matchAll(/\d{8}:x{54};|typed;/g)) arrived.set(part, (arrived.get(part) ?? 0) + 1);
  return { arrived, told: await toldBy(page), works };
}

const shown = (given: readonly string[], { arrived, told }: Outcome): string => {
  const came = given.filter((part) => arrived.has(part));
  const keys = given.includes(TYPED) ? (came.includes(TYPED) ? ", keys too" : ", not the keys") : "";
  const blocks = given.filter((part) => part !== TYPED).length;
  return `${came.filter((part) => part !== TYPED).length} of ${blocks} blocks${keys}${told.length === 0 ? "" : `; "${told.join('", "')}"`}`;
};
const report = (text: string): void => {
  console.log(text);
  if (process.env["GITHUB_STEP_SUMMARY"] !== undefined) appendFileSync(process.env["GITHUB_STEP_SUMMARY"], `${text}\n`);
};

for (const [at, row] of ROWS.entries())
  test(row.name, async ({ browser }) => {
    const blocks = blocksOf(row.paste);
    const given = row.keys ? [...blocks, TYPED] : blocks;
    const [published, next] = await Promise.all([open(browser, "published", at), open(browser, "next", at)]);
    const [before, after] = await Promise.all([give(published, row, blocks), give(next, row, blocks)]);
    const named = ACCEPTED.find((each) => each.published === version && each.row === row.name);
    const wrong = faults(given, before, after, named);
    report(
      [
        `- ${wrong.length === 0 ? "passed" : "FAILED"}: ${row.name}`,
        `  - ${version}: ${shown(given, before)}`,
        `  - this build: ${shown(given, after)}`,
        ...wrong.map((fault) => `  - this build: ${fault}`),
        ...(named === undefined ? [] : [`  - accepted: ${named.reason}`]),
      ].join("\n"),
    );
    await Promise.all([published, next].map(({ page }) => page.context().close()));
    expect(wrong, "a told difference can be accepted in e2e/input-accepted.ts").toEqual([]);
  });
