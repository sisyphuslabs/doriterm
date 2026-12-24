// #5208: Chromium writes localStorage to disk seconds late. An app ended by force right after "Use this computer" had
// joined its computer's mesh, which is on disk at once, and had lost the choice itself: no later start ran the host.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { DEFAULT_RELAY_URL } from "@doriface/crypto";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scratchHcSession } from "./hc-session.ts";
import { launchOptions } from "./launch.ts";

const undo: (() => unknown)[] = [];
test.afterEach(async () => {
  // oxlint-disable-next-line no-await-in-loop -- the app ends before its core, and the core before its folders
  for (const step of undo.splice(0).toReversed()) await step();
});

function freshHome() {
  const hc = scratchHcSession();
  const profile = mkdtempSync(join(tmpdir(), "dd-killed-"));
  undo.push(() => rmSync(profile, { recursive: true, force: true }));
  undo.push(() => hc.dispose());
  const hostPids = join(profile, "e2e-host-pids");
  const env = Object.fromEntries(
    Object.entries({ ...process.env, ...hc.env, DORIFACE_E2E_HOST_PIDS: hostPids }).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  // An app that looks for this computer on the relay finds nobody, and no launch here reaches the release relay.
  const noRelay = `--host-resolver-rules=MAP ${new URL(DEFAULT_RELAY_URL).hostname} ~NOTFOUND`;
  const launch = async (): Promise<ElectronApplication> => {
    const app = await electron.launch(await launchOptions([`--user-data-dir=${profile}`, noRelay], { env }));
    undo.push(() => app.close().catch(() => undefined));
    return app;
  };
  const hosts = (): readonly number[] =>
    existsSync(hostPids) ? readFileSync(hostPids, "utf8").trim().split(/\s+/).map(Number) : [];
  return { profile, launch, hosts };
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Kills `pid`, which may end by itself at any moment. */
function kill(pid: number): void {
  try {
    process.kill(pid, "SIGKILL");
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
  }
}

/** How many meshes the page has stored; a finished IndexedDB write outlives a killed app. */
const storedMeshes = (page: Page): Promise<number> =>
  page.evaluate(async () => {
    const opening = indexedDB.open("doriface", 1);
    await new Promise((resolve) => opening.addEventListener("success", resolve));
    const reading = opening.result.transaction("device").objectStore("device").get("mesh-memberships");
    await new Promise((resolve) => reading.addEventListener("success", resolve));
    opening.result.close();
    const held: unknown = Reflect.get(Object(reading.result), "memberships");
    return Array.isArray(held) ? held.length : 0;
  });

/** Whether any file of the profile's `store` folder holds `text`, one byte or (IndexedDB's keys) two bytes a letter. */
function onDisk(profile: string, store: string, text: string): boolean {
  const wide = Buffer.from(text, "utf16le").subarray(0, -1);
  return readdirSync(join(profile, store), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => readFileSync(join(entry.parentPath, entry.name)))
    .some((bytes) => bytes.includes(text) || bytes.includes(wide));
}

/** The home of an app killed once its mesh was on disk and its choice of this computer was not. */
async function homeWithoutItsChoice(): Promise<ReturnType<typeof freshHome>> {
  const home = freshHome();
  const app = await home.launch();
  const first = await app.firstWindow();
  const pid = await app.evaluate(() => process.pid);
  const useThisComputer = first.getByRole("button", { name: "Use this computer" });
  await expect(useThisComputer).toBeVisible({ timeout: 60_000 });
  const settings = join(home.profile, "Local Storage");
  const unwritten = join(home.profile, "e2e-settings-before-the-choice");
  cpSync(settings, unwritten, { recursive: true });
  await useThisComputer.click();
  await expect.poll(() => storedMeshes(first), { timeout: 60_000, intervals: [50] }).toBe(1);
  const closed = app.waitForEvent("close");
  process.kill(pid, "SIGKILL");
  await expect.poll(() => alive(pid)).toBe(false);
  // Windows ends the host with the app; a host that outlived it elsewhere would answer the next start and hide the loss.
  for (const host of home.hosts()) kill(host);
  await closed;
  await expect.poll(() => home.hosts().some(alive)).toBe(false);
  // Whether the join or Chromium's late write is first is a race. The folder as this app had it on disk before the choice
  // is what a kill before the write leaves, whichever won here.
  rmSync(settings, { recursive: true });
  cpSync(unwritten, settings, { recursive: true });
  expect(onDisk(home.profile, "Local Storage", "doriface.connection")).toBe(false);
  expect(onDisk(home.profile, "IndexedDB", "mesh-memberships")).toBe(true);
  return home;
}

/** This computer's terminal answers, and the choice is saved again, so the next start needs no saved mesh. */
async function expectThisComputer(page: Page): Promise<void> {
  await expect(page.getByRole("contentinfo").getByText("Connected", { exact: true })).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "New terminal" }).first().click();
  const terminal = page.locator('[data-focused="true"] [data-terminal]');
  await expect(terminal.getByRole("textbox")).toBeFocused({ timeout: 60_000 });
  await page.keyboard.type("echo ok-$((40+2))");
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("ok-42", { timeout: 60_000 });
  // The choice is made again, so the start after this one needs no saved mesh.
  const saved = await page.evaluate(() => localStorage.getItem("doriface.connection"));
  expect(JSON.parse(saved ?? "null")).toMatchObject({
    mode: "loopback",
    hostId: expect.stringMatching(/^[a-z2-7]{26}$/),
  });
}

test("an app killed before its choice of this computer was on disk has its terminal at the next start", async () => {
  test.setTimeout(180_000);
  const home = await homeWithoutItsChoice();
  const before = home.hosts().length;
  await expectThisComputer(await (await home.launch()).firstWindow());
  expect(home.hosts().length).toBeGreaterThan(before);
});

test("a saved mesh read too late leaves the start screen as it is, and Use this computer brings the mesh in", async () => {
  test.setTimeout(180_000);
  const home = await homeWithoutItsChoice();
  const app = await home.launch();
  const page = await app.firstWindow();
  // The app may have healed itself before the storage below is slow: its choice is taken away once more.
  await app.context().addInitScript(() => {
    if (sessionStorage.getItem("e2e-lost") === null) localStorage.removeItem("doriface.connection");
    sessionStorage.setItem("e2e-lost", "1");
    const screens: string[] = [];
    Reflect.set(globalThis, "__screens", screens);
    new MutationObserver(() => {
      const start = document.querySelector("main")?.textContent?.includes("Use this computer") === true;
      const now = start ? "start screen" : document.querySelector("#root > *") === null ? "" : "something else";
      if (now !== "" && screens.at(-1) !== now) screens.push(now);
    }).observe(document, { childList: true, subtree: true });
    const { open } = IDBFactory.prototype;
    const slow = performance.now() + 5_000;
    IDBFactory.prototype.open = function (this: IDBFactory, ...args: Parameters<IDBFactory["open"]>) {
      const request = open.apply(this, args);
      const { addEventListener } = request;
      request.addEventListener = (type: string, listener: EventListenerOrEventListenerObject, options?: unknown) => {
        const late = (event: Event): void => {
          setTimeout(
            () => (typeof listener === "function" ? listener.call(request, event) : listener.handleEvent(event)),
            Math.max(0, slow - performance.now()),
          );
        };
        addEventListener.call(request, type, type === "success" ? late : listener, options as AddEventListenerOptions);
      };
      return request;
    };
  });
  await page.reload();
  const use = page.getByRole("button", { name: "Use this computer" });
  await expect(use).toBeVisible({ timeout: 4_500 });
  const screens = (): Promise<unknown> => page.evaluate(() => Reflect.get(globalThis, "__screens"));
  // Past the moment the storage answers.
  await page.waitForFunction(() => performance.now() > 7_000);
  expect(await screens()).toEqual(["something else", "start screen"]);
  await use.click();
  await expectThisComputer(page);
});
