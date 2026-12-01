import { setCoreDoc } from "./core-doc.ts";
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
    await expect(pane.getByText("Needs a newer core")).toBeVisible();
    await expect(pane.getByRole("button", { name: "Copy address" })).toBeVisible();
    await expect(pane.getByRole("button", { name: "Open in new tab" })).toHaveCount(0);
    // The close control is its own target, 8 px clear of the address field.
    const field = await pane.locator('[data-slot="browser-address"]').boundingBox();
    const close = await pane.getByRole("button", { name: "Close browser" }).boundingBox();
    expect(field).not.toBeNull();
    expect(close).not.toBeNull();
    if (field !== null && close !== null) expect(Math.round(close.x - (field.x + field.width))).toBe(8);
    await page.screenshot({ path: test.info().outputPath(`web-${width}-${scheme === "light" ? "day" : "night"}.png`) });
  });
}
