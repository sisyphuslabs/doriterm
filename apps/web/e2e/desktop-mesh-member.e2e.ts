import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { expect, type Page, test } from "@playwright/test";
import { JOIN_ENTRY_URL, serveJoinEntry } from "./mesh-join-entry.ts";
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
    [JSON.stringify(settings), JSON.stringify({ languages: [], engine: "soniox" }), own.loopbackUrl, TOKEN] as const,
  );
  await page.goto("/settings");
  await openSettingsSection(page, "Voice input");

  const setKey = page.getByRole("button", { name: /^API key/ });
  await expect(setKey).toBeVisible({ timeout: 30_000 });
  await expect(setKey).toBeEnabled({ timeout: 120_000 });
  await expect(setKey).toContainText("Not set. Stored encrypted in your mesh vault.");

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

interface WaitingJoin {
  readonly nonce: string;
  readonly name: string;
  readonly fingerprint: string;
}

/**
 * Every join waiting on a host that this page is told about, by its id. A message is hc frames, each a binary header and
 * then JSON, so a join is found in the message's text.
 */
function waitingJoins(page: Page): ReadonlyMap<string, WaitingJoin> {
  const found = new Map<string, WaitingJoin>();
  page.on("websocket", (socket) =>
    socket.on("framereceived", ({ payload }) => {
      for (const [text] of payload.toString().matchAll(/\{[^{}]*"joinerConfirmed"[^{}]*\}/g)) {
        const told = JSON.parse(text) as WaitingJoin;
        found.set(told.nonce, told);
      }
    }),
  );
  return found;
}

/** The device id of the page's own stored key, whole: 40 hex digits, worked out here and not by the app's own code. */
async function deviceIdOf(page: Page): Promise<string> {
  const digest = await page.evaluate(async () => {
    const opening = indexedDB.open("doriface");
    const key = await new Promise<unknown>((resolve, reject) => {
      opening.addEventListener("error", () => reject(opening.error));
      opening.addEventListener("success", () => {
        const request = opening.result.transaction("device").objectStore("device").get("device-key");
        request.addEventListener("success", () => resolve(request.result));
        request.addEventListener("error", () => reject(request.error));
      });
    });
    const publicKey: unknown = typeof key === "object" && key !== null ? Reflect.get(key, "publicKey") : undefined;
    if (!(publicKey instanceof Uint8Array)) throw new Error("the page keeps no WebCrypto device key");
    return [...new Uint8Array(await crypto.subtle.digest("SHA-256", Uint8Array.from(publicKey)))];
  });
  return Buffer.from(digest.slice(0, 20)).toString("hex").toUpperCase();
}

const digits = (fingerprint: string): string => fingerprint.replaceAll(" ", "");

/** The names a's own mesh status lists. */
const memberNames = async (): Promise<string[]> => {
  const held = JSON.parse(await ask("STATUS", "MEMBERS ")) as { readonly a: readonly { readonly name: string }[] };
  return held.a.map((member) => member.name);
};

test("the desktop app shows no join card for itself, and one for another device of the same name (#4731)", async ({
  page,
  browser,
}) => {
  const own = ready;
  if (own === undefined || own.loopbackUrl === "") throw new Error("mesh-hosts named no loopback address for a");
  const waiting = waitingJoins(page);
  const settings = { mode: "loopback", loopbackUrl: own.loopbackUrl, token: TOKEN, hostId: "" };
  await page.addInitScript(
    ([connection, url, token]) => {
      localStorage.setItem("doriface.connection", connection);
      Object.defineProperty(window, "doriface", { value: { startLocalHost: async () => ({ url, token }) } });
      // A card can come and go between two looks, so each one is kept as it is drawn.
      const drawn: string[] = [];
      Reflect.set(window, "__joinCards", drawn);
      new MutationObserver(() => {
        const nonce = document.querySelector("[data-join-request]")?.getAttribute("data-join-request");
        if (typeof nonce === "string" && !drawn.includes(nonce)) drawn.push(nonce);
      }).observe(document, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["data-join-request"],
      });
    },
    [JSON.stringify(settings), own.loopbackUrl, TOKEN] as const,
  );
  const drawnCards = () => page.evaluate(() => Reflect.get(window, "__joinCards") as string[]);
  await page.goto("/");

  // The app's own join: the host told the page about it, and it is done once a lists the page as a member.
  await expect.poll(() => waiting.size, { timeout: 120_000 }).toBe(1);
  const [mine] = [...waiting.values()];
  if (mine === undefined) throw new Error("the page was told of no join");
  expect(digits(mine.fingerprint)).toBe(await deviceIdOf(page));
  await expect.poll(memberNames, { timeout: 60_000 }).toContain(mine.name);
  expect(await drawnCards()).toEqual([]);

  // Another device that has the same name asks to join: that one is the owner's to answer, on the card.
  const context = await browser.newContext({ serviceWorkers: "block" });
  try {
    await context.addInitScript(() =>
      localStorage.setItem(
        "doriface.connection",
        JSON.stringify({ mode: "loopback", loopbackUrl: "ws://127.0.0.1:9/v1/hc", token: "unused" }),
      ),
    );
    const other = await context.newPage();
    await other.goto("/");
    await serveJoinEntry(other);
    const compared = Promise.withResolvers<string>();
    await other.exposeFunction("approveJoinCode", (code: string) => {
      compared.resolve(code);
      return true;
    });
    const joined = other.evaluate(
      async ({ specifier, fragment, name }) => {
        const loaded: unknown = await import(specifier);
        const joinMesh: unknown =
          typeof loaded === "object" && loaded !== null ? Reflect.get(loaded, "join") : undefined;
        if (typeof joinMesh !== "function") throw new Error("the join entry exports no join");
        await Reflect.apply(joinMesh, loaded, [fragment, name]);
      },
      { specifier: JOIN_ENTRY_URL, fragment: await ask("MESH", "LINK "), name: mine.name },
    );
    joined.catch(() => undefined);

    const card = page.locator("[data-join-request]");
    await expect(card.getByRole("heading", { name: "A browser wants to join your mesh" })).toBeVisible({
      timeout: 60_000,
    });
    await expect(card).toContainText(mine.name);
    const theirs = waiting.get((await card.getAttribute("data-join-request")) ?? "");
    if (theirs === undefined) throw new Error("the card shows a join the page was not told of");
    expect(digits(theirs.fingerprint)).toBe(await deviceIdOf(other));
    expect(digits(theirs.fingerprint)).not.toBe(digits(mine.fingerprint));
    await card.getByRole("textbox", { name: "Six digits shown on your new browser" }).fill(await compared.promise);
    await card.getByRole("button", { name: "Let it in" }).click({ timeout: 60_000 });
    await joined;
    expect(await drawnCards()).toEqual([theirs.nonce]);
  } finally {
    await context.close();
  }
});
