// #535: pairing by typed code looks the code up over the relay's HTTPS origin, which the desktop app's CSP must let through.
import { _electron as electron, expect, test, type ElectronApplication } from "@playwright/test";
import { launchOptions } from "./launch.ts";
import { endScratchApp, type ScratchApp, scratchApp } from "./scratch-app.ts";

let scratch: ScratchApp | undefined;
let launched: ElectronApplication | undefined;

test.beforeAll(async () => {
  scratch = scratchApp("bash");
  launched = await electron.launch(await launchOptions([`--user-data-dir=${scratch.profile}`], { env: scratch.env }));
});

test.afterAll(() => endScratchApp(launched, scratch));

/** The relay's code lookup, answered here: no host holds the code. */
const LOOKUP = "https://relay-doriface.omo.dev/v1/pair/*";

test("a typed pairing code is looked up through the relay, not refused by the app before it leaves", async () => {
  if (launched === undefined) throw new Error("the app did not launch");
  const page = await launched.firstWindow();
  const lookups: string[] = [];
  // The relay's answer is held until Continue is pressed. Typing the code starts its slot's lookup (#1277), and
  // Continue takes the answer of that lookup, still in flight here, so exactly one request leaves; an answer that
  // arrives first is reused the same way, refusal included (#1316).
  const { promise: pressed, resolve: answer } = Promise.withResolvers<void>();
  await page.route(LOOKUP, async (route) => {
    lookups.push(route.request().url());
    await pressed;
    await route.fulfill({ status: 404, body: "" });
  });
  await page
    .getByRole("link", { name: "Pair a host" })
    .or(page.getByRole("button", { name: "Pair a host" }))
    .first()
    .click();
  // The entry a fresh app shows since the mesh join (#1446, #1552): one field takes an invite link or a typed code.
  await expect(page.getByRole("heading", { name: "Join a mesh", exact: true })).toBeVisible();
  await page.getByLabel("Invite link or code").fill("K7QM 4XPD");
  // Typing alone asks the relay for the code's slot, its first three characters.
  await expect.poll(() => lookups).toEqual(["https://relay-doriface.omo.dev/v1/pair/K7Q"]);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  answer();
  // The relay's own answer reaches the page: the code is unknown, not the relay unreachable.
  await expect(page.getByText("No host is pairing with this code. It may have expired.")).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByText("The relay cannot be reached")).toHaveCount(0);
  expect(lookups).toEqual(["https://relay-doriface.omo.dev/v1/pair/K7Q"]);
});
