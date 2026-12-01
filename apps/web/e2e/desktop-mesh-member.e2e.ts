import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { expect, test } from "@playwright/test";
import { openSettingsSection } from "./settings-sections.ts";

// The desktop app reaches its own computer's host over loopback, with the per-launch token. Settings > Voice input >
// Soniox kept that app on "Adding this device to your mesh…" for good: no admission was ever asked over loopback, so the
// mesh vault never had a member to open. Two real hosts (a and b) in one mesh on the fake relay; the page is a's own
// window, as the desktop app is.
test.use({ serviceWorkers: "block" });
test.setTimeout(300_000);

const HELPER = join(import.meta.dirname, "..", "..", "..", "tests", "relay", "support", "web-mesh-hosts.ts");
const TOKEN = "desktop-mesh-member-token-0123456789";

let helper: ChildProcess | undefined;
let reader: AsyncIterator<string> | undefined;
let ready: { readonly loopbackUrl: string; readonly aHostId: string } | undefined;

async function nextLine(prefix: string): Promise<string> {
  const next = await reader?.next();
  if (next === undefined || next.done === true) throw new Error(`mesh-hosts ended before a ${prefix.trim()} line`);
  return next.value.startsWith(prefix) ? next.value.slice(prefix.length) : nextLine(prefix);
}

async function ask(line: string, prefix: string): Promise<string> {
  helper?.stdin?.write(`${line}\n`);
  return nextLine(prefix);
}

test.beforeAll(async () => {
  const { FORCE_COLOR: _colour, ...inherited } = process.env;
  helper = spawn("bun", [HELPER], {
    stdio: ["pipe", "pipe", "inherit"],
    env: { ...inherited, NO_COLOR: "1", LOOPBACK_TOKEN: TOKEN },
  });
  if (helper.stdout === null) throw new Error("mesh-hosts has no stdout");
  reader = createInterface({ input: helper.stdout })[Symbol.asyncIterator]();
  ready = JSON.parse(await nextLine("READY ")) as { loopbackUrl: string; aHostId: string };
});

test.afterAll(async () => {
  const running = helper;
  if (running === undefined) return;
  running.kill("SIGTERM");
  await expect.poll(() => running.exitCode ?? running.signalCode, { timeout: 90_000 }).not.toBeNull();
});

test("the desktop app on its own computer's host becomes a member of that host's mesh, so the Soniox key can be set", async ({
  page,
}) => {
  const own = ready;
  if (own === undefined || own.loopbackUrl === "") throw new Error("mesh-hosts named no loopback address for a");
  const settings = { mode: "loopback", loopbackUrl: own.loopbackUrl, token: TOKEN, hostId: "" };
  // The page is the desktop app's own window: its shell starts this computer's host and hands the page its endpoint.
  await page.addInitScript(
    ([connection, voice, url, token]) => {
      localStorage.setItem("doriface.connection", connection);
      localStorage.setItem("doriface.voice", voice);
      Object.defineProperty(window, "doriface", { value: { startLocalHost: async () => ({ url, token }) } });
    },
    [JSON.stringify(settings), JSON.stringify({ language: "", engine: "soniox" }), own.loopbackUrl, TOKEN] as const,
  );
  await page.goto("/settings");
  await openSettingsSection(page, "Voice input");

  const setKey = page.getByRole("button", { name: "Set key…" });
  await expect(setKey).toBeVisible({ timeout: 30_000 });
  await expect(setKey).toBeEnabled({ timeout: 120_000 });
  await expect(page.getByText("Not set. Stored encrypted in your mesh vault.")).toBeVisible();

  // The machines' own records hold the page beside the two machines: a admitted it, and b learned it by gossip.
  await expect
    .poll(
      async () => {
        const held: unknown = JSON.parse(await ask("STATUS", "MEMBERS "));
        const count = (machine: "a" | "b"): number => {
          const list: unknown = typeof held === "object" && held !== null ? Reflect.get(held, machine) : undefined;
          return Array.isArray(list) ? list.length : 0;
        };
        return [count("a"), count("b")];
      },
      { timeout: 60_000 },
    )
    .toEqual([3, 3]);
});
