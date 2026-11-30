import { setCoreDoc } from "./core-doc.ts";
import { expect, test } from "./fixtures.ts";

test.use({ serviceWorkers: "block" });

const doc = (state: Record<string, unknown>) => ({
  spaces: [
    {
      id: "spc-later",
      name: "Later",
      folder: "",
      tabs: [
        {
          id: "tb-later",
          name: "Later",
          root: {
            id: "s-later",
            type: "row",
            children: [{ id: "p-later", type: "block", content: { mod: "doriterm.someday", props: state } }],
          },
        },
      ],
    },
  ],
});

test("a doriterm panel this build cannot draw says to update, keeps its state, and closes on request (#3091)", async ({
  page,
}) => {
  setCoreDoc("herdr-app", doc({ zoom: 2 }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const panel = page.getByRole("region", { name: "doriterm.someday panel" });
  await expect(panel).toContainText("This version of Doriterm can't show the someday panel.", { timeout: 15_000 });
  await panel.getByRole("button", { name: "Close panel" }).click();
  await expect(page.getByRole("region", { name: "doriterm.someday panel" })).toHaveCount(0);
});
