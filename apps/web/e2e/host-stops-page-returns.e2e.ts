import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { E2E_HOST_ENV, E2E_TOKEN } from "./config.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { readSavedEnv } from "./saved-env.ts";

const CLI = join(import.meta.dirname, "..", "..", "host", "src", "cli.ts");

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => (typeof address === "object" && address !== null ? resolve(address.port) : reject(address)));
    });
  });

const running = (host: ChildProcess): boolean => host.exitCode === null && host.signalCode === null;

/** A host as this computer runs it, on the worker's core; ready once it listens. */
async function hostOn(port: number, dir: string): Promise<ChildProcess> {
  const { hc, env } = readSavedEnv(E2E_HOST_ENV);
  // Each line to the core takes a while to go, so a stop lasts long enough for the page to dial during it.
  const slow = join(dir, "hc");
  writeFileSync(slow, `#!/bin/sh\n"${hc}" "$@"\ncode=$?\n[ "$1" = connect ] && sleep 1\nexit $code\n`, { mode: 0o755 });
  const args = [
    "--listen",
    `127.0.0.1:${port}`,
    "--no-relay",
    "--no-resume",
    "--hc",
    slow,
    "--state-dir",
    join(dir, "s"),
  ];
  const host = spawn("bun", [CLI, ...args], {
    env: { ...process.env, ...env, DORIFACE_HOST_TOKEN: E2E_TOKEN },
    stdio: ["ignore", "ignore", "pipe"],
  });
  await new Promise<void>((resolve, reject) => {
    let log = "";
    host.stderr?.on("data", (chunk: Buffer) => {
      log += chunk.toString();
      if (log.includes("listening on")) resolve();
    });
    host.stderr?.on("end", () => reject(new Error(`the host ended before it listened: ${log}`)));
  });
  return host;
}

test("a page refused by a stopping host dials again and finds the new host, and says nothing (#4976)", async ({
  page,
}) => {
  const dir = mkdtempSync(join(tmpdir(), "dh-page-returns-"));
  const port = await freePort();
  const url = `ws://127.0.0.1:${port}/v1/hc`;
  let host = await hostOn(port, dir);
  const refused: boolean[] = [];
  const said: string[] = [];
  try {
    await page.addInitScript((loopbackUrl) => {
      const saved = JSON.parse(localStorage.getItem("doriface.connection") ?? "{}") as object;
      localStorage.setItem("doriface.connection", JSON.stringify({ ...saved, loopbackUrl }));
    }, url);
    await page.goto("/");
    const terminal = await openNewTerminal(page);
    await page.exposeFunction("heard", (text: string) => said.push(text));
    await page.evaluate(() => {
      const heard = Reflect.get(window, "heard") as (text: string) => void;
      const look = (): void => {
        for (const status of document.querySelectorAll('[role="status"]'))
          if (/Offline|Reconnecting|Can't connect/.test(status.textContent ?? "")) heard(status.textContent ?? "");
      };
      new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    const stopping = host;
    page.on("websocket", (socket) => {
      if (!socket.url().startsWith(url)) return;
      socket.on("socketerror", () => refused.push(running(stopping)));
    });
    stopping.kill("SIGTERM");
    // The dial came while the old host was still stopping, and was not let in.
    await expect.poll(() => refused[0], { timeout: 10_000 }).toBe(true);
    await expect.poll(() => running(stopping), { timeout: 15_000 }).toBe(false);
    host = await hostOn(port, dir);
    await terminal.getByRole("textbox").focus();
    await expect(async () => {
      await page.keyboard.type("echo back-$((40 + 2))\r");
      await expect(terminal).toContainText("back-42", { timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    expect(said).toEqual([]);
  } finally {
    host.kill("SIGTERM");
    await expect.poll(() => running(host), { timeout: 15_000 }).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  }
});
