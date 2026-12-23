import type { Page } from "@playwright/test";
import { coreDoc, hostCore, setCoreDoc } from "./core-doc.ts";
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

/** The desktop app's bridge, as a pane of it needs it: which addresses its native views went to, each reported as loaded. */
async function desktopApp(page: Page): Promise<() => Promise<readonly string[]>> {
  await page.addInitScript(() => {
    const made: string[] = [];
    const views = new Set<string>();
    const listeners = new Set<(state: object) => void>();
    const goTo = (id: string, url: string): void => {
      made.push(url);
      const state = { id, url, title: "", loading: false, canGoBack: false, canGoForward: false };
      queueMicrotask(() => listeners.forEach((listener) => listener(state)));
    };
    Reflect.set(window, "__madeViews", made);
    Reflect.set(window, "doriface", {
      browser: {
        show: async (id: string, url: string) => {
          if (!views.has(id)) goTo(id, url);
          views.add(id);
        },
        hide: async () => undefined,
        close: async (id: string) => void views.delete(id),
        command: async (id: string, command: { readonly kind: string; readonly url?: string }) => {
          if (command.kind === "navigate" && command.url !== undefined) goTo(id, command.url);
        },
        onState: (listener: (state: object) => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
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
    expect(await made()).toEqual([]);
  });

/** The desktop app on the computer whose core is `computer` (null: one that never answers), showing the one browser pane. */
async function onComputer(page: Page, computer: string | null) {
  const made = await desktopApp(page);
  await page.addInitScript((core) => {
    Object.assign(Reflect.get(window, "doriface"), {
      loopbackSupport: () => (core === null ? new Promise(() => undefined) : Promise.resolve({ core, net: false })),
      forwardLoopback: async () => ({ refused: "unknown method" }),
    });
  }, computer);
  await page.goto("/");
  const pane = page.locator('[data-slot="browser"]');
  const address = pane.getByRole("textbox", { name: "Address" });
  await expect(address).toBeVisible({ timeout: 15_000 });
  const type = async (text: string): Promise<void> => {
    await address.fill(text);
    await address.press("Enter");
  };
  return { page, made, pane, type };
}

test("a localhost address typed into a pane of its own is the typing computer's, in every window that shows it (#5143)", async ({
  page,
  context,
}) => {
  setCoreDoc("herdr-app", docWith({ url: "" }));
  const laptop = await onComputer(page, "laptop-core");
  const desk = await onComputer(await context.newPage(), "desk-core");
  await laptop.type("localhost:5173");
  await expect.poll(laptop.made).toEqual(["http://localhost:5173/"]);
  await expect(desk.pane.getByRole("heading", { name: "localhost:5173 on another computer" })).toBeVisible();
  expect(await desk.made()).toEqual([]);
  // Kept with the pane: after a reload each window still knows whose it is.
  await Promise.all([laptop.page.reload(), desk.page.reload()]);
  await expect.poll(laptop.made).toEqual(["http://localhost:5173/"]);
  await expect(desk.pane.getByRole("heading", { name: "localhost:5173 on another computer" })).toBeVisible();
  expect(await desk.made()).toEqual([]);
});

test("one typed into a pane of a link stays the link's computer's, whichever window it is typed in (#5143)", async ({
  page,
  context,
}) => {
  setCoreDoc("herdr-app", docWith({ url: "http://localhost:5173/", core: "desk-core" }));
  const laptop = await onComputer(page, "laptop-core");
  const desk = await onComputer(await context.newPage(), "desk-core");
  await laptop.type("localhost:3000");
  await expect(laptop.pane.getByRole("heading", { name: "localhost:3000 on another computer" })).toBeVisible();
  // A window with a page of its own open keeps it; opened again, it shows the pane as it was saved.
  await desk.page.reload();
  await expect.poll(desk.made).toEqual(["http://localhost:3000/"]);
  expect(await laptop.made()).toEqual([]);
});

test("looking at a localhost address saved without a computer does not make it the looking computer's (#5143)", async ({
  page,
}) => {
  setCoreDoc("herdr-app", docWith({ url: "http://localhost:5173/" }));
  const { made } = await onComputer(page, "laptop-core");
  await expect.poll(made).toEqual(["http://localhost:5173/"]);
  expect(JSON.stringify(coreDoc("herdr-app"))).not.toContain("laptop-core");
});

for (const [from, props] of [
  ["a link", { url: "http://localhost:5173/", core: "desk-core" }],
  ["an added machine's link", { url: "http://localhost:5173/", via: "build-box" }],
] as const)
  test(`one typed after a public page is the typing computer's, though the pane was opened from ${from} (#5143)`, async ({
    page,
    context,
  }) => {
    setCoreDoc("herdr-app", docWith(props));
    const laptop = await onComputer(page, "laptop-core");
    const desk = await onComputer(await context.newPage(), "desk-core");
    await laptop.type("https://example.com/");
    await expect.poll(laptop.made).toEqual(["https://example.com/"]);
    await laptop.type("localhost:8080");
    await expect.poll(laptop.made).toEqual(["https://example.com/", "http://localhost:8080/"]);
    await expect(laptop.pane.locator('[data-slot="browser-view"]')).toBeVisible();
    await desk.page.reload();
    await expect(desk.pane.getByRole("heading", { name: "localhost:8080 on another computer" })).toBeVisible();
    expect(await desk.made()).toEqual([]);
  });

test("a localhost address still opens where the computer's core never says its name (#5143)", async ({ page }) => {
  setCoreDoc("herdr-app", docWith({ url: "" }));
  const { made, type } = await onComputer(page, null);
  await type("localhost:5173");
  await expect.poll(made).toEqual(["http://localhost:5173/"]);
});

test("an address typed while an earlier one waits for the computer's name is the one that opens (#5143)", async ({
  page,
}) => {
  setCoreDoc("herdr-app", docWith({ url: "" }));
  const { made, pane, type } = await onComputer(page, null);
  await type("localhost:5173");
  await type("https://example.com/");
  await expect.poll(made).toEqual(["https://example.com/"]);
  await type("localhost:3000");
  await type("localhost:4000");
  await expect.poll(made).toEqual(["https://example.com/", "http://localhost:4000/"]);
  await expect(pane.getByRole("textbox", { name: "Address" })).toHaveValue("localhost:4000");
});
