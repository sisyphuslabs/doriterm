import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scratchHcSession } from "./hc-session.ts";
import { launchOptions, pressNewTab } from "./launch.ts";

// #3224 in the app: a file on this computer's disk, for a terminal of this computer's core, is pasted as its path
// whatever its size, and no bytes are sent. The page learns the path only through the preload (webUtils).

interface Scratch {
  readonly hc: ReturnType<typeof scratchHcSession>;
  readonly profile: string;
  readonly shellHome: string;
}
let scratch: Scratch | undefined;
let launched: ElectronApplication | undefined;

test.beforeAll(async () => {
  const hc = scratchHcSession();
  const profile = mkdtempSync(join(tmpdir(), "dd-file-paths-"));
  const shellHome = mkdtempSync(join(tmpdir(), "dd-file-paths-shell-"));
  writeFileSync(join(shellHome, "clean-shell"), "#!/bin/sh\nexec /bin/sh -i\n", { mode: 0o755 });
  scratch = { hc, profile, shellHome };
  const env = Object.fromEntries(
    Object.entries({
      ...process.env,
      ...hc.env,
      SHELL: "clean-shell",
      PATH: `${shellHome}:${process.env["PATH"] ?? ""}`,
      HOME: shellHome,
    }).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  launched = await electron.launch(await launchOptions([`--user-data-dir=${profile}`], { env }));
});

test.afterAll(async () => {
  try {
    await launched?.close();
  } finally {
    if (scratch !== undefined) {
      await scratch.hc.dispose();
      rmSync(scratch.profile, { recursive: true, force: true });
      rmSync(scratch.shellHome, { recursive: true, force: true });
    }
  }
});

/** A 12 MB file in the shell's home, its name with a space, and its sha256. */
function bigFile(name: string): { readonly path: string; readonly sha: string } {
  if (scratch === undefined) throw new Error("no scratch");
  const bytes = Buffer.alloc(12 << 20);
  for (let at = 0; at < bytes.length; at += 1) bytes[at] = (at * 13 + (at >> 9)) % 241;
  const path = join(scratch.shellHome, name);
  writeFileSync(path, bytes);
  return { path, sha: createHash("sha256").update(bytes).digest("hex") };
}

async function localTerminal(page: Page) {
  await page.waitForSelector("#root > *");
  const useThis = page.getByRole("button", { name: "Use this computer" });
  if (await useThis.isVisible()) await useThis.click();
  await pressNewTab(page, { timeout: 30_000 });
  const terminal = page.locator('[data-focused="true"] [data-terminal]');
  await expect(terminal).toContainText("$", { timeout: 30_000 });
  await terminal.getByRole("textbox").focus();
  return terminal;
}

test("a 12 MB file dropped from disk on a terminal of this computer is pasted as its path, and nothing is sent", async () => {
  if (launched === undefined) throw new Error("the app did not launch");
  test.setTimeout(120_000);
  const page = await launched.firstWindow();
  const terminal = await localTerminal(page);
  const held = bigFile("drop me.bin");

  // A file input gives the page a File that a file on disk backs, as a drop from a file manager does.
  await page.evaluate(() => {
    const input = Object.assign(document.createElement("input"), { type: "file", id: "e2e-disk-file" });
    input.style.display = "none";
    document.body.append(input);
  });
  await page.setInputFiles("#e2e-disk-file", held.path);
  await page.keyboard.type("sha256sum ");
  await terminal.evaluate((element) => {
    const input = document.querySelector<HTMLInputElement>("#e2e-disk-file");
    const file = input?.files?.[0];
    if (file === undefined) throw new Error("the input holds no file");
    const transfer = new DataTransfer();
    transfer.items.add(file);
    const target = element.querySelector("textarea") ?? element;
    for (const step of ["dragenter", "dragover", "drop"]) {
      target.dispatchEvent(new DragEvent(step, { dataTransfer: transfer, bubbles: true, cancelable: true }));
    }
  });
  await expect(terminal).toContainText("'", { timeout: 15_000 });
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText(`${held.sha}  ${held.path}`, { timeout: 30_000 });
  await expect(page.getByText(/Sending drop me\.bin/)).toHaveCount(0);
});

/**
 * The file macOS's pasteboard holds now, read as any other app reads it, or what osascript said while it holds none yet:
 * a read that throws would end the poll that waits for the file at its first try (#3386).
 */
const pasteboardFile = (): string => {
  const read = spawnSync("osascript", ["-e", "POSIX path of (the clipboard as «class furl»)"], { encoding: "utf8" });
  return read.status === 0 ? read.stdout.trim() : `no file yet: ${read.stderr.trim()}`;
};

test("a file copied as Finder copies it and pasted with the app's own paste is pasted as its path, on a Mac", async () => {
  if (launched === undefined) throw new Error("the app did not launch");
  test.skip(process.platform !== "darwin", "the pasteboard's file is written as Finder writes it, with osascript");
  test.setTimeout(120_000);
  const page = await launched.firstWindow();
  const terminal = await localTerminal(page);
  const held = bigFile("copied one.bin");
  // Finder's Copy: the file itself on the pasteboard, which Chromium hands the paste event as a File on disk.
  execFileSync("osascript", ["-e", `set the clipboard to (POSIX file "${held.path}")`]);
  // The paste reads the pasteboard when it runs, so it waits until the pasteboard holds the file (#3354).
  await expect.poll(pasteboardFile, { timeout: 15_000 }).toMatch(/\/copied one\.bin$/);
  await page.keyboard.type("shasum -a 256 ");
  await page.evaluate(() => {
    document.addEventListener(
      "paste",
      (event) => Reflect.set(window, "e2ePastedFiles", event.clipboardData?.files.length ?? 0),
      { capture: true, once: true },
    );
  });
  // The app's Edit > Paste (Cmd+V): this window's own paste command, which reads the system pasteboard.
  const appWindow = await launched.browserWindow(page);
  await appWindow.evaluate((own) => own.webContents.paste());
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "e2ePastedFiles")), { timeout: 15_000 }).toBe(1);
  await expect(terminal).toContainText("copied one.bin", { timeout: 15_000 });
  await page.keyboard.press("Enter");
  // macOS may name the temp folder through /private; the bytes read at the pasted path are what count.
  await expect(terminal).toContainText(held.sha, { timeout: 30_000 });
  await expect(page.getByText(/Sending copied one\.bin/)).toHaveCount(0);
});
