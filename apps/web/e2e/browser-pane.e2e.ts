import type { Page } from "@playwright/test";
import { hostCore, setCoreDoc } from "./core-doc.ts";
import { expect, test } from "./fixtures.ts";

test.use({ serviceWorkers: "block" });

const doc = {
  spaces: [
    {
      id: "spc-web",
      name: "website",
      folder: "",
      tabs: [
        {
          id: "tb-web",
          name: "Browser",
          root: {
            id: "s-web",
            type: "row",
            children: [
              {
                id: "p-web",
                type: "block",
                content: { mod: "doriterm.browser", props: { url: "http://localhost:5173/", via: "build-box" } },
              },
            ],
          },
        },
      ],
    },
  ],
};

// 390 waits on #3171: a phone space does not list its panel tabs yet.
const cases = [768, 1440].flatMap((width) => (["light", "dark"] as const).map((scheme) => ({ width, scheme })));

for (const { width, scheme } of cases) {
  test(`a browser pane in a browser tab names what reaches another machine's localhost, its address as drawn (design screen 3) ${width} ${scheme}`, async ({
    page,
  }) => {
    setCoreDoc("herdr-app", doc);
    await page.emulateMedia({ colorScheme: scheme });
    // The app keeps its own theme choice; pin the one this capture is for.
    await page.addInitScript((mode) => {
      localStorage.setItem(
        "doriface.appearance",
        JSON.stringify(mode === "light" ? { mode, light: "day" } : { mode, dark: "night" }),
      );
    }, scheme);
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    const pane = page.getByRole("region", { name: "localhost:5173 browser" });
    await expect(pane.getByRole("textbox", { name: "Address" })).toHaveValue("localhost:5173", { timeout: 15_000 });
    await expect(pane.getByText("via build-box")).toBeVisible();
    // Another machine's localhost: a new tab would open this computer's page, so it is not offered.
    await expect(pane.getByRole("heading", { name: "localhost:5173 on build-box" })).toBeVisible();
    await expect(pane.getByText("Doriterm can't open another machine's localhost yet.")).toBeVisible();
    await expect(pane.getByRole("button", { name: "Open through mesh" })).toHaveCount(0);
    await expect(pane.getByRole("button", { name: "Copy address" })).toBeVisible();
    await expect(pane.getByRole("button", { name: "Open in new tab" })).toHaveCount(0);
    // Alone in its tab the page has no close of its own: the tab closes it, as any pane alone in its tab (#3330).
    await expect(page.getByRole("button", { name: "Close pane" })).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath(`web-${width}-${scheme === "light" ? "day" : "night"}.png`) });
  });
}

/** The desktop app's bridge, as a pane of it needs it: which address each native view was made at, and no page of its own. */
async function desktopApp(page: Page): Promise<() => Promise<readonly string[]>> {
  await page.addInitScript(() => {
    const made: string[] = [];
    const views = new Set<string>();
    Reflect.set(window, "__madeViews", made);
    Reflect.set(window, "doriface", {
      browser: {
        show: async (id: string, url: string) => {
          if (!views.has(id)) made.push(url);
          views.add(id);
        },
        hide: async () => undefined,
        close: async (id: string) => void views.delete(id),
        command: async () => undefined,
        onState: () => () => undefined,
      },
    });
  });
  return () => page.evaluate(() => Reflect.get(window, "__madeViews"));
}

test("in the desktop app, Open through mesh is offered only once the real core can open a port", async ({ page }) => {
  setCoreDoc("herdr-app", doc);
  await desktopApp(page);
  const { id: core, methods } = hostCore();
  // The pinned hc cannot. When a newer one can, this line fails: the path then needs a test that opens a real page.
  expect(methods).not.toContain("net.forward");
  await page.addInitScript(
    (says) => {
      Object.assign(Reflect.get(window, "doriface"), {
        loopbackSupport: async () => says,
        forwardLoopback: async () => ({ refused: "unknown method" }),
      });
    },
    { core, net: methods.includes("net.forward") },
  );
  await page.goto("/");
  const pane = page.locator('[data-slot="browser"]');
  await expect(pane.getByRole("heading", { name: "localhost:5173 on build-box" })).toBeVisible({ timeout: 15_000 });
  await expect(pane.getByText("Doriterm can't open another machine's localhost yet.")).toBeVisible();
  await expect(pane.getByRole("button", { name: "Open through mesh" })).toHaveCount(0);
});

test("in the desktop app, the button is there when the core this page is connected to can open a port", async ({
  page,
}) => {
  setCoreDoc("herdr-app", doc);
  await desktopApp(page);
  await page.addInitScript((core) => {
    Object.assign(Reflect.get(window, "doriface"), {
      loopbackSupport: async () => ({ core, net: true }),
      forwardLoopback: async () => ({ refused: "no such machine" }),
    });
  }, hostCore().id);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Open through mesh" })).toBeVisible({ timeout: 15_000 });
});

test("in the desktop app, a site typed over another machine's localhost opens as typed", async ({ page }) => {
  setCoreDoc("herdr-app", doc);
  const made = await desktopApp(page);
  await page.goto("/");
  const pane = page.locator('[data-slot="browser"]');
  const address = pane.getByRole("textbox", { name: "Address" });
  await expect(address).toHaveValue("localhost:5173", { timeout: 15_000 });
  await address.fill("https://docs.test");
  await address.press("Enter");
  await expect.poll(made).toEqual(["https://docs.test/"]);
});

/** The same document with one browser pane of these props. */
const docWith = (props: Readonly<Record<string, string>>) => {
  const copy = structuredClone(doc);
  Object.assign(copy.spaces[0]?.tabs[0]?.root.children[0]?.content ?? {}, { props });
  return copy;
};

test("in the desktop app, a localhost address typed into a pane of its own is this computer's", async ({ page }) => {
  setCoreDoc("herdr-app", docWith({ url: "" }));
  const made = await desktopApp(page);
  await page.goto("/");
  const address = page.locator('[data-slot="browser"]').getByRole("textbox", { name: "Address" });
  await address.fill("localhost:5173", { timeout: 15_000 });
  await address.press("Enter");
  await expect.poll(made).toEqual(["http://localhost:5173/"]);
});

for (const [link, home, name] of [
  ["the connected core's link", () => ({ core: hostCore().id }), "studio"],
  ["an added machine's link", () => ({ via: "build-box" }), "build-box"],
] as const)
  test(`in the desktop app, a localhost address typed into a pane opened from ${link} stays that computer's`, async ({
    page,
  }) => {
    setCoreDoc("herdr-app", docWith({ url: "http://localhost:5173/", ...home() }));
    const made = await desktopApp(page);
    await page.addInitScript(() => {
      Object.assign(Reflect.get(window, "doriface"), {
        // This computer runs a core of its own, another than the one the page is connected to.
        loopbackSupport: async () => ({ core: "another-computer", net: false }),
        forwardLoopback: async () => ({ refused: "unknown method" }),
      });
    });
    await page.goto("/");
    const pane = page.locator('[data-slot="browser"]');
    const address = pane.getByRole("textbox", { name: "Address" });
    await expect(pane.getByRole("heading", { name: `localhost:5173 on ${name}` })).toBeVisible({ timeout: 15_000 });
    await address.fill("127.0.0.1:3000");
    await address.press("Enter");
    await expect(pane.getByRole("heading", { name: `localhost:3000 on ${name}` })).toBeVisible();
    // A public page opens, and leaves the pane that computer's: a localhost typed after it is still not this one's.
    await address.fill("https://example.com/");
    await address.press("Enter");
    await expect.poll(made).toEqual(["https://example.com/"]);
    await address.fill("localhost:8080");
    await address.press("Enter");
    await expect(pane.getByRole("heading", { name: `localhost:8080 on ${name}` })).toBeVisible();
    expect(await made()).toEqual(["https://example.com/"]);
  });
